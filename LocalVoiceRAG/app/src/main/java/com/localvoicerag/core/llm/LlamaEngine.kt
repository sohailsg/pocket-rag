package com.localvoicerag.core.llm

import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The Qwen model. It is loaded the first time it is needed and unloaded after [idleTimeoutMs] without use, so the
 * always-on wake word service stays small enough to survive on a 4 GB phone.
 */
class LlamaEngine(private val modelFile: () -> File, private val idleTimeoutMs: Long = 3 * 60_000L) {
    private val thread = Executors.newSingleThreadExecutor { Thread(it, "llama") }.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val lock = Mutex() // held while loading, generating or unloading
    private val handleGuard = Any() // stops nativeCancel racing nativeUnload
    private var handle = 0L
    private var idleJob: Job? = null
    @Volatile private var current: AtomicBoolean? = null

    private val _loaded = MutableStateFlow(false)
    val loaded: StateFlow<Boolean> = _loaded.asStateFlow()

    /** Loads the model if needed. Called on the wake word so it is warm by the time the question ends. */
    suspend fun load() = withContext(thread) {
        lock.withLock {
            loadLocked()
            scheduleUnload()
        }
    }

    private fun loadLocked() {
        idleJob?.cancel()
        if (handle != 0L) return
        val file = modelFile()
        check(file.isFile) { "Language model is missing" }
        val start = System.currentTimeMillis()
        val h = LlamaBridge.nativeLoadModel(file.path)
        check(h != 0L) { "Could not load the language model" }
        synchronized(handleGuard) { handle = h }
        _loaded.value = true
        Log.i(TAG, "loaded in ${System.currentTimeMillis() - start} ms")
    }

    /** Streams the reply piece by piece. Cancelling the collector stops the native decode loop. */
    fun generate(prompt: String, maxTokens: Int = 120): Flow<String> = callbackFlow {
        val cancelled = AtomicBoolean(false)
        val finished = AtomicBoolean(false)
        current = cancelled
        launch(thread) {
            try {
                lock.withLock {
                    loadLocked()
                    if (!cancelled.get()) {
                        val start = System.currentTimeMillis()
                        val n = LlamaBridge.nativeGenerateStream(handle, prompt, maxTokens) { bytes ->
                            trySend(String(bytes, Charsets.UTF_8))
                            !cancelled.get()
                        }
                        Log.i(TAG, "generated $n tokens in ${System.currentTimeMillis() - start} ms cancelled=${cancelled.get()}")
                    }
                    scheduleUnload()
                }
                finished.set(true)
                close()
            } catch (e: IllegalStateException) {
                finished.set(true)
                close(e)
            }
        }
        awaitClose {
            if (!finished.get()) {
                cancelled.set(true)
                nativeCancel()
            }
        }
    }.buffer(Channel.UNLIMITED)

    /** Stops the current generation at once, from any thread. */
    fun cancel() {
        current?.set(true)
        nativeCancel()
    }

    private fun nativeCancel() = synchronized(handleGuard) {
        if (handle != 0L) LlamaBridge.nativeCancel(handle)
    }

    private fun scheduleUnload() {
        idleJob?.cancel()
        idleJob = scope.launch {
            delay(idleTimeoutMs)
            Log.i(TAG, "idle for ${idleTimeoutMs / 1000} s, unloading")
            unload()
        }
    }

    suspend fun unload() = withContext(thread) {
        lock.withLock {
            synchronized(handleGuard) {
                if (handle != 0L) {
                    LlamaBridge.nativeUnload(handle)
                    handle = 0L
                }
            }
            _loaded.value = false
        }
    }

    /** Hands memory freed by any native library back to the system instead of keeping it for reuse. */
    fun trimNativeMemory() = LlamaBridge.nativeTrimMemory()

    private companion object {
        const val TAG = "LlamaEngine"
    }
}
