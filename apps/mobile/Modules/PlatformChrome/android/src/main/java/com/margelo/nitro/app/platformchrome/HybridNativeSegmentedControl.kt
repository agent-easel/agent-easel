package com.margelo.nitro.app.platformchrome

import android.content.res.ColorStateList
import android.graphics.Color
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.widget.LinearLayout
import com.google.android.material.R as MaterialR
import com.google.android.material.button.MaterialButton
import com.google.android.material.button.MaterialButtonToggleGroup
import com.google.android.material.color.MaterialColors
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

class HybridNativeSegmentedControl
private constructor(
  private val group: MaterialButtonToggleGroup,
  override val nativeState: ViewState,
) : HybridNativeSegmentedControlSpec(), NativeView, ViewOperations by nativeState {
  private var applying = false

  init {
    nativeState.bind(this)
    group.isSingleSelection = true
    group.isSelectionRequired = true
    group.addOnButtonCheckedListener { _, checkedId, isChecked ->
      if (applying || !isChecked) return@addOnButtonCheckedListener
      val option = segments.getOrNull(checkedId) ?: return@addOnButtonCheckedListener
      selectedId = option.id
      onSelect?.callOnUI(option.id)
    }
    group.contentDescription = "Library segments"
  }

  override var segments: Array<SegmentOption> = emptyArray()
    set(value) {
      field = value
      rebuild()
    }

  override var selectedId: String = ""
    set(value) {
      field = value
      select(value)
    }

  override var onSelect: Callback<(id: String) -> Unit>? = null

  private fun rebuild() {
    applying = true
    group.removeAllViews()
    val context = group.context
    val onSurface = MaterialColors.getColor(group, MaterialR.attr.colorOnSurface)
    val outline = MaterialColors.getColor(group, MaterialR.attr.colorOutline)
    segments.forEachIndexed { index, option ->
      val button =
        MaterialButton(
          context,
          null,
          MaterialR.attr.materialButtonOutlinedStyle,
        )
      button.id = index
      button.text = option.label
      button.isCheckable = true
      button.contentDescription = option.label
      button.tag = option.id
      button.insetTop = 0
      button.insetBottom = 0
      button.minHeight =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 40f, context.resources.displayMetrics)
          .toInt()
      button.setTextColor(onSurface)
      button.strokeColor = ColorStateList.valueOf(outline)
      button.backgroundTintList =
        ColorStateList(
          arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
          intArrayOf(Color.argb(0x3D, 0x63, 0x66, 0xF1), Color.TRANSPARENT),
        )
      group.addView(
        button,
        LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
      )
    }
    applying = false
    select(selectedId)
  }

  private fun select(id: String) {
    val index = segments.indexOfFirst { it.id == id }
    if (index < 0) return
    applying = true
    group.check(index)
    applying = false
  }

  companion object : HybridNativeSegmentedControlSpec.Companion {
    override fun constructor(): HybridNativeSegmentedControl {
      val context =
        ContextThemeWrapper(AndroidHost.context, MaterialR.style.Theme_Material3_DayNight_NoActionBar)
      val group = MaterialButtonToggleGroup(context)
      return HybridNativeSegmentedControl(group, ViewState(group))
    }
  }
}
