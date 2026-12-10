package com.localvoicerag.core.speech

import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.io.File

/** Silero VAD as a per-window speech probability. It takes 512-sample (32 ms) windows, so 20 ms frames are buffered. */
class SileroVad(model: File) : AutoCloseable {
    private val vad = Vad(
        null,
        VadModelConfig(
            sileroVadModelConfig = SileroVadModelConfig(model = model.path, windowSize = WINDOW),
            sampleRate = 16_000,
            numThreads = 1,
        ),
    )
    private val window = FloatArray(WINDOW)
    private var filled = 0

    /** Calls [onWindow] with (speech probability, samples) for every complete window. */
    fun accept(frame: ShortArray, onWindow: (Float, FloatArray) -> Unit) {
        for (s in frame) {
            window[filled++] = s / 32768f
            if (filled == WINDOW) {
                filled = 0
                onWindow(vad.compute(window), window)
            }
        }
    }

    fun reset() {
        filled = 0
        vad.reset()
    }

    override fun close() = vad.release()

    companion object {
        const val WINDOW = 512
        const val WINDOW_MS = 32
    }
}
