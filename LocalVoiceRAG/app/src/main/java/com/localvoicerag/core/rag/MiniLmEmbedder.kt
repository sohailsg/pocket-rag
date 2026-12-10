package com.localvoicerag.core.rag

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.LongBuffer
import kotlin.math.sqrt

/** all-MiniLM-L6-v2 (int8) on ONNX Runtime: mean pooling, then L2 normalisation, giving a 384-value unit vector. */
class MiniLmEmbedder(model: File, vocab: File) : AutoCloseable {
    private val tokenizer = WordPieceTokenizer(vocab)
    private val environment = OrtEnvironment.getEnvironment()
    private val session: OrtSession = OrtSession.SessionOptions().use { options ->
        options.setIntraOpNumThreads(2)
        environment.createSession(model.path, options)
    }

    fun embed(text: String): FloatArray {
        val ids = tokenizer.encode(text)
        val shape = longArrayOf(1, ids.size.toLong())
        val values = mapOf(
            "input_ids" to ids,
            "attention_mask" to LongArray(ids.size) { 1 },
            "token_type_ids" to LongArray(ids.size),
        ).filterKeys { it in session.inputNames }
        val tensors = values.mapValues { OnnxTensor.createTensor(environment, LongBuffer.wrap(it.value), shape) }
        try {
            session.run(tensors).use { result ->
                // Output 0 is [1, tokens, 384]. There is no padding, so every token takes part in the mean.
                val hidden = (result.get(0) as OnnxTensor).floatBuffer
                val vector = FloatArray(DIMENSIONS)
                for (t in ids.indices) for (d in 0 until DIMENSIONS) vector[d] += hidden.get(t * DIMENSIONS + d)
                var norm = 0f
                for (x in vector) norm += x * x
                norm = sqrt(norm).coerceAtLeast(1e-12f)
                for (d in vector.indices) vector[d] /= norm
                return vector
            }
        } finally {
            tensors.values.forEach { it.close() }
        }
    }

    override fun close() = session.close()

    companion object {
        const val DIMENSIONS = 384
    }
}
