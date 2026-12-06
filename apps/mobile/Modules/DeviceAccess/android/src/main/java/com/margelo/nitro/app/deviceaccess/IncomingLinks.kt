package com.margelo.nitro.app.deviceaccess

import android.content.Intent
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitroui.runtime.NitroActivity
import com.margelo.nitroui.runtime.NitroActivityInitializer

object IncomingLinks : NitroActivityInitializer {
  private val lock = Any()
  private var pending: String? = null
  private var listener: Callback<(link: String) -> Unit>? = null

  override fun onCreate(activity: NitroActivity) {
    receive(activity.intent)
    activity.addOnNewIntentListener { intent -> receive(intent) }
  }

  private fun receive(intent: Intent?) {
    val data = intent?.data ?: return
    if (data.scheme?.lowercase() != "agenteasel") return
    val link = data.toString()
    intent.data = null
    val current = synchronized(lock) {
      if (listener == null) pending = link
      listener
    }
    current?.callOnUI(link)
  }

  fun take(): String? = synchronized(lock) {
    val link = pending
    pending = null
    link
  }

  fun listen(callback: Callback<(link: String) -> Unit>?) = synchronized(lock) { listener = callback }
}
