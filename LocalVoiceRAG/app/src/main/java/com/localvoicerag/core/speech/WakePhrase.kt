package com.localvoicerag.core.speech

object WakePhrase {
    // How the recognizer tends to hear the clipped end of a wake phrase.
    private val NOISE = setOf("o", "u", "oh", "ovo", "uva")

    /** Removes the wake phrase, or what is left of it, from the start of a transcript. */
    fun stripFrom(transcript: String, phrase: String): String {
        val wakeWords = phrase.lowercase().split(' ').filter { it.isNotEmpty() }
        val words = transcript.split(' ').dropWhile { word -> isLeftover(word, wakeWords) }
        return words.joinToString(" ").trim()
    }

    private fun isLeftover(word: String, wakeWords: List<String>): Boolean {
        if (word in NOISE || (word.length >= 2 && wakeWords.any { it.endsWith(word) })) return true
        val last = wakeWords.lastOrNull()?.takeIf { it.length >= 4 } ?: return false
        // A mangled form of the whole last word, such as "inovo" for "nova"...
        val stem = last.dropLast(1)
        if (word.contains(stem) && word.length <= stem.length + 3) return true
        // ...or of its final syllable, such as "uvo" or "ava".
        return word.length in 2..3 && word[word.length - 2] == last[last.length - 2] && word.last() in "aeiou"
    }
}
