package com.localvoicerag.core.speech

import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.io.File

sealed class SttEvent {
    data class Partial(val text: String) : SttEvent()
    data class Final(val text: String) : SttEvent()
    data object SpeechStarted : SttEvent()
}

/** Silero VAD finds where speech starts and ends; a streaming Zipformer transcribes it while it is spoken. */
class StreamingSttEngine(modelDir: File, vadModel: File) : AutoCloseable {
    private val recognizer = OnlineRecognizer(
        null,
        OnlineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = 16_000, featureDim = 80),
            modelConfig = OnlineModelConfig(
                transducer = OnlineTransducerModelConfig(
                    encoder = File(modelDir, "encoder.onnx").path,
                    decoder = File(modelDir, "decoder.onnx").path,
                    joiner = File(modelDir, "joiner.onnx").path,
                ),
                tokens = File(modelDir, "tokens.txt").path,
                numThreads = 2,
            ),
            enableEndpoint = false, // the VAD decides when the utterance ends
        ),
    )
    private val vad = SileroVad(vadModel)
    private var stream: OnlineStream? = null
    private var speaking = false
    private var loudWindows = 0
    private var silenceMs = 0
    private var speechMs = 0
    private var lastPartial = ""

    /** Wall-clock time of the last window that contained speech, for latency measurements. */
    var lastSpeechAt = 0L
        private set

    val isSpeaking: Boolean get() = speaking

    /** Starts a new utterance. */
    fun begin() {
        stream?.release()
        stream = recognizer.createStream("").also {
            // The streaming model drops the first sounds if speech starts on its very first frame.
            it.acceptWaveform(FloatArray(16_000 * 3 / 10), 16_000)
        }
        vad.reset()
        speaking = false
        loudWindows = 0
        silenceMs = 0
        speechMs = 0
        lastPartial = ""
    }

    fun accept(frame: ShortArray): List<SttEvent> {
        val s = stream ?: return emptyList()
        val events = mutableListOf<SttEvent>()
        s.acceptWaveform(frame.toFloats(), 16_000)
        vad.accept(frame) { probability, _ ->
            if (probability >= SPEECH) {
                silenceMs = 0
                lastSpeechAt = System.currentTimeMillis()
                if (!speaking && ++loudWindows >= 2) {
                    speaking = true
                    events.add(SttEvent.SpeechStarted)
                }
            } else {
                loudWindows = 0
                if (speaking && probability < SILENCE) silenceMs += SileroVad.WINDOW_MS
            }
            if (speaking) speechMs += SileroVad.WINDOW_MS
        }
        while (recognizer.isReady(s)) recognizer.decode(s)
        val text = recognizer.getResult(s).text.trim().lowercase()
        if (text != lastPartial && text.isNotEmpty()) {
            lastPartial = text
            events.add(SttEvent.Partial(text))
        }
        if (speaking && (silenceMs >= END_SILENCE_MS || speechMs >= MAX_UTTERANCE_MS)) {
            events.add(SttEvent.Final(finish(s)))
        }
        return events
    }

    private fun finish(s: OnlineStream): String {
        // The streaming model holds back the last few frames until it sees some audio after them.
        s.acceptWaveform(FloatArray(16_000 / 2), 16_000)
        s.inputFinished()
        while (recognizer.isReady(s)) recognizer.decode(s)
        val text = recognizer.getResult(s).text.trim().lowercase()
        s.release()
        stream = null
        speaking = false
        return text
    }

    override fun close() {
        stream?.release()
        stream = null
        vad.close()
        recognizer.release()
    }

    private companion object {
        const val SPEECH = 0.5f
        const val SILENCE = 0.35f
        const val END_SILENCE_MS = 500
        const val MAX_UTTERANCE_MS = 15_000
    }
}
