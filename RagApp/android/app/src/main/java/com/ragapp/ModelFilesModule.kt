package com.ragapp

import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import android.os.StatFs
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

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

  /**
   * Test/dev path for release builds (run-as is unavailable): moves model files that were `adb push`ed into
   * <external app dir>/models/ into filesDir, so they show up like picker imports. Resolves with the names moved.
   */
  @ReactMethod
  fun adoptPushed(promise: Promise) {
    Thread {
      try {
        val out = Arguments.createArray()
        val dir = ctx.getExternalFilesDir(null)?.let { File(it, "models") }
        dir?.listFiles { f -> f.isFile && isModelName(f.name) }?.forEach { src ->
          val tmp = File(ctx.filesDir, "${src.name}.part")
          src.inputStream().use { i -> tmp.outputStream().use { o -> i.copyTo(o, 1 shl 20) } }
          val dest = File(ctx.filesDir, src.name)
          if (tmp.length() == src.length() && (!dest.exists() || dest.delete()) && tmp.renameTo(dest)) {
            src.delete()
            out.pushString(src.name)
          } else {
            tmp.delete()
          }
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("E_ADOPT", e)
      }
    }.start()
  }

  // ---- download-once (plan Phase 4) ----
  private val cancels = ConcurrentHashMap<String, AtomicBoolean>()
  private class Cancelled : Exception()

  private fun emitProgress(id: String, done: Long, total: Long) {
    try {
      if (!ctx.hasActiveReactInstance()) return
      ctx.emitDeviceEvent("ModelDownload", Arguments.createMap().apply {
        putString("id", id)
        putDouble("done", done.toDouble())
        putDouble("total", total.toDouble())
      })
    } catch (_: Exception) {}
  }

  /** GET with an optional Range, following redirects by hand so the Range header survives the hop to the CDN. */
  private fun open(url: String, from: Long): HttpURLConnection {
    var u = url
    repeat(6) {
      val c = URL(u).openConnection() as HttpURLConnection
      c.instanceFollowRedirects = false
      c.connectTimeout = 20_000
      c.readTimeout = 60_000
      c.setRequestProperty("User-Agent", "RagApp-model-download")
      if (from > 0) c.setRequestProperty("Range", "bytes=$from-")
      val code = c.responseCode
      if (code in 300..399) {
        val loc = c.getHeaderField("Location") ?: throw IOException("redirect without Location")
        c.disconnect()
        u = URL(URL(u), loc).toString()
        if (!u.startsWith("https://")) throw IOException("refusing non-https redirect")
        return@repeat
      }
      return c
    }
    throw IOException("too many redirects")
  }

  private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

  /**
   * Downloads url into filesDir/<destName>: streams to <destName>.part (resumed with HTTP Range if a .part exists),
   * checks free space first, verifies the size and SHA-256, and only then renames it into place, so a half-written or
   * tampered file is never listed or loaded. Emits "ModelDownload" {id, done, total} about 3 times a second.
   * Rejects with E_CANCELLED (the .part is kept for resuming), E_SPACE, E_SHA or E_DOWNLOAD.
   */
  @ReactMethod
  fun download(id: String, url: String, sha256: String, destName: String, expectedBytes: Double, promise: Promise) {
    val name = safeName(destName)
    if (name == null || !url.startsWith("https://")) {
      promise.reject("E_NAME", "Bad model name or non-https URL")
      return
    }
    val cancel = AtomicBoolean(false)
    cancels[id] = cancel
    Thread {
      val part = File(ctx.filesDir, "$name.part")
      val dest = File(ctx.filesDir, name)
      val total = expectedBytes.toLong()
      try {
        if (dest.exists() && dest.length() == total) {
          promise.resolve(total.toDouble())
          return@Thread
        }
        if (part.exists() && part.length() > total) part.delete()
        var offset = if (part.exists()) part.length() else 0L
        val free = StatFs(ctx.filesDir.path).availableBytes
        if (free < (total - offset) + 200L * 1024 * 1024) {
          promise.reject("E_SPACE", "Not enough free space: need ${(total - offset) / 1_000_000} MB plus 200 MB, have ${free / 1_000_000} MB")
          return@Thread
        }
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(1 shl 20)
        if (offset > 0) part.inputStream().use { i -> while (true) { val n = i.read(buf); if (n < 0) break; md.update(buf, 0, n) } }
        val conn = open(url, offset)
        try {
          when (conn.responseCode) {
            206 -> {}
            200 -> if (offset > 0) { offset = 0; md.reset(); part.delete() } // server ignored Range: start over
            416 -> if (offset != total) throw IOException("HTTP 416")
            else -> throw IOException("HTTP ${conn.responseCode}")
          }
          var done = offset
          var lastEmit = 0L
          if (done < total) {
            FileOutputStream(part, offset > 0).use { out ->
              conn.inputStream.use { inp ->
                while (true) {
                  if (cancel.get()) throw Cancelled()
                  val n = inp.read(buf)
                  if (n < 0) break
                  out.write(buf, 0, n)
                  md.update(buf, 0, n)
                  done += n
                  val now = System.currentTimeMillis()
                  if (now - lastEmit > 300) { emitProgress(id, done, total); lastEmit = now }
                }
              }
            }
          }
          emitProgress(id, done, total)
        } finally {
          conn.disconnect()
        }
        if (part.length() != total) throw IOException("Incomplete download: ${part.length()} of $total bytes")
        val got = hex(md.digest())
        if (!got.equals(sha256, ignoreCase = true)) {
          part.delete()
          promise.reject("E_SHA", "Checksum mismatch for $name (got $got)")
          return@Thread
        }
        if (dest.exists()) dest.delete()
        if (!part.renameTo(dest)) throw IOException("Could not move $name into place")
        promise.resolve(total.toDouble())
      } catch (e: Cancelled) {
        promise.reject("E_CANCELLED", "Download cancelled")
      } catch (e: Exception) {
        promise.reject("E_DOWNLOAD", e.message ?: e.toString())
      } finally {
        cancels.remove(id)
      }
    }.start()
  }

  @ReactMethod
  fun cancelDownload(id: String, promise: Promise) {
    cancels[id]?.set(true)
    promise.resolve(cancels.containsKey(id))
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
