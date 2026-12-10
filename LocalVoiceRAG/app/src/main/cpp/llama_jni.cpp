// JNI bridge between core/llm/LlamaEngine.kt and llama.cpp.
#include <android/log.h>
#include <jni.h>
#include <malloc.h>

#include <algorithm>
#include <atomic>
#include <string>
#include <vector>

#include "llama.h"

#define LOG_TAG "llama_jni"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

constexpr int N_CTX = 1024;
constexpr int N_BATCH = 256;
constexpr int N_THREADS = 4;

struct Engine {
    llama_model *model = nullptr;
    llama_context *ctx = nullptr;
    const llama_vocab *vocab = nullptr;
    // Set by nativeCancel from any thread; read between tokens and by ggml's abort callback during a decode.
    std::atomic<bool> cancel{false};
};

bool abort_requested(void *data) { return static_cast<Engine *>(data)->cancel.load(std::memory_order_relaxed); }

// Length of the longest prefix of s that ends on a UTF-8 character boundary.
size_t complete_utf8_prefix(const std::string &s) {
    size_t n = s.size();
    for (size_t back = 1; back <= 3 && back <= n; ++back) {
        auto c = static_cast<unsigned char>(s[n - back]);
        if ((c & 0xC0) == 0x80) continue;  // continuation byte
        size_t need = c >= 0xF0 ? 4 : c >= 0xE0 ? 3 : c >= 0xC0 ? 2 : 1;
        return need > back ? n - back : n;
    }
    return n;
}

void throw_java(JNIEnv *env, const char *message) {
    env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), message);
}

}  // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_com_localvoicerag_core_llm_LlamaBridge_nativeLoadModel(JNIEnv *env, jobject, jstring jpath) {
    static bool backend_ready = false;
    if (!backend_ready) {
        llama_backend_init();
        backend_ready = true;
    }
    const char *path = env->GetStringUTFChars(jpath, nullptr);

    llama_model_params mp = llama_model_default_params();
    mp.load_mode = LLAMA_LOAD_MODE_MMAP;  // weights stay file-backed, so the kernel can drop them under pressure
    mp.n_gpu_layers = 0;
    // Weight repacking would copy the model into anonymous memory and defeat mmap on a 4 GB phone.
    mp.use_extra_bufts = false;

    auto *engine = new Engine();
    engine->model = llama_model_load_from_file(path, mp);
    env->ReleaseStringUTFChars(jpath, path);
    if (engine->model == nullptr) {
        delete engine;
        LOGE("failed to load model");
        return 0;
    }

    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = N_CTX;
    cp.n_batch = N_BATCH;
    cp.n_ubatch = N_BATCH;
    cp.n_threads = N_THREADS;
    cp.n_threads_batch = N_THREADS;
    cp.type_k = GGML_TYPE_Q8_0;
    cp.type_v = GGML_TYPE_Q8_0;
    cp.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_ENABLED;  // required for a quantized V cache
    cp.abort_callback = abort_requested;
    cp.abort_callback_data = engine;

    engine->ctx = llama_init_from_model(engine->model, cp);
    if (engine->ctx == nullptr) {
        llama_model_free(engine->model);
        delete engine;
        LOGE("failed to create context");
        return 0;
    }
    engine->vocab = llama_model_get_vocab(engine->model);
    LOGI("model loaded: n_ctx=%d n_batch=%d threads=%d kv=q8_0", N_CTX, N_BATCH, N_THREADS);
    return reinterpret_cast<jlong>(engine);
}

// Blocks until generation ends. Calls callback.onToken(utf8Bytes) per piece; returns the number of tokens generated.
extern "C" JNIEXPORT jint JNICALL
Java_com_localvoicerag_core_llm_LlamaBridge_nativeGenerateStream(
        JNIEnv *env, jobject, jlong handle, jstring jprompt, jint max_tokens, jobject callback) {
    auto *engine = reinterpret_cast<Engine *>(handle);
    if (engine == nullptr) {
        throw_java(env, "model is not loaded");
        return 0;
    }
    engine->cancel.store(false);

    jmethodID on_token = env->GetMethodID(env->GetObjectClass(callback), "onToken", "([B)Z");
    if (on_token == nullptr) return 0;

    const char *chars = env->GetStringUTFChars(jprompt, nullptr);
    std::string prompt(chars);
    env->ReleaseStringUTFChars(jprompt, chars);

    int n_prompt = -llama_tokenize(engine->vocab, prompt.data(), prompt.size(), nullptr, 0, true, true);
    if (n_prompt <= 0) {
        throw_java(env, "could not tokenize the prompt");
        return 0;
    }
    std::vector<llama_token> tokens(n_prompt);
    llama_tokenize(engine->vocab, prompt.data(), prompt.size(), tokens.data(), n_prompt, true, true);
    if (n_prompt >= N_CTX - 8) {
        throw_java(env, "prompt is longer than the model's context");
        return 0;
    }
    const int budget = std::min<int>(max_tokens, N_CTX - n_prompt - 4);

    llama_memory_clear(llama_get_memory(engine->ctx), true);

    llama_sampler *sampler = llama_sampler_chain_init(llama_sampler_chain_default_params());
    llama_sampler_chain_add(sampler, llama_sampler_init_penalties(llama_vocab_n_tokens(engine->vocab), 64, 1.1f, 0.0f, 0.0f));
    llama_sampler_chain_add(sampler, llama_sampler_init_top_k(40));
    llama_sampler_chain_add(sampler, llama_sampler_init_top_p(0.9f, 1));
    llama_sampler_chain_add(sampler, llama_sampler_init_temp(0.3f));
    llama_sampler_chain_add(sampler, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));

    int generated = 0;
    bool ok = true;
    for (int i = 0; ok && i < n_prompt; i += N_BATCH) {
        if (engine->cancel.load()) { ok = false; break; }
        int n = std::min(N_BATCH, n_prompt - i);
        int rc = llama_decode(engine->ctx, llama_batch_get_one(tokens.data() + i, n));
        if (rc != 0) {
            if (!engine->cancel.load()) LOGE("prompt decode failed: %d", rc);
            ok = false;
        }
    }

    std::string pending;
    while (ok && generated < budget && !engine->cancel.load()) {
        llama_token token = llama_sampler_sample(sampler, engine->ctx, -1);
        if (llama_vocab_is_eog(engine->vocab, token)) break;
        ++generated;

        char piece[256];
        int len = llama_token_to_piece(engine->vocab, token, piece, sizeof(piece), 0, false);
        if (len > 0) pending.append(piece, len);

        size_t ready = complete_utf8_prefix(pending);
        if (ready > 0) {
            jbyteArray bytes = env->NewByteArray(static_cast<jsize>(ready));
            env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(ready), reinterpret_cast<const jbyte *>(pending.data()));
            bool keep_going = env->CallBooleanMethod(callback, on_token, bytes);
            env->DeleteLocalRef(bytes);
            pending.erase(0, ready);
            if (env->ExceptionCheck() || !keep_going) break;
        }
        if (llama_decode(engine->ctx, llama_batch_get_one(&token, 1)) != 0) break;
    }
    llama_sampler_free(sampler);
    return generated;
}

extern "C" JNIEXPORT void JNICALL
Java_com_localvoicerag_core_llm_LlamaBridge_nativeCancel(JNIEnv *, jobject, jlong handle) {
    if (handle != 0) reinterpret_cast<Engine *>(handle)->cancel.store(true);
}

// The caller must make sure no generation is running (LlamaEngine does this with a mutex).
extern "C" JNIEXPORT void JNICALL
Java_com_localvoicerag_core_llm_LlamaBridge_nativeUnload(JNIEnv *, jobject, jlong handle) {
    auto *engine = reinterpret_cast<Engine *>(handle);
    if (engine == nullptr) return;
    llama_free(engine->ctx);
    llama_model_free(engine->model);
    delete engine;
    LOGI("model unloaded");
}

// Returns freed heap pages to the kernel. M_PURGE_ALL (API 34+) is more thorough; older systems have M_PURGE.
extern "C" JNIEXPORT void JNICALL
Java_com_localvoicerag_core_llm_LlamaBridge_nativeTrimMemory(JNIEnv *, jobject) {
    constexpr int purge_all = -104;
    if (mallopt(purge_all, 0) == 0) mallopt(M_PURGE, 0);
}
