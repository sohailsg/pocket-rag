package com.localvoicerag.core.audio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.util.Log

/** Ducks other apps' audio while the assistant is awake. Focus is held for one turn, never while only waiting. */
class AudioFocusController(context: Context) {
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private var request: AudioFocusRequest? = null

    @Synchronized
    fun acquire(): Boolean {
        if (request != null) return true
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val r = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener { Log.i(TAG, "focus change $it") }
            .build()
        val granted = audioManager.requestAudioFocus(r) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        if (granted) request = r
        Log.i(TAG, "requested AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK granted=$granted")
        return granted
    }

    @Synchronized
    fun release() {
        val r = request ?: return
        audioManager.abandonAudioFocusRequest(r)
        request = null
        Log.i(TAG, "abandoned audio focus")
    }

    private companion object {
        const val TAG = "AudioFocus"
    }
}
