package com.margelo.nitro.app.platformchrome

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.Menu
import android.widget.Button
import androidx.appcompat.R as AppCompatR
import androidx.appcompat.widget.PopupMenu
import androidx.core.graphics.ColorUtils
import com.google.android.material.R as MaterialR
import com.google.android.material.button.MaterialButton
import com.google.android.material.chip.Chip
import com.google.android.material.chip.ChipDrawable
import com.google.android.material.color.MaterialColors
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridImageLoaderSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// Material's own buttons, chips and extended floating button, in the app theme's colors.
class HybridNativeButton
private constructor(
  private val kind: ButtonKind,
  private val button: Button,
  override val nativeState: ViewState,
) : HybridNativeButtonSpec(), NativeView, ViewOperations by nativeState {
  init {
    nativeState.bind(this)
    button.setOnClickListener {
      if (kind == ButtonKind.MENU) {
        showOptions()
      } else {
        // A chip checks itself on a press. Its state belongs to the screen, so it goes back until that changes it.
        showSelection()
        onPress?.callOnUI()
      }
    }
  }

  override var label: String = ""
    set(value) {
      field = value
      if (kind == ButtonKind.ICON) button.contentDescription = value else button.text = value
      sizeChanged()
    }

  override var sfSymbol: String? = null

  override var icon: HybridImageLoaderSpec? = null
    set(value) {
      field = value
      val button = button as? MaterialButton ?: return
      if (value == null) {
        button.icon = null
      } else {
        // The icon's place is kept while it loads, so the label does not move.
        button.icon = button.icon ?: ColorDrawable(Color.TRANSPARENT)
        loadIcon(value) { if (icon === value) button.icon = it }
      }
      sizeChanged()
    }

  override var iconTrailing: Boolean = false
    set(value) {
      field = value
      if (kind == ButtonKind.MENU) return
      (button as? MaterialButton)?.iconGravity =
        if (value) MaterialButton.ICON_GRAVITY_TEXT_END else MaterialButton.ICON_GRAVITY_TEXT_START
    }

  override var tintColor: Double? = null
    set(value) {
      field = value
      value?.let(ViewState::colorToArgb)?.let { tint(button, it) }
    }

  override var enabled: Boolean = true
    set(value) {
      field = value
      button.isEnabled = value
      // Material has no disabled look for a floating button.
      if (kind == ButtonKind.FLOATING) button.alpha = if (value) 1f else DISABLED_ALPHA / 255f
    }

  override var selected: Boolean = false
    set(value) {
      field = value
      showSelection()
      sizeChanged()
    }

  override var options: Array<ButtonOption> = emptyArray()
  override var selectedOption: String? = null
  override var onPress: Callback<() -> Unit>? = null
  override var onOption: Callback<(id: String) -> Unit>? = null

  // A text view of a fixed width takes a new label without a layout request, and would then report its old size.
  private fun sizeChanged() {
    button.requestLayout()
    nativeState.layoutNode.markDirty()
  }

  private fun showSelection() {
    (button as? Chip)?.isChecked = selected
  }

  private fun showOptions() {
    val popup = PopupMenu(button.context, button, Gravity.END)
    val shown = options
    shown.forEachIndexed { index, option ->
      popup.menu.add(OPTIONS_GROUP, index, index, option.label).isChecked = option.id == selectedOption
    }
    popup.menu.setGroupCheckable(OPTIONS_GROUP, true, true)
    popup.setOnMenuItemClickListener { item ->
      onOption?.callOnUI(shown[item.itemId].id)
      true
    }
    popup.show()
  }

  companion object : HybridNativeButtonSpec.Companion {
    private const val DISABLED_ALPHA = 97
    private const val OPTIONS_GROUP = Menu.FIRST

    override fun constructor(kind: ButtonKind): HybridNativeButton {
      val button = create(AndroidHost.context, kind)
      button.isSingleLine = true
      button.ellipsize = TextUtils.TruncateAt.END
      return HybridNativeButton(kind, button, ViewState(ControlHost(button), ControlHost.measureOf(button)))
    }

    private fun create(context: Context, kind: ButtonKind): Button =
      when (kind) {
        ButtonKind.PRIMARY -> large(MaterialButton(context, null, MaterialR.attr.materialButtonStyle))
        ButtonKind.SECONDARY -> large(outlined(context))
        ButtonKind.SMALL -> compact(outlined(context), padding = 16)
        ButtonKind.PLAIN -> compact(text(context), padding = 0)
        ButtonKind.ICON -> MaterialButton(context, null, MaterialR.attr.materialIconButtonStyle)
        ButtonKind.CHIP -> filterChip(context)
        ButtonKind.FLOATING ->
          ExtendedFloatingActionButton(context, null, MaterialR.attr.extendedFloatingActionButtonPrimaryStyle)
        ButtonKind.MENU ->
          compact(text(context), padding = 0).apply {
            iconSize = dp(24)
            setIconResource(MaterialR.drawable.mtrl_ic_arrow_drop_down)
            iconGravity = MaterialButton.ICON_GRAVITY_TEXT_END
          }
      }

    // Only the main action has the primary color.
    private fun outlined(context: Context) =
      MaterialButton(context, null, MaterialR.attr.materialButtonOutlinedStyle).apply {
        tint(this, MaterialColors.getColor(this, MaterialR.attr.colorOnSurface))
      }

    private fun tint(button: Button, color: Int) {
      val states =
        ColorStateList(
          arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
          intArrayOf(ColorUtils.setAlphaComponent(color, DISABLED_ALPHA), color),
        )
      button.setTextColor(states)
      (button as? MaterialButton)?.iconTint = states
    }

    private fun text(context: Context) = MaterialButton(context, null, AppCompatR.attr.borderlessButtonStyle)

    private fun large(button: MaterialButton) =
      button.apply {
        iconSize = dp(20)
        insetTop = 0
        insetBottom = 0
        minimumHeight = dp(52)
        textSize = 16f
      }

    private fun compact(button: MaterialButton, padding: Int) =
      button.apply {
        iconSize = dp(18)
        insetTop = 0
        insetBottom = 0
        minimumHeight = dp(40)
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(padding), 0, dp(padding), 0)
      }

    private fun filterChip(context: Context) =
      Chip(context).apply {
        setChipDrawable(ChipDrawable.createFromAttributes(context, null, 0, MaterialR.style.Widget_Material3_Chip_Filter))
        isCheckable = true
        // A chip draws the page color under a clear background, which would be a dark hole on a raised sheet.
        chipBackgroundColor = whenChecked(this, AppCompatR.attr.colorPrimary, MaterialR.attr.colorSurfaceContainerHigh)
        setTextColor(whenChecked(this, MaterialR.attr.colorOnPrimary, MaterialR.attr.colorOnSurface))
        checkedIconTint = ColorStateList.valueOf(MaterialColors.getColor(this, MaterialR.attr.colorOnPrimary))
      }

    private fun whenChecked(view: Chip, checked: Int, unchecked: Int) =
      ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
        intArrayOf(MaterialColors.getColor(view, checked), MaterialColors.getColor(view, unchecked)),
      )
  }
}
