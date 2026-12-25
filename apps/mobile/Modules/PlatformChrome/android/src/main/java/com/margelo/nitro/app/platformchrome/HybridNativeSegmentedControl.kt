package com.margelo.nitro.app.platformchrome

import android.widget.LinearLayout
import com.google.android.material.R as MaterialR
import com.google.android.material.button.MaterialButton
import com.google.android.material.button.MaterialButtonToggleGroup
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// Material's segmented button, with the check mark on the chosen segment.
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
      val button = group.findViewById<MaterialButton>(checkedId)
      if (isChecked) button.setIconResource(MaterialR.drawable.m3_ic_check_24px) else button.icon = null
      if (applying || !isChecked) return@addOnButtonCheckedListener
      val option = segments.getOrNull(checkedId) ?: return@addOnButtonCheckedListener
      selectedId = option.id
      onSelect?.callOnUI(option.id)
    }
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
    segments.forEachIndexed { index, option ->
      val button = MaterialButton(group.context, null, MaterialR.attr.materialButtonOutlinedStyle)
      button.id = index
      button.text = option.label
      button.isCheckable = true
      button.iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
      button.iconSize = button.dp(18)
      button.insetTop = 0
      button.insetBottom = 0
      button.setPadding(0, 0, 0, 0)
      group.addView(button, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f))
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
      val group = MaterialButtonToggleGroup(AndroidHost.context)
      return HybridNativeSegmentedControl(group, ViewState(ControlHost(group)))
    }
  }
}
