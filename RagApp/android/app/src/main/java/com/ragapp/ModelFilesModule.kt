package com.ragapp

import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

/**
 * Manages GGUF model files in the app's private storage (filesDir): list, import from a content URI
 * (streamed, so a 1 GB model never sits in memory) and delete. Runs off the UI thread.
 */
class ModelFilesModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  override fun getName() = "ModelFiles"

  /** .gguf models, plus whisper speech models (ggml-*.bin). */
  private fun isModelName(n: String) =
    !n.startsWith(".") && ((n.endsWith(".gguf", ignoreCase = true) && n.length > 5) || (n.startsWith("ggml-") && n.endsWith(".bin")))

  private fun safeName(name: String): String? {
    val n = name.substringAfterLast('/').trim()
    return if (isModelName(n)) n else null
  }

  @ReactMethod
  fun list(promise: Promise) {
    val out = Arguments.createArray()
    ctx.filesDir.listFiles { f -> f.isFile && isModelName(f.name) }
      ?.sortedBy { it.name }
      ?.forEach {
        val m = Arguments.createMap()
        m.putString("name", it.name)
        m.putString("path", it.absolutePath)
        m.putDouble("bytes", it.length().toDouble())
        out.pushMap(m)
      }
    promise.resolve(out)
  }

  /** Copies the picked file to filesDir/<destName>. Resolves with the final size in bytes. */
  @ReactMethod
  fun importModel(uri: String, destName: String, promise: Promise) {
    val name = safeName(destName)
    if (name == null) {
      promise.reject("E_NAME", "Model files must end in .gguf (or be a whisper ggml-*.bin)")
      return
    }
    Thread {
      val tmp = File(ctx.filesDir, "$name.part")
      try {
        ctx.contentResolver.openInputStream(Uri.parse(uri)).use { input ->
          if (input == null) {
            promise.reject("E_OPEN", "Cannot open the selected file")
            return@Thread
          }
          tmp.outputStream().use { input.copyTo(it, 1 shl 20) }
        }
        // Reject anything that is not a GGUF file before replacing a working model.
        val magic = ByteArray(4)
        tmp.inputStream().use { it.read(magic) }
        val head = String(magic, Charsets.US_ASCII)
        // whisper ggml files start with "lmgg" (the little-endian bytes of 0x67676d6c)
        val ok = if (name.endsWith(".bin")) head == "lmgg" || head == "GGUF" else head == "GGUF"
        if (!ok) {
          tmp.delete()
          promise.reject("E_FORMAT", "Not a GGUF model file")
          return@Thread
        }
        val dest = File(ctx.filesDir, name)
        dest.delete()
        if (!tmp.renameTo(dest)) {
          promise.reject("E_MOVE", "Could not save the model")
          return@Thread
        }
        promise.resolve(dest.length().toDouble())
      } catch (e: Throwable) {
        tmp.delete()
        promise.reject("E_IMPORT", e.message ?: e.toString(), e)
      }
    }.start()
  }

  @ReactMethod
  fun delete(name: String, promise: Promise) {
    val n = safeName(name)
    promise.resolve(n != null && File(ctx.filesDir, n).delete())
  }
}
