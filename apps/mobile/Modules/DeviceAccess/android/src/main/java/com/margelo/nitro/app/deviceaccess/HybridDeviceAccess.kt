package com.margelo.nitro.app.deviceaccess

import android.os.Build
import android.provider.Settings
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import org.json.JSONObject

// The credential only moves between the TLS connection and the Keystore-sealed store; JavaScript never receives it.
class HybridDeviceAccess : HybridDeviceAccessSpec() {
  companion object : HybridDeviceAccessSpec.Companion {
    private val context get() = AndroidHost.context.applicationContext

    override val deviceLabel: String
      get() = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
        ?.takeIf { it.isNotBlank() } ?: Build.MODEL

    override fun presentedFingerprint(origin: String): Promise<String> =
      Promise.parallel { PinnedTransport.presentedFingerprint(origin) }

    override fun send(request: PinnedRequest): Promise<PinnedResponse> = Promise.parallel { exchange(request) }

    override fun stored(): Promise<StoredConnection?> = Promise.parallel {
      ConnectionStore.read(context)?.let { StoredConnection(it.origins.toTypedArray(), it.fingerprint, it.record) }
    }

    override fun updateRecord(record: String): Promise<Boolean> =
      Promise.parallel { ConnectionStore.updateRecord(context, record) }

    override fun forget(): Promise<Unit> = Promise.parallel { ConnectionStore.forget(context) }

    override fun takeLink(): String? = IncomingLinks.take()

    override fun setLinkListener(listener: Callback<(link: String) -> Unit>?) = IncomingLinks.listen(listener)

    private fun exchange(request: PinnedRequest): PinnedResponse {
      val headers = request.headers.filterKeys { !it.equals("authorization", ignoreCase = true) }.toMutableMap()
      if (request.credential == CredentialUse.ATTACH) {
        val secret = ConnectionStore.read(context)
        if (secret == null || secret.fingerprint != request.fingerprint || request.origin !in secret.origins)
          throw AccessException("no-credential")
        headers["Authorization"] = "Bearer ${secret.credential}"
      }
      val reply = PinnedTransport.send(request.origin, request.fingerprint, request.method, request.path, headers, request.body)
      if (request.credential != CredentialUse.CAPTURE || reply.status != 201)
        return PinnedResponse(reply.status.toDouble(), reply.body)
      return PinnedResponse(reply.status.toDouble(), capture(reply.body, request))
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
