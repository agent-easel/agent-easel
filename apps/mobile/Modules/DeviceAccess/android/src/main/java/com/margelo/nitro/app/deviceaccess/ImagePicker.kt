package com.margelo.nitro.app.deviceaccess

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import java.io.ByteArrayOutputStream
import java.security.MessageDigest

// The system's own photo picker, which needs no permission. The app receives the one chosen
// image's bytes and reports their digest. The bytes themselves cross the bridge separately.
object ImagePicker {
  private const val PICK_KEY = "app.agenteasel.pick-image"

  fun pick(): Promise<PickedImage?> {
    val promise = Promise<PickedImage?>()
    // Registering a launcher is a main-thread act of the Activity that owns it.
    Handler(Looper.getMainLooper()).post {
      try {
        var launcher: ActivityResultLauncher<PickVisualMediaRequest>? = null
        launcher = AndroidHost.activity.activityResultRegistry.register(
          PICK_KEY,
          ActivityResultContracts.PickVisualMedia(),
        ) { uri ->
          launcher?.unregister()
          if (uri == null) promise.resolve(null)
          else Promise.parallel { read(AndroidHost.context, uri) }.then(promise::resolve).catch(promise::reject)
        }
        launcher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
      } catch (error: Throwable) {
        promise.reject(error)
      }
    }
    return promise
  }

  private fun read(context: Context, uri: Uri): PickedImage {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
      ?: throw AccessException("invalid-request")
    val mimeType = signatureOf(bytes)
    if (mimeType != null) return picked(context, uri, bytes, mimeType)
    // A photo this host will not take, HEIC above all, is re-encoded here into one it will.
    val picture = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
      ?: throw AccessException("invalid-request")
    val jpeg = ByteArrayOutputStream().use { output ->
      picture.compress(Bitmap.CompressFormat.JPEG, 92, output)
      output.toByteArray()
    }
    return picked(context, uri, jpeg, "image/jpeg")
  }

  private fun picked(context: Context, uri: Uri, bytes: ByteArray, mimeType: String) = PickedImage(
    name = name(context, uri, mimeType),
    mimeType = mimeType,
    sha256 = digest(bytes),
    sizeBytes = bytes.size.toDouble(),
    data = Base64.encodeToString(bytes, Base64.NO_WRAP),
  )

  // The same file signatures the host reads from the bytes; a declared type never overrides them.
  private fun signatureOf(bytes: ByteArray): String? {
    fun starts(prefix: ByteArray, offset: Int = 0) =
      bytes.size >= offset + prefix.size && prefix.indices.all { bytes[offset + it] == prefix[it] }
    if (starts(byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))) return "image/png"
    if (starts(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte()))) return "image/jpeg"
    if (starts("GIF87a".toByteArray()) || starts("GIF89a".toByteArray())) return "image/gif"
    if (starts("RIFF".toByteArray()) && starts("WEBP".toByteArray(), 8)) return "image/webp"
    return null
  }

  private fun digest(bytes: ByteArray) =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun name(context: Context, uri: Uri, mimeType: String): String {
    val suggested = queryName(context, uri)
    val root = suggested?.substringBeforeLast('.')?.takeIf { it.isNotEmpty() } ?: "photo"
    return "$root.${fileExtension(mimeType)}"
  }

  private fun queryName(context: Context, uri: Uri) =
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      if (!cursor.moveToFirst() || cursor.isNull(0)) null else cursor.getString(0)
    }

  private fun fileExtension(mimeType: String) = when (mimeType) {
    "image/png" -> "png"
    "image/gif" -> "gif"
    "image/webp" -> "webp"
    else -> "jpg"
  }
}
