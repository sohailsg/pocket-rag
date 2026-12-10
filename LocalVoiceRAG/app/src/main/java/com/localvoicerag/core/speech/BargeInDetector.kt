package com.localvoicerag.core.speech

import java.io.File
import kotlin.math.sqrt

/**
 * The rule for "the user is talking over us": speech probability of at least 0.85, loud, and unbroken for at least
 * 250 ms. Echo that gets past the canceler tends to be quiet or patchy, so it does not pass.
 */
class BargeInGate {
    private var run = 0

    fun reset() {
        run = 0
    }

    /** One VAD window. True once enough qualifying windows have arrived in a row. */
    fun accept(probability: Float, rms: Float): Boolean {
        run = if (probability >= MIN_PROBABILITY && rms >= MIN_RMS) run + 1 else 0
        return run >= MIN_WINDOWS
    }

    companion object {
        const val MIN_PROBABILITY = 0.85f
        const val MIN_RMS = 0.04f
        const val SUSTAIN_MS = 250
        const val MIN_WINDOWS = (SUSTAIN_MS + SileroVad.WINDOW_MS - 1) / SileroVad.WINDOW_MS // 8 windows, 256 ms
    }
}

/** [BargeInGate] fed from the microphone through Silero VAD. */
class BargeInDetector(vadModel: File) : AutoCloseable {
    private val vad = SileroVad(vadModel)
    private val gate = BargeInGate()

    fun reset() {
        vad.reset()
        gate.reset()
    }

    fun accept(frame: ShortArray): Boolean {
        var triggered = false
        vad.accept(frame) { probability, samples ->
            var energy = 0f
            for (x in samples) energy += x * x
            if (gate.accept(probability, sqrt(energy / samples.size))) triggered = true
        }
        return triggered
    }

    override fun close() = vad.close()
}
