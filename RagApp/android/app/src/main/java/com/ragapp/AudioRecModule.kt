package com.ragapp

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.view.WindowManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Push-to-talk recorder: 16 kHz mono 16-bit audio (what whisper expects), saved as a WAV file on stop. */
class AudioRecModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  private var rec: AudioRecord? = null
  private var thread: Thread? = null
  @Volatile private var running = false
  private val pcm = ByteArrayOutputStream()
  private val RATE = 16000
  private val MAX_SECONDS = 30

  override fun getName() = "AudioRec"

  @SuppressLint("MissingPermission")
  private fun openRecorder(bufBytes: Int): AudioRecord? {
    for (src in intArrayOf(MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC)) {
      val r = AudioRecord(src, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufBytes)
      if (r.state == AudioRecord.STATE_INITIALIZED) {
        return r
      }
      r.release()
    }
    return null
  }

  private fun attachEffects(sessionId: Int): Pair<AcousticEchoCanceler?, NoiseSuppressor?> {
    val aec = try {
      if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(sessionId)?.apply { enabled = true } else null
    } catch (_: Throwable) { null }
    val ns = try {
      if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(sessionId)?.apply { enabled = true } else null
    } catch (_: Throwable) { null }
    return aec to ns
  }

  /** Keep the phone screen awake while hands-free voice chat is active. */
  @ReactMethod
  fun setKeepAwake(on: Boolean) {
    val act = ctx.currentActivity ?: return
    act.runOnUiThread {
      if (on) {
        act.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        act.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }

  @SuppressLint("MissingPermission")
  @ReactMethod
  fun start(promise: Promise) {
    if (running) {
      promise.resolve(true)
      return
    }
    try {
      val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val r = AudioRecord(MediaRecorder.AudioSource.MIC, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE))
      if (r.state != AudioRecord.STATE_INITIALIZED) {
        r.release()
        promise.reject("E_MIC", "The microphone could not be opened. Check the microphone permission.")
        return
      }
      pcm.reset()
      rec = r
      running = true
      r.startRecording()
      thread = Thread {
        val buf = ByteArray(4096)
        while (running && pcm.size() < RATE * 2 * MAX_SECONDS) {
          val n = r.read(buf, 0, buf.size)
          if (n > 0) pcm.write(buf, 0, n) else if (n < 0) break
        }
      }.also { it.start() }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_MIC", e.message ?: "Could not start recording")
    }
  }

  private fun clipMap(data: ByteArray, reason: String): com.facebook.react.bridge.WritableMap {
    var peak = 0
    val sb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
    while (sb.hasRemaining()) peak = maxOf(peak, Math.abs(sb.get().toInt()))
    val f = File(ctx.cacheDir, "voice.wav")
    f.outputStream().use { o ->
      val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
      h.put("RIFF".toByteArray()).putInt(36 + data.size).put("WAVEfmt ".toByteArray()).putInt(16)
      h.putShort(1).putShort(1).putInt(RATE).putInt(RATE * 2).putShort(2).putShort(16)
      h.put("data".toByteArray()).putInt(data.size)
      o.write(h.array()); o.write(data)
    }
    val out = com.facebook.react.bridge.Arguments.createMap()
    out.putString("path", f.absolutePath)
    out.putDouble("seconds", data.size / (RATE * 2.0))
    out.putDouble("peak", peak / 32768.0)
    out.putString("reason", reason)
    return out
  }

  /** Stops recording and resolves with the WAV file path and the loudest sample (0..1), so silence can be skipped. */
  @ReactMethod
  fun stop(promise: Promise) {
    try {
      running = false
      thread?.join(1500)
      rec?.let { it.stop(); it.release() }
      rec = null
      promise.resolve(clipMap(pcm.toByteArray(), "stopped"))
    } catch (e: Exception) {
      promise.reject("E_MIC", e.message ?: "Could not stop recording")
    }
  }

  @Volatile private var cancelled = false

  /**
   * Hands-free: records until the speaker has talked and then been quiet for `silenceMs`, or nobody spoke for
   * `waitMs`. Resolves with the clip and reason "speech", "none" (nobody spoke), "max" or "cancelled".
   */
  @SuppressLint("MissingPermission")
  @ReactMethod
  fun listen(waitMs: Double, silenceMs: Double, promise: Promise) {
    if (running) {
      promise.reject("E_MIC", "Already recording")
      return
    }
    try {
      val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val r = openRecorder(maxOf(if (min > 0) min else 0, RATE))
      if (r == null) {
        promise.reject("E_MIC", "The microphone could not be opened. Check the microphone permission.")
        return
      }
      val (aec, ns) = attachEffects(r.audioSessionId)
      pcm.reset()
      rec = r
      running = true
      cancelled = false
      r.startRecording()
      thread = Thread {
        val frame = RATE / 50 // 20 ms
        val buf = ShortArray(frame)
        val preRoll = ArrayDeque<ByteArray>(12) // keep ~200 ms before speech starts
        var floor = 0.008
        var speechFrames = 0
        var quietFrames = 0
        var spoke = false
        var frames = 0
        var reason = "max"
        while (running) {
          val n = r.read(buf, 0, frame)
          if (n <= 0) break
          var sum = 0.0
          for (i in 0 until n) { val v = buf[i] / 32768.0; sum += v * v }
          val rms = Math.sqrt(sum / n)
          val bb = ByteBuffer.allocate(n * 2).order(ByteOrder.LITTLE_ENDIAN)
          for (i in 0 until n) bb.putShort(buf[i])
          val frameBytes = bb.array()
          frames++
          val loud = rms > maxOf(0.015, floor * 2.5)
          if (!spoke) {
            if (preRoll.size >= 10) preRoll.removeFirst()
            preRoll.addLast(frameBytes)
            if (loud) {
              speechFrames++
              if (speechFrames >= 4) {
                spoke = true
                quietFrames = 0
                for (pb in preRoll) pcm.write(pb)
                preRoll.clear()
              }
            } else {
              speechFrames = 0
              floor = (floor * 0.9 + rms * 0.1).coerceIn(0.004, 0.03)
              if (frames * 20 >= waitMs) { reason = "none"; break }
            }
          } else {
            pcm.write(frameBytes)
            if (loud) {
              quietFrames = 0
            } else {
              quietFrames++
              if (quietFrames * 20 >= silenceMs) { reason = "speech"; break }
            }
          }
          if (frames >= 50 * MAX_SECONDS) { reason = "max"; break }
        }
        if (cancelled) reason = "cancelled"
        running = false
        try { r.stop() } catch (_: Exception) {}
        try { aec?.release() } catch (_: Exception) {}
        try { ns?.release() } catch (_: Exception) {}
        r.release()
        rec = null
        try { promise.resolve(clipMap(pcm.toByteArray(), reason)) } catch (e: Exception) { promise.reject("E_MIC", e.message ?: "Recording failed") }
      }.also { it.start() }
    } catch (e: Exception) {
      running = false
      promise.reject("E_MIC", e.message ?: "Could not start recording")
    }
  }

  /** Ends a listen() early; its promise then resolves with reason "cancelled". */
  @ReactMethod
  fun cancel(promise: Promise) {
    cancelled = true
    running = false
    promise.resolve(true)
  }
}
