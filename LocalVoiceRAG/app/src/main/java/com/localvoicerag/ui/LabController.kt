package com.localvoicerag.ui

import android.util.Log
import com.localvoicerag.LocalVoiceRagApp
import com.localvoicerag.core.llm.PromptBuilder
import com.localvoicerag.core.models.ModelManifest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class LabState(val output: String = "", val running: Boolean = false)

/** Actions behind the screen's model and test buttons. Lives as long as the app, so a download survives rotation. */
class LabController private constructor(val app: LocalVoiceRagApp) {
    val state = MutableStateFlow(LabState())
    private var downloadJob: Job? = null
    private var testJob: Job? = null

    fun checkModels() {
        app.appScope.launch { app.models.check() }
    }

    fun download() {
        if (downloadJob?.isActive == true) return
        downloadJob = app.appScope.launch { app.models.downloadMissing() }
    }

    fun cancelDownload() {
        downloadJob?.cancel()
    }

    /** Retrieves the top 3 chunks and reports how long it took. */
    fun testRag(question: String) = run {
        app.models.check()
        app.rag.retrieve(question) // first call loads the model; it is not part of the timing
        val start = System.nanoTime()
        val chunks = app.rag.retrieve(question)
        val ms = (System.nanoTime() - start) / 1_000_000.0
        val report = buildString {
            appendLine("Query: $question  (%.1f ms)".format(ms))
            chunks.forEachIndexed { i, c -> appendLine("${i + 1}. %.3f ${c.source}: ${c.content.take(90)}".format(c.score)) }
        }
        report.lines().filter { it.isNotBlank() }.forEach { Log.i(TAG, "RAG $it") }
        state.update { it.copy(output = report) }
    }

    /** Retrieval plus a streamed answer, without any audio. */
    fun testLlm(question: String) = run {
        app.models.check()
        val passages = if (app.models.isReady(ModelManifest.KNOWLEDGE)) app.rag.retrieve(question).map { it.content } else emptyList()
        state.update { it.copy(output = "Loading model...") }
        app.llm.load()
        state.update { it.copy(output = "") }
        val start = System.currentTimeMillis()
        var first = 0L
        app.llm.generate(PromptBuilder.build(question, passages)).collect { token ->
            if (first == 0L) {
                first = System.currentTimeMillis() - start
                Log.i(TAG, "LLM first token after $first ms")
            }
            state.update { it.copy(output = it.output + token) }
        }
        val total = System.currentTimeMillis() - start
        Log.i(TAG, "LLM done in $total ms: ${state.value.output.trim()}")
        state.update { it.copy(output = it.output.trim() + "\n\nfirst token $first ms, total $total ms") }
    }

    fun cancelLlm() {
        Log.i(TAG, "LLM cancel requested")
        app.llm.cancel()
    }

    private fun run(block: suspend () -> Unit) {
        if (testJob?.isActive == true) return
        testJob = app.appScope.launch {
            state.update { LabState(running = true) }
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "test failed", e)
                state.update { it.copy(output = "Failed: ${e.message}") }
            } finally {
                state.update { it.copy(running = false) }
            }
        }
    }

    companion object {
        private const val TAG = "Lab"
        private var instance: LabController? = null
        fun get(app: LocalVoiceRagApp) = instance ?: LabController(app).also { instance = it }
    }
}
