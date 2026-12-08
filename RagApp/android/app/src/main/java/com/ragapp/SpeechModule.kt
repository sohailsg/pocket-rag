package com.ragapp

import android.media.AudioAttributes
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/** Reads text aloud with the phone's own text-to-speech engine (offline when the English voice is installed). */
class SpeechModule(ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  private var tts: TextToSpeech? = null
  private var ready = false
  private val waiting = ConcurrentHashMap<String, Promise>()
  private var counter = 0
  private val pending = ArrayList<Pair<Promise, (TextToSpeech) -> Unit>>()

  override fun getName() = "Speech"

  private fun withEngine(promise: Promise, job: (TextToSpeech) -> Unit) {
    val existing = tts
    if (existing != null && ready) {
      job(existing)
      return
    }
    synchronized(pending) {
      pending.add(promise to job)
      if (existing != null) return
      tts = TextToSpeech(reactApplicationContext) { status ->
        if (status == TextToSpeech.SUCCESS) {
          val t = tts!!
          t.language = Locale.US
          t.setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .build(),
          )
          t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) { emitTtsAudioStart(reactApplicationContext, "android") }
            override fun onDone(id: String?) { id?.let { waiting.remove(it)?.resolve(true) } }
            @Deprecated("old API") override fun onError(id: String?) { id?.let { waiting.remove(it)?.resolve(false) } }
            override fun onStop(id: String?, interrupted: Boolean) { id?.let { waiting.remove(it)?.resolve(false) } }
          })
          ready = true
          val jobs = synchronized(pending) { ArrayList(pending).also { pending.clear() } }
          jobs.forEach { (_, fn) -> fn(t) }
        } else {
          Log.e("SpeechModule", "TextToSpeech init failed with status=$status")
          ready = false
          tts = null
          val jobs = synchronized(pending) { ArrayList(pending).also { pending.clear() } }
          jobs.forEach { (p, _) -> p.resolve(false) }
        }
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
    withEngine(promise) { t ->
      val id = "u${++counter}"
      waiting[id] = promise
      t.setSpeechRate(rate.toFloat())
      if (t.speak(text, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) {
        waiting.remove(id)?.resolve(false)
      }
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    tts?.stop()
    synchronized(pending) {
      val jobs = ArrayList(pending)
      pending.clear()
      jobs.forEach { (p, _) -> p.resolve(false) }
    }
    val all = waiting.keys.toList()
    all.forEach { waiting.remove(it)?.resolve(false) }
    promise.resolve(true)
  }

  override fun invalidate() {
    tts?.shutdown()
    super.invalidate()
  }
}
