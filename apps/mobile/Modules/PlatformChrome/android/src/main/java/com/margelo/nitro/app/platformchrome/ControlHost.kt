package com.margelo.nitro.app.platformchrome

import android.content.Context
import android.view.View
import android.widget.FrameLayout
import com.margelo.nitro.renderer.LayoutNode

/**
 * Holds one Material control. The renderer paints its own background on the view it is given and lays it out
 * only when its frame changes, so the control keeps its shape in here and is laid out again when it changes.
 */
class ControlHost(private val control: View) : FrameLayout(control.context) {
  private var isLayingOut = false
  private var relayout: Runnable? = null

  init {
    clipChildren = false
    clipToPadding = false
    addView(control, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    relayout = Runnable(::layoutInPlace)
  }

  override fun requestLayout() {
    super.requestLayout()
    val pending = relayout ?: return
    if (isLayingOut) return
    removeCallbacks(pending)
    post(pending)
  }

  private fun layoutInPlace() {
    if (width == 0 || height == 0) return
    isLayingOut = true
    measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
    )
    layout(left, top, right, bottom)
    isLayingOut = false
  }

  companion object {
    private const val EXACTLY = 1
    private const val AT_MOST = 2

    /** Sizes a layout node by the control's own measurement. */
    fun measureOf(control: View) = LayoutNode.Measure { width, widthMode, height, heightMode ->
      val density = control.resources.displayMetrics.density
      val widthSpec = spec(width, widthMode, density)
      control.measure(widthSpec, spec(height, heightMode, density))
      // Layout rounds the origin and the size separately, which can take one pixel and cut the label.
      val filled = widthMode == AT_MOST && control.measuredWidth >= MeasureSpec.getSize(widthSpec)
      val spare = if (widthMode == EXACTLY || filled) 0 else 1
      val measuredWidth = ((control.measuredWidth + spare) / density).toRawBits().toLong()
      val measuredHeight = (control.measuredHeight / density).toRawBits().toLong() and 0xffffffffL
      (measuredWidth shl 32) or measuredHeight
    }

    private fun spec(value: Float, mode: Int, density: Float) = when (mode) {
      0 -> MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
      EXACTLY -> MeasureSpec.makeMeasureSpec((value * density).toInt(), MeasureSpec.EXACTLY)
      else -> MeasureSpec.makeMeasureSpec((value * density).toInt(), MeasureSpec.AT_MOST)
    }
  }
}
