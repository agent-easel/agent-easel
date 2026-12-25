package com.margelo.nitro.app.deviceaccess

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

class AccessException(kind: String) : IOException("DeviceAccess:$kind")

fun fingerprintOf(certificate: X509Certificate): String =
  MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString(":") { "%02X".format(it) }

// The refusal travels as the cause of the failed handshake, so it belongs to the request that met it.
private class PinRefused(message: String?, cause: Throwable? = null) : CertificateException(message, cause)

private fun Throwable.refusesPin() = generateSequence(this) { it.cause }.any { it is PinRefused }

// Pinning limits the issuer to one certificate authority; HttpsURLConnection still verifies the host name.
private class PinnedTrustManager(private val fingerprint: String?) : X509TrustManager {
  @Volatile var presented: String? = null

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
    throw CertificateException("Client certificates are not accepted.")

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
    if (fingerprint == null) {
      presented = chain.lastOrNull()?.let(::fingerprintOf)
      throw CertificateException("Presented chain read without trusting it.")
    }
    val anchor = chain.firstOrNull { fingerprintOf(it) == fingerprint }
      ?: throw PinRefused("The presented authority is not the pinned one.")
    val store = KeyStore.getInstance(KeyStore.getDefaultType())
    store.load(null, null)
    store.setCertificateEntry("pinned", anchor)
    val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    factory.init(store)
    val delegate = factory.trustManagers.filterIsInstance<X509TrustManager>().first()
    try {
      delegate.checkServerTrusted(chain, authType)
    } catch (error: CertificateException) {
      throw PinRefused(error.message, error)
    }
  }

  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

// The status and raw bytes of one reply; text answers are decoded by the caller that needs text.
class PinnedReply(val status: Int, val body: ByteArray, val etag: String?)

object PinnedTransport {
  private const val TIMEOUT_MS = 15_000
  private val lock = Any()
  private var kept: Pair<String, SSLSocketFactory>? = null

  private fun socketsFor(trust: PinnedTrustManager): SSLSocketFactory {
    val context = SSLContext.getInstance("TLS")
    context.init(null, arrayOf(trust), null)
    return context.socketFactory
  }

  // The platform reuses an open connection only for the same socket factory, so one is kept per fingerprint.
  private fun keptSockets(fingerprint: String): SSLSocketFactory = synchronized(lock) {
    kept?.takeIf { it.first == fingerprint }?.second
      ?: socketsFor(PinnedTrustManager(fingerprint)).also { kept = fingerprint to it }
  }

  private fun open(origin: String, path: String, sockets: SSLSocketFactory): HttpsURLConnection {
    val base = URL(origin)
    if (base.protocol != "https" || !path.startsWith("/")) throw AccessException("invalid-request")
    val url = URL(origin + path)
    if (url.host != base.host || url.port != base.port) throw AccessException("invalid-request")
    val connection = url.openConnection() as HttpsURLConnection
    connection.sslSocketFactory = sockets
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.connectTimeout = TIMEOUT_MS
    connection.readTimeout = TIMEOUT_MS
    return connection
  }

  fun presentedFingerprint(origin: String): String {
    val trust = PinnedTrustManager(null)
    val connection = open(origin, "/", socketsFor(trust))
    connection.requestMethod = "HEAD"
    try {
      connection.connect()
    } catch (_: IOException) {
    } finally {
      connection.disconnect()
    }
    return trust.presented ?: throw AccessException("unreachable")
  }

  fun send(
    origin: String,
    fingerprint: String,
    method: String,
    path: String,
    headers: Map<String, String>,
    body: ByteArray?,
  ): PinnedReply {
    // The platform repeats a read that meets a kept connection the server has just closed.
    // A write must not be sent twice, so it opens its own.
    val reads = method == "GET"
    val connection = open(
      origin,
      path,
      if (reads) keptSockets(fingerprint) else socketsFor(PinnedTrustManager(fingerprint)),
    )
    var answered = false
    try {
      connection.requestMethod = method
      for ((name, value) in headers) connection.setRequestProperty(name, value)
      // Uploading is what makes HttpURLConnection a body request: declaring an upload for a request with
      // no bytes, such as reading an image, silently turns its method into POST.
      if (body != null && body.isNotEmpty()) {
        connection.doOutput = true
        connection.setFixedLengthStreamingMode(body.size)
        connection.outputStream.use { it.write(body) }
      }
      val status = connection.responseCode
      val stream = if (status >= HttpURLConnection.HTTP_BAD_REQUEST) connection.errorStream else connection.inputStream
      val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
      answered = true
      return PinnedReply(status, bytes, connection.getHeaderField("etag"))
    } catch (error: AccessException) {
      throw error
    } catch (error: IOException) {
      throw AccessException(
        if (error.refusesPin() || error is SSLPeerUnverifiedException) "untrusted" else "unreachable",
      )
    } finally {
      // A completely read answer returns its connection for the next read; disconnecting would close it.
      if (!reads || !answered) connection.disconnect()
    }
  }
}
