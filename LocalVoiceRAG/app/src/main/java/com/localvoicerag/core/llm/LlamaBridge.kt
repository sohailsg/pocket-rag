package com.localvoicerag.core.llm

import androidx.annotation.Keep

/** Receives generated text from native code. Return false to stop. */
@Keep
fun interface TokenCallback {
    fun onToken(utf8: ByteArray): Boolean
}

/** Direct bindings to llama_jni.cpp. Use [LlamaEngine] rather than calling these. */
internal object LlamaBridge {
    init {
        System.loadLibrary("llama_jni")
    }

    external fun nativeLoadModel(modelPath: String): Long
    external fun nativeGenerateStream(handle: Long, prompt: String, maxTokens: Int, callback: TokenCallback): Int
    external fun nativeCancel(handle: Long)
    external fun nativeUnload(handle: Long)
    external fun nativeTrimMemory()
}
