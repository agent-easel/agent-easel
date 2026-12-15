package com.margelo.nitro.app.platformchrome

import android.content.res.ColorStateList
import android.graphics.Color
import android.view.ContextThemeWrapper
import android.view.Menu
import android.view.MenuItem
import android.view.View
import com.google.android.material.R as MaterialR
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.color.MaterialColors
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.ErrorSource
import com.margelo.nitro.core.GlobalErrorHandler
import com.margelo.nitro.core.RuntimeResources
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.core.createMainHandler
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.HybridImageLoaderSpec
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

// The Material 3 small top app bar: a MaterialToolbar with the title and action items.
class HybridNativeScreenHeader
private constructor(
  private val toolbar: MaterialToolbar,
  override val nativeState: ViewState,
) : HybridNativeScreenHeaderSpec(), NativeView, ViewOperations by nativeState {
  private val handler = createMainHandler()
  private val defaultTint = MaterialColors.getColor(toolbar, MaterialR.attr.colorOnSurface)

  init {
    nativeState.bind(this)
    toolbar.setBackgroundColor(Color.TRANSPARENT)
    toolbar.setOnMenuItemClickListener { item ->
      val action = actions.getOrNull(item.itemId) ?: return@setOnMenuItemClickListener false
      onAction?.callOnUI(action.id)
      true
    }
    toolbar.setNavigationOnClickListener { navigation?.let { onAction?.callOnUI(it.id) } }
  }

  override var title: String = ""
    set(value) {
      field = value
      toolbar.title = value
    }

  override var largeTitle: Boolean = false

  override var tintColor: Double? = null
    set(value) {
      field = value
      toolbar.setTitleTextColor(tint(null))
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

  override var onAction: Callback<(id: String) -> Unit>? = null

  private fun tint(color: Double?, enabled: Boolean = true): Int {
    val value = color ?: tintColor
    val argb = if (value == null) defaultTint else ViewState.colorToArgb(value)
    return if (enabled) argb else Color.argb(DISABLED_ALPHA, Color.red(argb), Color.green(argb), Color.blue(argb))
  }

  private fun updateMenu() {
    val menu = toolbar.menu
    menu.clear()
    val current = actions
    current.forEachIndexed { index, action ->
      val item = menu.add(Menu.NONE, index, index, action.label)
      item.setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS)
      item.contentDescription = action.label
      item.isEnabled = action.enabled ?: true
      item.iconTintList = ColorStateList.valueOf(tint(action.tintColor, action.enabled ?: true))
      action.icon?.let { loadIcon(it, item, current) }
    }
  }

  private fun updateNavigation() {
    val current = navigation
    if (current == null) {
      toolbar.navigationIcon = null
      relayout()
      return
    }
    toolbar.navigationContentDescription = current.label
    val loader = current.icon ?: return
    val result = loader.loadImage()
    result.then { image ->
      onMain {
        if (navigation !== current) return@onMain
        toolbar.navigationIcon = image.makeDrawable()
        toolbar.setNavigationIconTint(tint(current.tintColor))
        relayout()
      }
    }
    result.catch { error -> onMain { GlobalErrorHandler.reportError(ErrorSource.UI_CALLBACK, error) } }
  }

  // The renderer lays the toolbar out only when its frame changes, so the navigation button
  // added after the icon loads would otherwise stay 0x0: invisible and untappable.
  private fun relayout() {
    val width = toolbar.width
    val height = toolbar.height
    if (width == 0 || height == 0) return
    toolbar.measure(
      View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
    )
    toolbar.layout(toolbar.left, toolbar.top, toolbar.right, toolbar.bottom)
  }

  private fun loadIcon(loader: HybridImageLoaderSpec, item: MenuItem, owner: Array<HeaderAction>) {
    val result = loader.loadImage()
    result.then { image -> onMain { if (actions === owner) item.icon = image.makeDrawable() } }
    result.catch { error -> onMain { GlobalErrorHandler.reportError(ErrorSource.UI_CALLBACK, error) } }
  }

  private fun onMain(action: () -> Unit) {
    handler.post { RuntimeResources.whenActive(action) }
  }

  companion object : HybridNativeScreenHeaderSpec.Companion {
    private const val DISABLED_ALPHA = 97


    override fun constructor(): HybridNativeScreenHeader {
      val context = ContextThemeWrapper(AndroidHost.context, MaterialR.style.Theme_Material3_DayNight_NoActionBar)
      val toolbar = MaterialToolbar(context)
      toolbar.setTitleTextAppearance(context, MaterialR.style.TextAppearance_Material3_TitleLarge)
      return HybridNativeScreenHeader(toolbar, ViewState(toolbar))
    }
  }
}
