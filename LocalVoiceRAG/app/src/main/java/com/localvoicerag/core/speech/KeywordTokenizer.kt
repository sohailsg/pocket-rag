package com.localvoicerag.core.speech

/** Turns a wake phrase into the token line that Sherpa-ONNX keywords.txt expects, e.g. "HEY NOVA" -> "▁HE Y ▁NO V A". */
object KeywordTokenizer {
    private const val BOUNDARY = "▁"

    /** Greedy longest match against the model's tokens. Returns null if the phrase cannot be spelled with them. */
    fun tokenize(phrase: String, vocabulary: Set<String>): List<String>? {
        val words = phrase.uppercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return null
        val out = mutableListOf<String>()
        for (word in words) {
            val text = BOUNDARY + word
            var start = 0
            while (start < text.length) {
                var end = text.length
                while (end > start && text.substring(start, end) !in vocabulary) end--
                if (end == start) return null
                val piece = text.substring(start, end)
                out.add(piece)
                start = end
            }
        }
        return out
    }

    fun keywordsLine(phrase: String, vocabulary: Set<String>): String? =
        tokenize(phrase, vocabulary)?.let { "${it.joinToString(" ")} @${phrase.trim().uppercase().replace(Regex("\\s+"), "_")}" }
}
