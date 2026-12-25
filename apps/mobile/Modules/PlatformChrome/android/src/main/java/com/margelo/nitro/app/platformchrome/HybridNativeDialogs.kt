package com.margelo.nitro.app.platformchrome

import androidx.appcompat.R as AppCompatR
import androidx.appcompat.app.AlertDialog
import com.google.android.material.R as MaterialR
import com.google.android.material.color.MaterialColors
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.createMainHandler
import com.margelo.nitro.renderer.AndroidHost

class HybridNativeDialogs : HybridNativeDialogsSpec() {
  companion object : HybridNativeDialogsSpec.Companion {
    override fun confirm(confirmation: Confirmation): Promise<Boolean> {
      val promise = Promise<Boolean>()
      createMainHandler().post {
        try {
          ask(confirmation, promise)
        } catch (error: Throwable) {
          promise.reject(error)
        }
      }
      return promise
    }

    private fun ask(confirmation: Confirmation, promise: Promise<Boolean>) {
      val dialog =
        MaterialAlertDialogBuilder(AndroidHost.activity)
          .setTitle(confirmation.title)
          .setMessage(confirmation.message)
          .setNegativeButton(confirmation.cancelLabel) { dialog, _ -> dialog.cancel() }
          .setPositiveButton(confirmation.confirmLabel) { _, _ -> promise.resolve(true) }
          .setOnCancelListener { promise.resolve(false) }
          .show()
      val cancel = dialog.getButton(AlertDialog.BUTTON_NEGATIVE)
      cancel.setTextColor(MaterialColors.getColor(cancel, MaterialR.attr.colorOnSurface))
      val confirm = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
      confirm.setTextColor(MaterialColors.getColor(confirm, AppCompatR.attr.colorError))
    }
  }
}
