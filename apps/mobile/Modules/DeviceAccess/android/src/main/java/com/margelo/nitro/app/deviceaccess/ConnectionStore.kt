package com.margelo.nitro.app.deviceaccess

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONArray
import org.json.JSONObject

class StoredSecret(
  val origins: List<String>,
  val fingerprint: String,
  val record: String,
  val credential: String,
)

// The connection is encrypted with a non-exportable Android Keystore key; only the ciphertext is in preferences.
object ConnectionStore {
  private const val KEY_ALIAS = "app.agenteasel.mobile.server-access"
  private const val PREFERENCES = "app.agenteasel.mobile.server-access"
  private const val ENTRY = "connection"
  private const val GCM_TAG_BITS = 128
  private val lock = Any()

  // Every request reads the connection, so it stays in memory once decrypted.
  private var held: StoredSecret? = null

  private fun key(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private fun preferences(context: Context) = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  private fun readUnlocked(context: Context): StoredSecret? {
    held?.let { return it }
    val sealed = preferences(context).getString(ENTRY, null) ?: return null
    return try {
      val bytes = Base64.decode(sealed, Base64.NO_WRAP)
      val iv = bytes.copyOfRange(0, 12)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(GCM_TAG_BITS, iv))
      val json = JSONObject(String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8))
      val origins = json.getJSONArray("origins")
      StoredSecret(
        origins = List(origins.length()) { origins.getString(it) },
        fingerprint = json.getString("fingerprint"),
        record = json.getString("record"),
        credential = json.getString("credential"),
      ).also { held = it }
    } catch (_: Exception) {
      preferences(context).edit().remove(ENTRY).commit()
      null
    }
  }

  private fun writeUnlocked(context: Context, secret: StoredSecret) {
    held = null
    val json = JSONObject()
      .put("origins", JSONArray(secret.origins))
      .put("fingerprint", secret.fingerprint)
      .put("record", secret.record)
      .put("credential", secret.credential)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val sealed = cipher.iv + cipher.doFinal(json.toString().toByteArray(Charsets.UTF_8))
    val saved = preferences(context).edit().putString(ENTRY, Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()
    if (!saved) throw AccessException("no-credential")
    held = secret
  }

  fun read(context: Context): StoredSecret? = synchronized(lock) { readUnlocked(context) }

  fun write(context: Context, secret: StoredSecret) = synchronized(lock) { writeUnlocked(context, secret) }

  fun updateRecord(context: Context, record: String): Boolean = synchronized(lock) {
    val secret = readUnlocked(context) ?: return false
    writeUnlocked(context, StoredSecret(secret.origins, secret.fingerprint, record, secret.credential))
    true
  }

  fun forget(context: Context) = synchronized(lock) {
    held = null
    preferences(context).edit().remove(ENTRY).commit()
    Unit
  }
}
