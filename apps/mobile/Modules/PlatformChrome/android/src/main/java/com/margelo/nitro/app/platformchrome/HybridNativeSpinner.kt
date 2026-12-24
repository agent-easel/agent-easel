package com.margelo.nitro.app.platformchrome

import com.google.android.material.progressindicator.CircularProgressIndicator
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

class HybridNativeSpinner
private constructor(private val indicator: CircularProgressIndicator, override val nativeState: ViewState) :
  HybridNativeSpinnerSpec(), NativeView, ViewOperations by nativeState {
  init {
    nativeState.bind(this)
  }

  override var color: Double = 0.0
    set(value) {
      field = value
      indicator.setIndicatorColor(ViewState.colorToArgb(value))
    }

  companion object : HybridNativeSpinnerSpec.Companion {
    override fun constructor(): HybridNativeSpinner {
      val indicator = CircularProgressIndicator(AndroidHost.context)
      indicator.isIndeterminate = true
      indicator.indicatorSize = indicator.dp(20)
      indicator.trackThickness = indicator.dp(2)
      return HybridNativeSpinner(indicator, ViewState(ControlHost(indicator), ControlHost.measureOf(indicator)))
    }
  }
}
