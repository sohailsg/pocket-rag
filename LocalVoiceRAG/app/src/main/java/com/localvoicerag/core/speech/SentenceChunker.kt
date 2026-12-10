package com.localvoicerag.core.speech

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

/**
 * Cuts a token stream into pieces that can be spoken straight away: at . ? ! and at a comma once the piece has at
 * least six words. Punctuation only counts when whitespace follows, so "3.5" and "1,000" are not split.
 */
class SentenceChunker {
    private val buffer = StringBuilder()

    fun push(token: String): List<String> {
        buffer.append(token)
        val out = mutableListOf<String>()
        var i = 0
        while (i < buffer.length - 1) {
            val c = buffer[i]
            if (buffer[i + 1].isWhitespace() && (c in ".?!" || (c == ',' && wordCount(buffer.substring(0, i)) >= MIN_COMMA_WORDS))) {
                clean(buffer.substring(0, i + 1))?.let(out::add)
                buffer.delete(0, i + 1)
                i = 0
            } else {
                i++
            }
        }
        return out
    }

    /** Whatever is left when the model stops. */
    fun finish(): String? = clean(buffer.toString()).also { buffer.clear() }

    private fun wordCount(text: String) = text.split(Regex("\\s+")).count { it.isNotBlank() }

    companion object {
        private const val MIN_COMMA_WORDS = 6

        /** Removes Markdown that would be read out loud. Returns null if nothing speakable remains. */
        fun clean(text: String): String? {
            val spoken = text
                .replace(Regex("</?think>|</?context>"), " ")
                .replace(Regex("(?m)^\\s*([-*+]|\\d+\\.)\\s+"), "")
                .replace(Regex("\\[([^\\]]*)]\\([^)]*\\)"), "$1")
                .replace(Regex("[*_`#>|~\\[\\]]"), "")
                .replace(Regex("\\s+"), " ")
                .trim()
            return spoken.takeIf { s -> s.any { it.isLetterOrDigit() } }
        }
    }
}

fun Flow<String>.speakableChunks(): Flow<String> = flow {
    val chunker = SentenceChunker()
    collect { token -> chunker.push(token).forEach { emit(it) } }
    chunker.finish()?.let { emit(it) }
}
