package com.margelo.nitro.app.platformchrome

import android.content.Context
import android.util.TypedValue
import android.widget.Button
import androidx.core.content.ContextCompat
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.NitroViewGroup
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

/** A row with the platform's ripple, which TalkBack reads as one button. */
class PressableGroup(context: Context) : NitroViewGroup(context) {
  init {
    isClickable = true
    isFocusable = true
    val ripple = TypedValue()
    context.theme.resolveAttribute(android.R.attr.selectableItemBackground, ripple, true)
    foreground = ContextCompat.getDrawable(context, ripple.resourceId)
  }

  override fun getAccessibilityClassName(): CharSequence = Button::class.java.name
}

class HybridNativePressable
private constructor(row: PressableGroup, override val nativeState: ViewState) :
  HybridNativePressableSpec(), NativeView, ViewOperations by nativeState {
  init {
    nativeState.bind(this)
    row.setOnClickListener { onPress?.callOnUI() }
  }

  override var onPress: Callback<() -> Unit>? = null

  companion object : HybridNativePressableSpec.Companion {
    override fun constructor(): HybridNativePressable {
      val row = PressableGroup(AndroidHost.context)
      return HybridNativePressable(row, ViewState(row))
    }
  }
}
