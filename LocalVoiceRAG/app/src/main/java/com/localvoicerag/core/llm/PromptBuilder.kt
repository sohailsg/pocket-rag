package com.localvoicerag.core.llm

/** Builds the Qwen ChatML prompt for one spoken question, with thinking switched off. */
object PromptBuilder {
    const val SYSTEM = "You are Nova, a voice assistant. Reply in 1 to 3 short spoken sentences. No Markdown, lists or emojis. " +
        "Answer only from the facts inside <context>. If the answer is not there, say you don't know."

    // Prompt processing is most of the delay before the first word, so the context is kept small.
    private const val BEST_CHARS = 600
    private const val OTHER_CHARS = 200

    /** @param passages retrieved texts, best first */
    fun build(question: String, passages: List<String>): String {
        val context = passages.take(3).mapIndexed { i, p -> excerpt(p, question, if (i == 0) BEST_CHARS else OTHER_CHARS) }
            .filter { it.isNotBlank() }
            .joinToString("\n")
        return "<|im_start|>system\n${SYSTEM}<|im_end|>\n" +
            "<|im_start|>user\n<context>\n${sanitize(context)}\n</context>\n\n${sanitize(question)}<|im_end|>\n" +
            "<|im_start|>assistant\n<think>\n</think>\n"
    }

    /** Document or speech text must not be able to forge chat turns. */
    private fun sanitize(text: String) = text.replace("<|", "< |")

    /** The run of whole sentences, at most [limit] characters, that shares the most words with the question. */
    fun excerpt(passage: String, question: String, limit: Int): String {
        if (passage.length <= limit) return passage.trim()
        val sentences = passage.split(Regex("(?<=[.?!])\\s+")).filter { it.isNotBlank() }
        val wanted = words(question)
        val hits = sentences.map { s -> words(s).count { it in wanted } }
        var bestStart = 0
        var bestScore = -1
        for (start in sentences.indices) {
            var length = 0
            var score = 0
            var end = start
            while (end < sentences.size && length + sentences[end].length <= limit) {
                length += sentences[end].length + 1
                // Matches near the start of the window count more, so the answer that follows them is included.
                score += hits[end] * if (end - start < 2) 3 else 2
                end++
            }
            if (end > start && score > bestScore) {
                bestScore = score
                bestStart = start
            }
        }
        val out = StringBuilder()
        for (s in sentences.drop(bestStart)) {
            if (out.length + s.length > limit) break
            out.append(s).append(' ')
        }
        return out.toString().trim().ifEmpty { passage.take(limit) }
    }

    private val STOPWORDS = setOf("the", "a", "an", "is", "are", "of", "to", "do", "does", "how", "what", "i", "my", "in", "on", "and", "it", "can", "get", "for", "many", "much")

    private fun words(text: String) =
        text.lowercase().split(Regex("[^a-z0-9]+")).filter { it.length > 1 && it !in STOPWORDS }.map { it.removeSuffix("s") }.toSet()
}
