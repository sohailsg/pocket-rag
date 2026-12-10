package com.localvoicerag.core.audio

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentLinkedQueue

/** 16 kHz mono PCM16 in 20 ms frames, broadcast to whoever is collecting [frames]. */
class MicCaptureEngine {
    private val _frames = MutableSharedFlow<ShortArray>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val frames: SharedFlow<ShortArray> = _frames.asSharedFlow()

    private var job: Job? = null

    /** The recording's audio session. Playback joins it so the echo canceler knows what to subtract. */
    @Volatile var audioSessionId = 0
        private set
    private val injected = ConcurrentLinkedQueue<ShortArray>()

    /** Test hook: this audio replaces the microphone signal, frame by frame at real-time speed. */
    fun inject(pcm: ShortArray) {
        var i = 0
        while (i < pcm.size) {
            val frame = ShortArray(FRAME_SAMPLES) // the last one is zero padded
            pcm.copyInto(frame, 0, i, minOf(i + FRAME_SAMPLES, pcm.size))
            injected.add(frame)
            i += FRAME_SAMPLES
        }
    }

    /** The caller must hold RECORD_AUDIO. [onError] runs if the microphone cannot be opened or stops delivering. */
    @SuppressLint("MissingPermission")
    fun start(scope: CoroutineScope, onError: (String) -> Unit) {
        if (job?.isActive == true) return
        job = scope.launch(Dispatchers.IO) {
            val min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val record = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION, // the source that gets echo cancellation, for barge-in
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                maxOf(min, FRAME_SAMPLES * 2 * 25),
            )
            if (record.state != AudioRecord.STATE_INITIALIZED) {
                record.release()
                onError("Could not open the microphone")
                return@launch
            }
            audioSessionId = record.audioSessionId
            val aec = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(record.audioSessionId) else null
            val ns = if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(record.audioSessionId) else null
            aec?.enabled = true
            ns?.enabled = true
            try {
                record.startRecording()
                Log.i(TAG, "capturing 16 kHz mono, session=$audioSessionId aec=${aec?.enabled == true} ns=${ns?.enabled == true}")
                val frame = ShortArray(FRAME_SAMPLES)
                var filled = 0
                while (isActive) {
                    val n = record.read(frame, filled, FRAME_SAMPLES - filled)
                    if (n < 0) {
                        onError("Microphone read failed ($n)")
                        break
                    }
                    filled += n
                    if (filled == FRAME_SAMPLES) {
                        _frames.tryEmit(injected.poll() ?: frame.copyOf())
                        filled = 0
                    }
                }
            } finally {
                audioSessionId = 0
                aec?.release()
                ns?.release()
                record.release()
            }
        }
    }

    suspend fun stop() {
        job?.cancelAndJoin()
        job = null
        injected.clear()
    }

    companion object {
        const val SAMPLE_RATE = 16_000
        const val FRAME_SAMPLES = 320 // 20 ms
        private const val TAG = "MicCapture"
    }
}
