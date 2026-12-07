package com.margelo.nitro.app.deviceaccess

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import org.json.JSONObject

// The credential only moves between the TLS connection and the Keystore-sealed store; JavaScript never receives it.
class HybridDeviceAccess : HybridDeviceAccessSpec() {
  companion object : HybridDeviceAccessSpec.Companion {
    private const val PREFERENCES = "app.agenteasel.mobile.local"

    private val context get() = AndroidHost.context.applicationContext
    private val localValues get() = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    override val deviceLabel: String
      get() = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
        ?.takeIf { it.isNotBlank() } ?: Build.MODEL

    override fun presentedFingerprint(origin: String): Promise<String> =
      Promise.parallel { PinnedTransport.presentedFingerprint(origin) }

    override fun send(request: PinnedRequest): Promise<PinnedResponse> = Promise.parallel { exchange(request) }

    // The same exchange carrying an image: its bytes go and come as Base64 text.
    override fun sendBinary(request: PinnedRequest, body: String): Promise<PinnedResponse> =
      Promise.parallel {
      // Only a JSON answer carries a credential, so the bytes path never captures one.
      if (request.credential == CredentialUse.CAPTURE) throw AccessException("invalid-request")
      val sent = if (body.isEmpty()) ByteArray(0) else Base64.decode(body, Base64.DEFAULT)
      val reply = deliver(request, sent)
      PinnedResponse(reply.status.toDouble(), Base64.encodeToString(reply.body, Base64.NO_WRAP))
    }

    override fun pickImage(): Promise<PickedImage?> = ImagePicker.pick()

    override fun stored(): Promise<StoredConnection?> = Promise.parallel {
      ConnectionStore.read(context)?.let { StoredConnection(it.origins.toTypedArray(), it.fingerprint, it.record) }
    }

    override fun updateRecord(record: String): Promise<Boolean> =
      Promise.parallel { ConnectionStore.updateRecord(context, record) }

    override fun forget(): Promise<Unit> = Promise.parallel { ConnectionStore.forget(context) }

    // Phone-local view state, kept apart from the Keystore-sealed pairing store. A reinstall clears it with the app data.
    override fun readLocal(key: String): String? = localValues.getString(key, null)

    override fun writeLocal(key: String, value: String) {
      localValues.edit().putString(key, value).commit()
    }

    // Copying is the phone's own clipboard, so the Run's text never leaves the device.
    override fun copyText(text: String) {
      val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      Handler(Looper.getMainLooper()).post { manager.setPrimaryClip(ClipData.newPlainText("AgentEasel", text)) }
    }

    override fun copiedText(): String? {
      val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      return manager.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()
    }

    override fun takeLink(): String? = IncomingLinks.take()

    override fun setLinkListener(listener: Callback<(link: String) -> Unit>?) = IncomingLinks.listen(listener)

    private fun exchange(request: PinnedRequest): PinnedResponse {
      val reply = deliver(request, request.body?.toByteArray(Charsets.UTF_8))
      if (request.credential != CredentialUse.CAPTURE || reply.status != 201)
        return PinnedResponse(reply.status.toDouble(), reply.body.decodeToString())
      return PinnedResponse(reply.status.toDouble(), capture(reply.body.decodeToString(), request))
    }

    private fun deliver(request: PinnedRequest, body: ByteArray?): PinnedReply {
      val headers = request.headers.filterKeys { !it.equals("authorization", ignoreCase = true) }.toMutableMap()
      if (request.credential == CredentialUse.ATTACH) {
        val secret = ConnectionStore.read(context)
        if (secret == null || secret.fingerprint != request.fingerprint || request.origin !in secret.origins)
          throw AccessException("no-credential")
        headers["Authorization"] = "Bearer ${secret.credential}"
      }
      return PinnedTransport.send(
        request.origin,
        request.fingerprint,
        request.method,
        request.path,
        headers,
        body,
      )
    }

    private fun capture(body: String, request: PinnedRequest): String {
      val grant = JSONObject(body)
      val value = grant.getJSONObject("value")
      val credential = value.optString("credential")
      val origins = request.storeOrigins?.toList()
      val record = request.storeRecord
      if (credential.isEmpty() || origins == null || request.origin !in origins || record == null)
        throw AccessException("no-credential")
      ConnectionStore.write(context, StoredSecret(origins, request.fingerprint, record, credential))
      value.put("credential", "")
      return grant.toString()
    }
  }
}
