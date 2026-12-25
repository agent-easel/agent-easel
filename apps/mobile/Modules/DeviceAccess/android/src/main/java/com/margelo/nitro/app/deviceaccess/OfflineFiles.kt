package com.margelo.nitro.app.deviceaccess

import android.content.Context
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.net.URLEncoder

// What the phone last read from its server, one file per entry. It can be read again, so backups leave it out.
object OfflineFiles {
  private fun file(context: Context, key: String): AtomicFile {
    val directory = File(context.noBackupFilesDir, "offline").apply { mkdirs() }
    return AtomicFile(File(directory, URLEncoder.encode(key, "UTF-8")))
  }

  fun read(context: Context, key: String): String? = try {
    file(context, key).readFully().decodeToString()
  } catch (_: FileNotFoundException) {
    null
  }

  // An empty value removes the entry.
  fun write(context: Context, key: String, value: String) {
    val file = file(context, key)
    if (value.isEmpty()) return file.delete()
    val stream = file.startWrite()
    try {
      stream.write(value.toByteArray(Charsets.UTF_8))
      file.finishWrite(stream)
    } catch (error: Throwable) {
      file.failWrite(stream)
      throw error
    }
  }
}
