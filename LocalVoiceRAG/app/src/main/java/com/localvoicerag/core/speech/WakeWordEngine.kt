package com.localvoicerag.core.speech

import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.io.File

/** Sherpa-ONNX keyword spotter (3.3M-parameter Zipformer, int8). This is all that runs while the assistant is idle. */
class WakeWordEngine(modelDir: File, val phrase: String = DEFAULT_PHRASE) : AutoCloseable {
    private val spotter: KeywordSpotter
    private val stream: OnlineStream

    init {
        val vocabulary = File(modelDir, "tokens.txt").readLines().map { it.substringBeforeLast(' ') }.toSet()
        val line = requireNotNull(KeywordTokenizer.keywordsLine(phrase, vocabulary)) {
            "The wake phrase \"$phrase\" cannot be spelled with this model (use English words)"
        }
        val keywords = File(modelDir, "keywords.txt").apply { writeText(line + "\n") }
        spotter = KeywordSpotter(
            null,
            KeywordSpotterConfig(
                featConfig = FeatureConfig(sampleRate = 16_000, featureDim = 80),
                modelConfig = OnlineModelConfig(
                    transducer = OnlineTransducerModelConfig(
                        encoder = File(modelDir, "encoder.onnx").path,
                        decoder = File(modelDir, "decoder.onnx").path,
                        joiner = File(modelDir, "joiner.onnx").path,
                    ),
                    tokens = File(modelDir, "tokens.txt").path,
                    numThreads = 1,
                ),
                keywordsFile = keywords.path,
                // Measured: 59 of 60 detections at these values, against 49 of 60 at 1.5 / 0.2.
                keywordsScore = 2.0f,
                keywordsThreshold = 0.1f,
            ),
        )
        stream = spotter.createStream("")
        check(stream.ptr != 0L) { "Sherpa-ONNX rejected the keyword line: $line" }
        Log.i(TAG, "wake phrase \"$phrase\" as: $line")
    }

    /** Feed one frame; true when the wake phrase has just been heard. */
    fun accept(frame: ShortArray): Boolean {
        stream.acceptWaveform(frame.toFloats(), 16_000)
        var heard = false
        while (spotter.isReady(stream)) {
            spotter.decode(stream)
            if (spotter.getResult(stream).keyword.isNotEmpty()) {
                spotter.reset(stream)
                heard = true
            }
        }
        return heard
    }

    override fun close() {
        stream.release()
        spotter.release()
    }

    companion object {
        const val DEFAULT_PHRASE = "HEY NOVA"
        private const val TAG = "WakeWord"
    }
}

fun ShortArray.toFloats(): FloatArray = FloatArray(size) { this[it] / 32768f }
