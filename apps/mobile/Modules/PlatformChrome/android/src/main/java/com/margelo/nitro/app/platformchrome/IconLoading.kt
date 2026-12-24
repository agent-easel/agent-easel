package com.margelo.nitro.app.platformchrome

import android.graphics.drawable.Drawable
import android.graphics.drawable.LayerDrawable
import android.view.View
import com.margelo.nitro.core.ErrorSource
import com.margelo.nitro.core.GlobalErrorHandler
import com.margelo.nitro.core.RuntimeResources
import com.margelo.nitro.core.createMainHandler
import com.margelo.nitro.renderer.HybridImageLoaderSpec

/** Loads an icon and gives it to [use] on the main thread. */
internal fun loadIcon(loader: HybridImageLoaderSpec, use: (Drawable) -> Unit) {
  val handler = createMainHandler()
  fun onMain(action: () -> Unit) {
    handler.post { RuntimeResources.whenActive(action) }
  }
  val result = loader.loadImage()
  result.then { image -> onMain { use(image.makeDrawable()) } }
  result.catch { error -> onMain { GlobalErrorHandler.reportError(ErrorSource.UI_CALLBACK, error) } }
}

/** The icon at one size, whatever size its file has. */
internal fun Drawable.sized(pixels: Int): Drawable =
  LayerDrawable(arrayOf(this)).apply { setLayerSize(0, pixels, pixels) }

internal fun View.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
