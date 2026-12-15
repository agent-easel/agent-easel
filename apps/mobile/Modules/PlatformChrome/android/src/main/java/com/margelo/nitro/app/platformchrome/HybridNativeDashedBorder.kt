package com.margelo.nitro.app.platformchrome

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// A rounded rectangle stroked with a dash pattern, which the style system has no stroke for.
private class DashedBorderView(context: Context) : View(context) {
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 1f
    color = DEFAULT_COLOR
  }
  private val box = RectF()
  var strokeRadius = 8f
    set(value) {
      field = value
      invalidate()
    }
  var pattern = floatArrayOf(6f, 4f)
    set(value) {
      field = value
      invalidate()
    }

  fun paintColor(color: Int) {
    stroke.color = color
    invalidate()
  }

  fun thickness(width: Float) {
    stroke.strokeWidth = width
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val thickness = stroke.strokeWidth
    if (thickness <= 0f || width <= thickness || height <= thickness) return
    stroke.pathEffect = DashPathEffect(pattern, 0f)
    box.set(thickness / 2f, thickness / 2f, width - thickness / 2f, height - thickness / 2f)
    val radius = strokeRadius.coerceAtMost(box.width() / 2f).coerceAtMost(box.height() / 2f)
    canvas.drawRoundRect(box, radius, radius, stroke)
  }

  companion object {
    private val DEFAULT_COLOR = Color.parseColor("#27272AFF")
  }
}

class HybridNativeDashedBorder
private constructor(
  private val border: DashedBorderView,
  override val nativeState: ViewState,
) : HybridNativeDashedBorderSpec(), NativeView, ViewOperations by nativeState {
  init {
    nativeState.bind(this)
  }

  override var color: Double = 0.0
    set(value) {
      field = value
      border.paintColor(ViewState.colorToArgb(value))
    }

  override var strokeWidth: Double = 1.0
    set(value) {
      field = value
      border.thickness(value.toFloat().coerceAtLeast(0f))
    }

  override var strokeRadius: Double = 8.0
    set(value) {
      field = value
      border.strokeRadius = value.toFloat().coerceAtLeast(0f)
    }

  override var dashLength: Double = 6.0
    set(value) {
      field = value
      repeat()
    }

  override var gapLength: Double = 4.0
    set(value) {
      field = value
      repeat()
    }

  private fun repeat() {
    border.pattern =
      floatArrayOf(dashLength.toFloat().coerceAtLeast(1f), gapLength.toFloat().coerceAtLeast(1f))
  }

  companion object : HybridNativeDashedBorderSpec.Companion {
    override fun constructor(): HybridNativeDashedBorder {
      val border = DashedBorderView(AndroidHost.context)
      return HybridNativeDashedBorder(border, ViewState(border))
    }
  }
}
