package com.localvoicerag.core.models

/** One file to download. [path] is relative to filesDir/models. */
data class RemoteFile(val path: String, val url: String, val bytes: Long, val sha256: String)

/** A .tar.bz2 download. [pick] maps a name inside the archive (without its top folder) to the name to save it as;
 *  null keeps every file under its own name. */
data class RemoteArchive(val url: String, val bytes: Long, val sha256: String, val pick: Map<String, String>?)

/**
 * One offline asset the app needs.
 * @param path file or folder under filesDir/models that [ModelManager.getModelPath] returns
 * @param required files (relative to filesDir/models) that must all exist for the asset to count as ready
 */
data class ModelAsset(
    val id: String,
    val title: String,
    val path: String,
    val required: List<String>,
    val files: List<RemoteFile> = emptyList(),
    val archive: RemoteArchive? = null,
) {
    val downloadable: Boolean get() = files.isNotEmpty() || archive != null
    val downloadBytes: Long get() = files.sumOf { it.bytes } + (archive?.bytes ?: 0)
}

data class ModelManifest(val assets: List<ModelAsset>) {
    fun asset(id: String): ModelAsset = assets.firstOrNull { it.id == id } ?: error("Unknown model id: $id")

    companion object {
        const val LLM = "llm"
        const val VAD = "vad"
        const val KWS = "kws"
        const val STT = "stt"
        const val TTS = "tts"
        const val EMBEDDER = "embedder"
        const val KNOWLEDGE = "knowledge"

        private const val SHERPA = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
        private const val LLM_REPO =
            "https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF/resolve/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0"
        private const val STT_REPO =
            "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17/resolve/d42f2d9f7ca24806fb667456a18a9f1b60f70d16"
        private const val MINILM_REPO =
            "https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41"

        private val transducer = listOf("encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt")

        val DEFAULT = ModelManifest(
            listOf(
                ModelAsset(
                    id = LLM, title = "Qwen 3.5 0.8B (language model)",
                    path = "qwen3.5-0.8b-q4_k_m.gguf", required = listOf("qwen3.5-0.8b-q4_k_m.gguf"),
                    files = listOf(
                        RemoteFile(
                            "qwen3.5-0.8b-q4_k_m.gguf", "$LLM_REPO/Qwen3.5-0.8B-Q4_K_M.gguf", 532_517_120,
                            "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517",
                        ),
                    ),
                ),
                ModelAsset(
                    id = VAD, title = "Silero VAD",
                    path = "silero_vad.onnx", required = listOf("silero_vad.onnx"),
                    files = listOf(
                        RemoteFile(
                            "silero_vad.onnx", "$SHERPA/asr-models/silero_vad.onnx", 643_854,
                            "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
                        ),
                    ),
                ),
                ModelAsset(
                    id = KWS, title = "Wake word spotter",
                    path = "kws", required = transducer.map { "kws/$it" },
                    archive = RemoteArchive(
                        "$SHERPA/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2", 17_626_723,
                        "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a",
                        pick = mapOf(
                            "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx" to "encoder.onnx",
                            "decoder-epoch-12-avg-2-chunk-16-left-64.onnx" to "decoder.onnx",
                            "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx" to "joiner.onnx",
                            "tokens.txt" to "tokens.txt",
                        ),
                    ),
                ),
                ModelAsset(
                    id = STT, title = "Streaming speech-to-text (Zipformer 20M)",
                    path = "stt", required = transducer.map { "stt/$it" },
                    files = listOf(
                        RemoteFile(
                            "stt/encoder.onnx", "$STT_REPO/encoder-epoch-99-avg-1.int8.onnx", 42_845_182,
                            "3810755ce7c3ab26b42a8bcf39d191308fa27fb0f53358823ba46141d03b7eb3",
                        ),
                        RemoteFile(
                            "stt/decoder.onnx", "$STT_REPO/decoder-epoch-99-avg-1.int8.onnx", 539_499,
                            "21e2a2acd961b3ac72f55be2f10f1a285e1b0b0ba010d7c0b6eab141411b163c",
                        ),
                        RemoteFile(
                            "stt/joiner.onnx", "$STT_REPO/joiner-epoch-99-avg-1.int8.onnx", 259_572,
                            "e085d73b593cf9b0707f370dbd656d58327d3fe36d80d849202ef81df02cb01e",
                        ),
                        RemoteFile(
                            "stt/tokens.txt", "$STT_REPO/tokens.txt", 5_048,
                            "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb",
                        ),
                    ),
                ),
                ModelAsset(
                    id = TTS, title = "Piper voice (en_US lessac)",
                    path = "tts",
                    required = listOf("tts/en_US-lessac-medium.onnx", "tts/tokens.txt", "tts/espeak-ng-data/phontab"),
                    archive = RemoteArchive(
                        "$SHERPA/tts-models/vits-piper-en_US-lessac-medium-int8.tar.bz2", 20_969_179,
                        "f1c6d0295cf16087b05f80fdca5b44daca5cd78e2c425d419a42ba34929805f9",
                        pick = null,
                    ),
                ),
                ModelAsset(
                    id = EMBEDDER, title = "MiniLM embeddings (int8)",
                    path = "embedder",
                    required = listOf("embedder/all-MiniLM-L6-v2-int8.onnx", "embedder/vocab.txt"),
                    files = listOf(
                        RemoteFile(
                            "embedder/all-MiniLM-L6-v2-int8.onnx", "$MINILM_REPO/onnx/model_qint8_arm64.onnx", 23_026_053,
                            "4278337fd0ff3c68bfb6291042cad8ab363e1d9fbc43dcb499fe91c871902474",
                        ),
                        RemoteFile(
                            "embedder/vocab.txt", "$MINILM_REPO/vocab.txt", 231_508,
                            "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3",
                        ),
                    ),
                ),
                // Built on your PC with tools/ingest.py, so there is nothing to download.
                ModelAsset(id = KNOWLEDGE, title = "Knowledge database", path = "knowledge.db", required = listOf("knowledge.db")),
            ),
        )
    }
}
