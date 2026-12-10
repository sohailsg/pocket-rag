package com.localvoicerag

import android.app.Application
import android.content.Context
import android.os.Debug
import com.localvoicerag.core.llm.LlamaEngine
import com.localvoicerag.core.models.ModelManager
import com.localvoicerag.core.models.ModelManifest
import com.localvoicerag.core.rag.RagEngine
import com.localvoicerag.core.speech.WakeWordEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.io.File

/** Holds the engines that the screen and the service share. */
class LocalVoiceRagApp : Application() {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val models by lazy { ModelManager(this) }
    val rag by lazy { RagEngine(models) }
    val llm by lazy { LlamaEngine({ models.getModelPath(ModelManifest.LLM) }) }

    private val preferences by lazy { getSharedPreferences("settings", Context.MODE_PRIVATE) }

    var wakePhrase: String
        get() = preferences.getString("wake_phrase", null) ?: WakeWordEngine.DEFAULT_PHRASE
        set(value) = preferences.edit().putString("wake_phrase", value.trim().uppercase()).apply()
}

/**
 * @property rssMb memory resident now, including the memory-mapped model and pages shared with other apps
 * @property anonMb the part of it that is this app's own allocations
 */
data class MemoryStats(val rssMb: Long, val peakMb: Long, val nativeHeapMb: Long, val anonMb: Long)

fun memoryStats(): MemoryStats {
    val status = File("/proc/self/status").readLines()
    fun kb(key: String) = status.firstOrNull { it.startsWith(key) }?.filter { it.isDigit() }?.toLongOrNull() ?: 0L
    return MemoryStats(kb("VmRSS:") / 1024, kb("VmHWM:") / 1024, Debug.getNativeHeapAllocatedSize() / 1_048_576, kb("RssAnon:") / 1024)
}
