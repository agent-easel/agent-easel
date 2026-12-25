package com.margelo.nitro.app.platformchrome

import android.Manifest
import android.content.pm.PackageManager
import android.view.View
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.NotFoundException
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState
import java.util.UUID
import java.util.concurrent.Executors

// The camera runs only while the view is attached and active; each distinct code is reported once.
class HybridQrScanner
private constructor(
  private val preview: PreviewView,
  override val nativeState: ViewState,
) : HybridQrScannerSpec(), NativeView, ViewOperations by nativeState {
  private val analysisExecutor = Executors.newSingleThreadExecutor()
  private val reader = MultiFormatReader().apply {
    setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)))
  }
  private var provider: ProcessCameraProvider? = null
  private var permission: ActivityResultLauncher<String>? = null
  private var lastCode: String? = null

  init {
    nativeState.bind(this)
    preview.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(view: View) = update()
      override fun onViewDetachedFromWindow(view: View) = update()
    })
  }

  override var active: Boolean = false
    set(value) {
      field = value
      update()
    }

  override var onCode: Callback<(code: String) -> Unit>? = null
  override var onStatus: Callback<(status: ScannerStatus) -> Unit>? = null

  private fun status(value: ScannerStatus) {
    onStatus?.callOnUI(value)
  }

  private fun update() {
    if (!active || !preview.isAttachedToWindow) {
      stop()
      return
    }
    lastCode = null
    status(ScannerStatus.STARTING)
    val activity = AndroidHost.activity
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      start()
      return
    }
    val launcher = activity.activityResultRegistry.register(
      "app.agenteasel.mobile.camera.${UUID.randomUUID()}",
      ActivityResultContracts.RequestPermission(),
    ) { granted ->
      permission?.unregister()
      permission = null
      if (!granted) status(ScannerStatus.DENIED) else if (active && preview.isAttachedToWindow) start()
    }
    permission = launcher
    launcher.launch(Manifest.permission.CAMERA)
  }

  private fun start() {
    val activity = AndroidHost.activity
    val future = ProcessCameraProvider.getInstance(activity)
    future.addListener({
      val cameras = try {
        future.get()
      } catch (_: Exception) {
        status(ScannerStatus.UNAVAILABLE)
        return@addListener
      }
      if (!active || !preview.isAttachedToWindow) return@addListener
      if (!cameras.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
        status(ScannerStatus.UNAVAILABLE)
        return@addListener
      }
      val previewUseCase = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
      val analysis = ImageAnalysis.Builder()
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .build()
        .also { it.setAnalyzer(analysisExecutor, ::analyze) }
      cameras.unbindAll()
      cameras.bindToLifecycle(activity, CameraSelector.DEFAULT_BACK_CAMERA, previewUseCase, analysis)
      provider = cameras
      status(ScannerStatus.RUNNING)
    }, ContextCompat.getMainExecutor(activity))
  }

  private fun stop() {
    provider?.unbindAll()
    provider = null
  }

  private fun analyze(image: ImageProxy) {
    image.use {
      val plane = it.planes[0]
      val buffer = plane.buffer
      val bytes = ByteArray(buffer.remaining()).also(buffer::get)
      val source = PlanarYUVLuminanceSource(bytes, plane.rowStride, it.height, 0, 0, it.width, it.height, false)
      val code = try {
        reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
      } catch (_: NotFoundException) {
        null
      } finally {
        reader.reset()
      }
      if (code != null) preview.post { report(code) }
    }
  }

  private fun report(code: String) {
    if (!active || code == lastCode) return
    lastCode = code
    onCode?.callOnUI(code)
  }

  companion object : HybridQrScannerSpec.Companion {
    override fun constructor(): HybridQrScanner {
      val preview = PreviewView(AndroidHost.context)
      preview.implementationMode = PreviewView.ImplementationMode.COMPATIBLE
      preview.scaleType = PreviewView.ScaleType.FILL_CENTER
      return HybridQrScanner(preview, ViewState(preview))
    }
  }
}
