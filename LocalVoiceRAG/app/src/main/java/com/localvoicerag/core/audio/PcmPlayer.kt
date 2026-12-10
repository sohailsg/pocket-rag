package com.localvoicerag.core.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/**
 * A streaming AudioTrack for the assistant's voice. One instance per reply.
 *
 * It plays as voice communication in the microphone's audio session ([sessionId]), which is the output path that
 * phones' hardware echo cancelers use as their reference.
 */
class PcmPlayer(private val sampleRate: Int, sessionId: Int = 0) : AutoCloseable {
    private val track = AudioTrack.Builder()
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        .setAudioFormat(
            AudioFormat.Builder()
                .setSampleRate(sampleRate)
                .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build(),
        )
        .setTransferMode(AudioTrack.MODE_STREAM)
        .apply { if (sessionId > 0) setSessionId(sessionId) }
        .setBufferSizeInBytes(
            // About 250 ms. It must be a whole number of 4-byte float samples.
            maxOf(
                AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT),
                sampleRate / 4 * 4,
            ),
        )
        .build()

    private var framesWritten = 0L
    private var closed = false
    @Volatile private var interrupted = false

    /** Non-blocking writes, so cancellation and [interrupt] take effect within a few milliseconds. */
    suspend fun write(samples: FloatArray) {
        var offset = 0
        while (offset < samples.size && !interrupted) {
            val n = synchronized(this) {
                if (closed || interrupted) return
                if (track.playState != AudioTrack.PLAYSTATE_PLAYING) track.play()
                track.write(samples, offset, min(2048, samples.size - offset), AudioTrack.WRITE_NON_BLOCKING)
            }
            check(n >= 0) { "AudioTrack write failed: $n" }
            offset += n
            framesWritten += n
            if (n == 0) delay(10)
        }
    }

    /** Waits until everything written has been heard. */
    suspend fun drain() {
        synchronized(this) { if (!closed && !interrupted) track.stop() } // stop() plays out what is buffered
        var waited = 0
        val limit = (framesWritten * 1000 / sampleRate).toInt() + 500
        while (waited < limit) {
            val done = synchronized(this) { closed || interrupted || track.playbackHeadPosition >= framesWritten }
            if (done) return
            delay(20)
            waited += 20
        }
    }

    /** Barge-in: silence now and drop whatever is queued. */
    @Synchronized
    fun interrupt() {
        interrupted = true
        if (!closed) {
            track.pause()
            track.flush()
        }
    }

    @Synchronized
    override fun close() {
        if (closed) return
        closed = true
        track.release()
    }
}

/** The short two-note "I'm listening" sound. */
suspend fun playChime(sessionId: Int = 0) {
    val rate = 16_000
    val note = rate * 9 / 100
    val samples = FloatArray(note * 2) { i ->
        val frequency = if (i < note) 880.0 else 1320.0
        val position = i % note
        val fade = min(1.0, min(position, note - position) / 160.0)
        (sin(2 * PI * frequency * i / rate) * 0.25 * fade).toFloat()
    }
    PcmPlayer(rate, sessionId).use {
        it.write(samples)
        it.drain()
    }
}
