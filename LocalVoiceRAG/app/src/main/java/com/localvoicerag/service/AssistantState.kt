package com.localvoicerag.service

import kotlinx.coroutines.flow.MutableStateFlow

enum class AssistantPhase(val badge: String) {
    OFF("Off"),
    STARTING("Starting"),
    IDLE_WAKE_WORD("Idle"),
    LISTENING_STT("Listening"),
    THINKING_RAG("Retrieving"),
    SPEAKING_TTS("Speaking"),
}

/** Milliseconds. TTFT runs from sending the prompt to the first token; TTFA from the end of speech to first audio. */
data class Timings(val sttMs: Long? = null, val ragMs: Long? = null, val ttftMs: Long? = null, val ttfaMs: Long? = null)

data class AssistantUiState(
    val phase: AssistantPhase = AssistantPhase.OFF,
    val transcript: String = "",
    val reply: String = "",
    val timings: Timings = Timings(),
    val micLevel: Float = 0f,
    val error: String? = null,
)

/** What the service is doing, observed by the UI. */
object AssistantStore {
    val state = MutableStateFlow(AssistantUiState())
}
