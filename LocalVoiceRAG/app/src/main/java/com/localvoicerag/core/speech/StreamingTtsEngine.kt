package com.localvoicerag.core.speech

import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import com.localvoicerag.core.audio.PcmPlayer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.Executors

/**
 * Piper voice. Text chunks are synthesised on one dedicated thread while earlier audio is still playing, and the
 * language model is never made to wait for either.
 */
class StreamingTtsEngine(modelDir: File) : AutoCloseable {
    private val thread = Executors.newSingleThreadExecutor { Thread(it, "tts") }.asCoroutineDispatcher()
    private val tts = OfflineTts(
        null,
        OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                vits = OfflineTtsVitsModelConfig(
                    model = File(modelDir, "en_US-lessac-medium.onnx").path,
                    tokens = File(modelDir, "tokens.txt").path,
                    dataDir = File(modelDir, "espeak-ng-data").path,
                ),
                numThreads = 2,
            ),
        ),
    )

    @Volatile private var player: PcmPlayer? = null

    /** Speaks the chunks as they arrive and returns when the last one has been heard. Cancel to stop. */
    suspend fun speak(chunks: Flow<String>, audioSessionId: Int = 0, onFirstAudio: () -> Unit = {}) = coroutineScope {
        val output = PcmPlayer(tts.sampleRate(), audioSessionId)
        player = output
        try {
            val audio = Channel<FloatArray>(capacity = 2)
            launch(thread) {
                chunks.buffer(Channel.UNLIMITED).collect { text -> audio.send(tts.generate(text, 0, 1.0f).samples) }
                audio.close()
            }
            withContext(Dispatchers.IO) {
                var first = true
                for (samples in audio) {
                    if (first) {
                        first = false
                        onFirstAudio()
                    }
                    output.write(samples)
                }
                output.drain()
            }
        } finally {
            output.close()
            if (player === output) player = null
        }
    }

    /** Silences the speaker at once (barge-in). The caller also cancels the coroutine running [speak]. */
    fun interrupt() {
        player?.interrupt()
    }

    /** Call only after any [speak] has finished. */
    override fun close() {
        thread.close()
        tts.release()
    }
}
