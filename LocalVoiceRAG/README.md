# LocalVoiceRAG

A native Android (Kotlin, Compose, C++) voice assistant that runs fully offline. Say "Hey Nova", ask a question, and it
answers out loud from your own documents.

```
mic ─► wake word ─► streaming STT ─► MiniLM + sqlite-vec ─► Qwen 3.5 0.8B ─► sentence chunker ─► Piper voice
       (Sherpa KWS)  (Silero VAD +      (knowledge.db)        (llama.cpp)
                      Zipformer)
```

States: `IDLE_WAKE_WORD → LISTENING_STT → THINKING_RAG → SPEAKING_TTS → 5 s follow-up → IDLE_WAKE_WORD`.
Talking over the reply (barge-in) cancels generation and playback and listens again. It needs 250 ms of confident,
loud speech, so leftover speaker echo does not trigger it. During a turn the phone is in communication mode, so the
hardware echo canceler is active and the reply's loudness follows the **call volume**.

After 3 idle minutes everything except the wake word spotter is unloaded; the next wake word reloads it (about half a
second, with no speech lost).

## Build

Needs JDK 17+, Android SDK 36, NDK 27.3.13750724 and CMake 3.22.1. The first build downloads llama.cpp (pinned).

```bash
./gradlew assembleDebug           # app/build/outputs/apk/debug/
./gradlew assembleRelease         # shrunk APKs, one per ABI, under 30 MB each (signed with the debug key)
./gradlew testDebugUnitTest
```

## Set up

1. Install the APK and allow the microphone.
2. Build your knowledge database on the PC:
   ```bash
   cd tools
   python -m venv .venv && .venv/bin/pip install -r requirements.txt
   .venv/bin/python ingest.py --input ./sample_docs --output ./knowledge.db --test-query "how long is the warranty?"
   ```
3. Copy it to the phone. Reading `/sdcard/Download` needs all-files access, which only the debug build asks for:
   ```bash
   adb push knowledge.db /sdcard/Download/knowledge.db
   adb shell appops set com.localvoicerag MANAGE_EXTERNAL_STORAGE allow
   ```
   For a release build, push to `/sdcard/Android/data/com.localvoicerag/files/models/knowledge.db` instead.
4. In the app, tap **Download** (about 640 MB, once; every file is checksum-verified).
5. Tap **Turn mic on** and say "Hey Nova, how long is the warranty?"

Any model file can be pushed instead of downloaded: put it under
`/sdcard/Android/data/com.localvoicerag/files/models/` with the same relative path as in
[ModelManifest.kt](app/src/main/java/com/localvoicerag/core/models/ModelManifest.kt), then tap **Check**.

## Layout

| Package | Contents |
|---|---|
| `core/audio` | mic capture (16 kHz, 20 ms frames), audio focus (ducking), AudioTrack player |
| `core/speech` | wake word, Silero VAD, streaming STT, barge-in, sentence chunker, Piper TTS |
| `core/rag` | WordPiece tokenizer, MiniLM on ONNX Runtime, retrieval (sqlite-vec, Kotlin scan as fallback) |
| `core/llm` | llama.cpp wrapper and prompt; native code in `app/src/main/cpp/llama_jni.cpp` |
| `core/models` | model manifest, downloader, adb-push import |
| `service` | the foreground service and its state machine |
| `ui` | one Compose screen: state, transcript, reply, timings, memory, models, tests |

## Debug commands (debug build only)

```bash
am() { adb shell am start -n com.localvoicerag/.MainActivity "$@"; }
am --es cmd download
am --es cmd rag --es arg "'how long is the warranty'"     # top 3 chunks and latency in logcat
am --es cmd llm --es arg "'how long is the warranty'"     # streamed answer
am --es cmd cancel
am --es cmd start                                         # microphone service
am --es cmd inject --es arg /data/data/com.localvoicerag/files/q.wav   # 16 kHz mono WAV as mic input
```

Logs: `adb logcat -s VoiceAssistant:* Lab:* LlamaEngine:* AudioFocus:*`

## Notes

* Do not move to sherpa-onnx 2.x (it dropped the Piper phonemizer). The project uses the
  `static-link-onnxruntime` AAR so it can coexist with `onnxruntime-android`.
* Chunks are 300 words but MiniLM takes 128 tokens, so `ingest.py` embeds each chunk in 128-token windows and averages.
* The context window is 1024 tokens, so the prompt carries only the most relevant sentences of the top 3 chunks.
