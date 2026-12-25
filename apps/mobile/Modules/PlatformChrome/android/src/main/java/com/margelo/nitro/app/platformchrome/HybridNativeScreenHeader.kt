package com.margelo.nitro.app.platformchrome

import android.content.res.ColorStateList
import android.graphics.Color
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import androidx.appcompat.R as AppCompatR
import androidx.appcompat.widget.SearchView
import com.google.android.material.R as MaterialR
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.button.MaterialButton
import com.google.android.material.color.MaterialColors
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// The Material 3 small top app bar: a MaterialToolbar with its title, navigation icon, items, overflow and search.
class HybridNativeScreenHeader
private constructor(
  private val toolbar: MaterialToolbar,
  override val nativeState: ViewState,
) : HybridNativeScreenHeaderSpec(), NativeView, ViewOperations by nativeState {
  private val defaultTint = MaterialColors.getColor(toolbar, MaterialR.attr.colorOnSurface)
  private var searchField: SearchView? = null
  private var pressed = emptyList<String>()

  init {
    nativeState.bind(this)
    toolbar.setOnMenuItemClickListener { item ->
      val id = pressed.getOrNull(item.itemId) ?: return@setOnMenuItemClickListener false
      onAction?.callOnUI(id)
      true
    }
    toolbar.setNavigationOnClickListener { navigation?.let { onAction?.callOnUI(it.id) } }
  }

  override var title: String = ""
    set(value) {
      field = value
      showTitle()
    }

  override var largeTitle: Boolean = false

  override var tintColor: Double? = null
    set(value) {
      field = value
      toolbar.setTitleTextColor(tint(null))
      updateNavigation()
      updateMenu()
    }

  override var actions: Array<HeaderAction> = emptyArray()
    set(value) {
      field = value
      updateMenu()
    }

  override var navigation: HeaderAction? = null
    set(value) {
      field = value
      updateNavigation()
    }

  override var searchPlaceholder: String? = null
    set(value) {
      if (field == value) return
      field = value
      updateSearch()
      showTitle()
    }

  override var onAction: Callback<(id: String) -> Unit>? = null
  override var onSearch: Callback<(query: String) -> Unit>? = null

  // The search field takes the title's place, as in Material's full-screen search.
  private fun showTitle() {
    toolbar.title = if (searchPlaceholder == null) title else null
  }

  private fun tint(color: Double?, enabled: Boolean = true): Int {
    val value = color ?: tintColor
    val argb = if (value == null) defaultTint else ViewState.colorToArgb(value)
    return if (enabled) argb else Color.argb(DISABLED_ALPHA, Color.red(argb), Color.green(argb), Color.blue(argb))
  }

  private fun updateMenu() {
    val menu = toolbar.menu
    menu.clear()
    val ids = mutableListOf<String>()
    fun add(id: String, label: String, enabled: Boolean?): MenuItem {
      val item = menu.add(Menu.NONE, ids.size, ids.size, label)
      item.isEnabled = enabled ?: true
      ids.add(id)
      return item
    }
    for (action in actions) {
      val overflow = action.menu
      if (overflow == null) showItem(add(action.id, action.label, action.enabled), action)
      else for (choice in overflow) add(choice.id, choice.label, choice.enabled)
    }
    pressed = ids
  }

  private fun showItem(item: MenuItem, action: HeaderAction) {
    item.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS)
    item.contentDescription = action.label
    if (action.role == HeaderActionRole.CONFIRM) {
      item.actionView = confirmButton(action)
      return
    }
    item.iconTintList = ColorStateList.valueOf(tint(action.tintColor, action.enabled ?: true))
    val shown = actions
    action.icon?.let { loader ->
      loadIcon(loader) { if (actions === shown) item.icon = it.sized(toolbar.dp(ICON_SIZE)) }
    }
  }

  private fun confirmButton(action: HeaderAction) =
    MaterialButton(toolbar.context, null, MaterialR.attr.materialIconButtonFilledStyle).apply {
      setIconResource(MaterialR.drawable.m3_ic_check_24px)
      contentDescription = action.label
      isEnabled = action.enabled ?: true
      setOnClickListener { onAction?.callOnUI(action.id) }
    }

  private fun updateNavigation() {
    val current = navigation
    toolbar.navigationContentDescription = current?.label
    when (current?.role) {
      HeaderActionRole.BACK -> toolbar.setNavigationIcon(MaterialR.drawable.ic_arrow_back_black_24)
      HeaderActionRole.CLOSE -> toolbar.setNavigationIcon(MaterialR.drawable.ic_clear_black_24)
      else -> toolbar.navigationIcon = null
    }
    if (current != null) toolbar.setNavigationIconTint(tint(current.tintColor))
  }

  private fun updateSearch() {
    searchField?.let(toolbar::removeView)
    searchField = null
    val placeholder = searchPlaceholder ?: return
    val field = SearchView(toolbar.context)
    // The bar already has a Back arrow, so the field needs neither its own search icon nor an underline.
    field.findViewById<ImageView>(AppCompatR.id.search_mag_icon).setImageDrawable(null)
    field.findViewById<View>(AppCompatR.id.search_plate).background = null
    field.setIconifiedByDefault(false)
    field.maxWidth = Int.MAX_VALUE
    field.queryHint = placeholder
    field.setOnQueryTextListener(
      object : SearchView.OnQueryTextListener {
        override fun onQueryTextChange(query: String): Boolean {
          onSearch?.callOnUI(query)
          return true
        }

        override fun onQueryTextSubmit(query: String): Boolean {
          field.clearFocus()
          return true
        }
      }
    )
    toolbar.addView(field, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    // Opens the keyboard once the screen is on, because the person came here to type.
    field.post { field.isIconified = false }
    searchField = field
  }

  companion object : HybridNativeScreenHeaderSpec.Companion {
    private const val DISABLED_ALPHA = 97
    private const val ICON_SIZE = 24
    private const val END_PADDING = 4

    override fun constructor(): HybridNativeScreenHeader {
      val toolbar = MaterialToolbar(AndroidHost.context)
      toolbar.setBackgroundColor(Color.TRANSPARENT)
      // Material places the last icon 16dp from the edge: this padding and the 12dp around it in its touch target.
      toolbar.setPaddingRelative(0, 0, toolbar.dp(END_PADDING), 0)
      return HybridNativeScreenHeader(toolbar, ViewState(ControlHost(toolbar)))
    }
  }
}
