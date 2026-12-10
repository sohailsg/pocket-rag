package com.localvoicerag.core.rag

import java.io.File
import java.text.Normalizer

/** BERT uncased tokenizer (basic splitting + WordPiece), matching what tools/ingest.py uses. */
class WordPieceTokenizer(vocabulary: List<String>) {
    private val ids: Map<String, Int> = HashMap<String, Int>(vocabulary.size * 2).also { map ->
        vocabulary.forEachIndexed { i, token -> map[token] = i }
    }
    private val unk = ids.getValue("[UNK]")
    private val cls = ids.getValue("[CLS]")
    private val sep = ids.getValue("[SEP]")

    constructor(vocabFile: File) : this(vocabFile.readLines())

    /** Token ids with [CLS] and [SEP], never longer than [maxLength]. */
    fun encode(text: String, maxLength: Int = MAX_LENGTH): LongArray {
        val out = ArrayList<Long>(maxLength)
        out.add(cls.toLong())
        loop@ for (word in basicTokens(text)) {
            for (id in wordPieces(word)) {
                if (out.size == maxLength - 1) break@loop
                out.add(id.toLong())
            }
        }
        out.add(sep.toLong())
        return out.toLongArray()
    }

    private fun basicTokens(text: String): List<String> {
        val normalized = Normalizer.normalize(text.lowercase(), Normalizer.Form.NFD)
        val tokens = mutableListOf<String>()
        val current = StringBuilder()
        fun flush() {
            if (current.isNotEmpty()) {
                tokens.add(current.toString())
                current.clear()
            }
        }
        var i = 0
        while (i < normalized.length) {
            val cp = normalized.codePointAt(i)
            i += Character.charCount(cp)
            val type = Character.getType(cp).toByte()
            when {
                type == Character.NON_SPACING_MARK -> Unit // accent removed
                Character.isWhitespace(cp) || type == Character.SPACE_SEPARATOR -> flush()
                cp == 0 || cp == 0xFFFD || type == Character.CONTROL || type == Character.FORMAT -> Unit
                isPunctuation(cp) || isCjk(cp) -> {
                    flush()
                    tokens.add(String(Character.toChars(cp)))
                }
                else -> current.appendCodePoint(cp)
            }
        }
        flush()
        return tokens
    }

    private fun wordPieces(word: String): List<Int> {
        if (word.length > 100) return listOf(unk)
        val pieces = mutableListOf<Int>()
        var start = 0
        while (start < word.length) {
            var end = word.length
            var found: Int? = null
            while (end > start) {
                val piece = (if (start > 0) "##" else "") + word.substring(start, end)
                found = ids[piece]
                if (found != null) break
                end--
            }
            if (found == null) return listOf(unk)
            pieces.add(found)
            start = end
        }
        return pieces
    }

    private fun isPunctuation(cp: Int): Boolean {
        if (cp in 33..47 || cp in 58..64 || cp in 91..96 || cp in 123..126) return true
        return when (Character.getType(cp).toByte()) {
            Character.CONNECTOR_PUNCTUATION, Character.DASH_PUNCTUATION, Character.START_PUNCTUATION,
            Character.END_PUNCTUATION, Character.INITIAL_QUOTE_PUNCTUATION, Character.FINAL_QUOTE_PUNCTUATION,
            Character.OTHER_PUNCTUATION,
            -> true
            else -> false
        }
    }

    private fun isCjk(cp: Int) = cp in 0x4E00..0x9FFF || cp in 0x3400..0x4DBF || cp in 0x20000..0x2A6DF ||
        cp in 0x2A700..0x2CEAF || cp in 0xF900..0xFAFF || cp in 0x2F800..0x2FA1F

    companion object {
        const val MAX_LENGTH = 128
    }
}
