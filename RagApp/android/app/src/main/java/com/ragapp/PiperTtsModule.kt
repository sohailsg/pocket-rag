package com.ragapp

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Natural offline voice: a Piper (VITS) English voice run by sherpa-onnx. The voice ships in the APK assets.
 * Sentences are generated one thread ahead of playback so the next one is ready when the last ends.
 */
class PiperTtsModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  private var tts: OfflineTts? = null
  private val gen = Executors.newSingleThreadExecutor()
  private val play = Executors.newSingleThreadExecutor()
  private val epoch = AtomicInteger(0)
  @Volatile private var track: AudioTrack? = null

  override fun getName() = "PiperTts"

  /** Copies the bundled voice out of the APK once (the engine needs real file paths for espeak data). */
  private fun voiceDir(): File {
    val dir = File(ctx.filesDir, "tts")
    val mark = File(dir, ".v1")
    val ready = mark.exists() &&
      File(dir, "en_US-lessac-medium.onnx").exists() &&
      File(dir, "tokens.txt").exists() &&
      File(dir, "espeak-ng-data").isDirectory
    if (!ready) {
      copyAsset("tts", dir)
      mark.writeText("ok")
    }
    return dir
  }

  private fun copyAsset(path: String, dest: File) {
    val am = ctx.assets
    val kids = am.list(path) ?: emptyArray()
    if (kids.isEmpty()) {
      dest.parentFile?.mkdirs()
      am.open(path).use { i -> dest.outputStream().use { o -> i.copyTo(o, 1 shl 16) } }
    } else {
      dest.mkdirs()
      kids.forEach { copyAsset("$path/$it", File(dest, it)) }
    }
  }

  @Synchronized
  private fun engine(): OfflineTts {
    tts?.let { return it }
    val d = voiceDir()
    val vits = OfflineTtsVitsModelConfig(
      model = File(d, "en_US-lessac-medium.onnx").absolutePath,
      tokens = File(d, "tokens.txt").absolutePath,
      dataDir = File(d, "espeak-ng-data").absolutePath,
    )
    val cfg = OfflineTtsConfig(model = OfflineTtsModelConfig(vits = vits, numThreads = 4, debug = false, provider = "cpu"))
    return OfflineTts(null, cfg).also { tts = it }
  }

  /** Pre-extract voice assets and load the ONNX TTS engine in the background. */
  @ReactMethod
  fun warmUp(promise: Promise) {
    gen.execute {
      try {
        engine()
        promise.resolve(true)
      } catch (e: Throwable) {
        Log.e("PiperTts", "warmUp failed", e)
        promise.resolve(false)
      }
    }
  }

  /** Queue one piece of text. Resolves true when it has been spoken, false if it was stopped or failed. */
  @ReactMethod
  fun speak(text: String, rate: Double, promise: Promise) {
    if (text.isBlank()) {
      promise.resolve(true)
      return
    }
    val my = epoch.get()
    gen.execute {
      try {
        if (epoch.get() != my) { promise.resolve(false); return@execute }
        val audio = engine().generate(text, 0, rate.toFloat())
        if (epoch.get() != my || audio.samples.isEmpty()) {
          promise.resolve(audio.samples.isEmpty() && epoch.get() == my)
          return@execute
        }
        play.execute {
          try {
            if (epoch.get() != my) { promise.resolve(false); return@execute }
            promise.resolve(playSamples(audio.samples, audio.sampleRate, my))
          } catch (e: Throwable) {
            Log.e("PiperTts", "playback failed", e)
            promise.resolve(false)
          }
        }
      } catch (e: Throwable) {
        Log.e("PiperTts", "generate failed", e)
        promise.resolve(false)
      }
    }
  }

  private fun playSamples(samples: FloatArray, rate: Int, my: Int): Boolean {
    val pcm16 = ShortArray(samples.size) { i ->
      (samples[i].coerceIn(-1f, 1f) * 32767f).toInt().toShort()
    }
    val minBuf = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val bufBytes = maxOf(if (minBuf > 0) minBuf else 0, rate * 2)
    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
      .build()
    val t = AudioTrack.Builder()
      .setAudioAttributes(attrs)
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(rate)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build(),
      )
      .setBufferSizeInBytes(bufBytes)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    if (t.state != AudioTrack.STATE_INITIALIZED) {
      Log.e("PiperTts", "AudioTrack failed to initialize (rate=$rate, buf=$bufBytes)")
      t.release()
      return false
    }
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    @Suppress("DEPRECATION")
    am?.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
    track = t
    try {
      t.play()
      var off = 0
      while (off < pcm16.size && epoch.get() == my) {
        val n = t.write(pcm16, off, minOf(4096, pcm16.size - off))
        if (n <= 0) break
        if (off == 0) emitTtsAudioStart(ctx, "piper")
        off += n
      }
      val finished = off >= pcm16.size && epoch.get() == my
      if (finished) {
        val deadline = System.currentTimeMillis() + (pcm16.size * 1000L / rate) + 2500L
        while (t.playbackHeadPosition < pcm16.size && System.currentTimeMillis() < deadline && epoch.get() == my) {
          Thread.sleep(15)
        }
      }
      return finished && epoch.get() == my
    } finally {
      try { t.stop() } catch (_: Exception) {}
      try { t.release() } catch (_: Exception) {}
      track = null
      @Suppress("DEPRECATION")
      am?.abandonAudioFocus(null)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    epoch.incrementAndGet()
    try { track?.pause(); track?.flush() } catch (_: Exception) {}
    promise.resolve(true)
  }

  override fun invalidate() {
    epoch.incrementAndGet()
    tts?.release()
    super.invalidate()
  }
}
