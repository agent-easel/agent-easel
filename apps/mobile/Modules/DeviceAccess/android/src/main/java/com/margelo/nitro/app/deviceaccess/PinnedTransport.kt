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
import javax.net.ssl.SSLException
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

class AccessException(kind: String) : IOException("DeviceAccess:$kind")

fun fingerprintOf(certificate: X509Certificate): String =
  MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString(":") { "%02X".format(it) }

// Pinning limits the issuer to one certificate authority; HttpsURLConnection still verifies the host name.
private class PinnedTrustManager(private val fingerprint: String?) : X509TrustManager {
  @Volatile var refused = false
  @Volatile var presented: String? = null

  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
    throw CertificateException("Client certificates are not accepted.")

  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
    if (fingerprint == null) {
      presented = chain.lastOrNull()?.let(::fingerprintOf)
      throw CertificateException("Presented chain read without trusting it.")
    }
    val anchor = chain.firstOrNull { fingerprintOf(it) == fingerprint }
    if (anchor == null) {
      refused = true
      throw CertificateException("The presented authority is not the pinned one.")
    }
    val store = KeyStore.getInstance(KeyStore.getDefaultType())
    store.load(null, null)
    store.setCertificateEntry("pinned", anchor)
    val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    factory.init(store)
    val delegate = factory.trustManagers.filterIsInstance<X509TrustManager>().first()
    try {
      delegate.checkServerTrusted(chain, authType)
    } catch (error: CertificateException) {
      refused = true
      throw error
    }
  }

  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

// The status and raw bytes of one reply; text answers are decoded by the caller that needs text.
class PinnedReply(val status: Int, val body: ByteArray)

object PinnedTransport {
  private const val TIMEOUT_MS = 15_000

  private fun open(origin: String, path: String, trust: PinnedTrustManager): HttpsURLConnection {
    val base = URL(origin)
    if (base.protocol != "https" || !path.startsWith("/")) throw AccessException("invalid-request")
    val url = URL(origin + path)
    if (url.host != base.host || url.port != base.port) throw AccessException("invalid-request")
    val context = SSLContext.getInstance("TLS")
    context.init(null, arrayOf(trust), null)
    val connection = url.openConnection() as HttpsURLConnection
    connection.sslSocketFactory = context.socketFactory
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.connectTimeout = TIMEOUT_MS
    connection.readTimeout = TIMEOUT_MS
    return connection
  }

  fun presentedFingerprint(origin: String): String {
    val trust = PinnedTrustManager(null)
    val connection = open(origin, "/", trust)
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
    val trust = PinnedTrustManager(fingerprint)
    val connection = open(origin, path, trust)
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
      return PinnedReply(status, bytes)
    } catch (error: AccessException) {
      throw error
    } catch (error: SSLException) {
      throw AccessException(if (trust.refused || error is javax.net.ssl.SSLPeerUnverifiedException) "untrusted" else "unreachable")
    } catch (_: IOException) {
      throw AccessException(if (trust.refused) "untrusted" else "unreachable")
    } finally {
      connection.disconnect()
    }
  }
}
