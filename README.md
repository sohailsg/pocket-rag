# Pocket RAG: an offline voice assistant that reads your documents (Android)

Talk to your own documents, with no internet. You add a Markdown, PDF or Word file, tap the orb and ask questions out
loud. The phone listens, finds the answer in your file and replies in a spoken voice. Speech recognition, search, the
language model and the voice all run **on the phone**. Nothing is uploaded.

> A second, native Kotlin app with a wake word ("Hey Nova") lives in [LocalVoiceRAG/](LocalVoiceRAG/README.md). This page
> describes the React Native app in `RagApp/`.

> **Status: MVP / demo build.** It has been tested on an x86_64 emulator. It has **not** yet been tested on a real arm64
> phone with a real microphone. Emulator speeds are about 3-5x slower than a recent phone.

## How it works

```
 your voice ──► Whisper (speech to text) ──► agent ──► Qwen3.5 (llama.cpp) ──► Piper (text to speech) ──► speaker
                                               │
                                  your document, in one of two ways
                                  ├─ short document: pinned whole in the prompt
                                  └─ long document: hybrid search (BM25 + vectors) finds the right passages
```

| Stage | Technology |
|---|---|
| App | React Native 0.87 (new architecture), Kotlin native modules for audio |
| Speech to text | `whisper.rn` 0.7.4, Whisper base.en q5_1 |
| Language model | `llama.rn` 0.13 (llama.cpp), Qwen3.5 0.8B / 2B, Q4_K_M GGUF |
| Text to speech | sherpa-onnx 1.13.8, Piper (lessac-medium int8), streamed sentence by sentence |
| Storage and search | op-sqlite with FTS5 (BM25) and sqlite-vec (vectors), merged with Reciprocal Rank Fusion |
| Embeddings | all-MiniLM-L6-v2 (small phones) or EmbeddingGemma-300M, through llama.rn |

Choices that matter for a good conversation:

* **It reads the whole file when it can.** If the document fits, all of it goes into the system prompt, so vague
  questions such as "what is this document about?" work. The size budget follows the context size (about 3k characters
  at 2k context, 9k at 4k, 21k at 8k). The app raises the context to 4k or 8k on its own when your document needs it.
  Longer documents fall back to search.
* **Fast follow-ups.** The conversation is append-only, so llama.cpp reuses the already-processed prompt. A normal turn
  processes only 15-120 new tokens.
* **Answers start speaking early.** The first sentence (or the first clause, after a comma) is spoken while the model is
  still writing the rest.
* **Chit-chat skips the documents.** Greetings, thanks, "who are you" and "what did I just ask" are answered directly.
* **Short spoken answers.** One or two sentences, no lists, markdown or citation numbers. It says what it cannot do
  (browse the web, make calls) instead of inventing it.
* **Hands-free loop.** Listen, think, speak, listen again. Tap the orb to interrupt. Saying "goodbye" ends the session,
  and so do three quiet pauses in a row.

## The app

| Tab | What it does |
|---|---|
| **Talk** (default) | The voice agent. Pulsing orb, live captions, earlier turns, and reply time. The header shows which documents it has read. |
| **Library** | Import documents (PDF, DOCX, HTML, TXT, MD, CSV), choose a chunk size, and test searches. |
| **Chat** | Typed Q&A with cited sources, filters by file and date, and timing for every answer. |
| **Models** | Import `.gguf` / `.bin` files from the phone, or download the recommended set once. Pick the chat, search and voice models. |
| **Eval** | Research harness (hidden in release builds; see "Evaluation"). |

## Run it on a phone

You need an **arm64** Android phone (any recent one) and about 2 GB of free storage.

1. Install the APK (`apk/PocketVoice-<commit>-arm64.apk`, built as described below). Allow microphone access.
2. Open the **Models** tab and get the models, either way:
   * **Download once.** Tap the "Recommended for this phone" card. It picks a set for your RAM, verifies each file by
     SHA-256, and activates them.
   * **Import from the phone.** Copy the files to the phone and use the picker. You need one model of each kind:

     | Kind | Example file | Size |
     |---|---|---|
     | Chat | `Qwen3.5-2B-Q4_K_M.gguf` (or `Qwen3.5-0.8B-Q4_K_M.gguf` for phones with 4 GB RAM) | 1.3 GB / 0.5 GB |
     | Search | `minilm-l6-v2-f16.gguf` | 46 MB |
     | Voice | `ggml-base.en-q5_1.bin` (the file name must start with `ggml-`) | 60 MB |
3. Open the **Library** tab and import your document (best after the search model has loaded).
4. Open **Talk**, tap the orb and ask a question.

Or push everything over USB in one step:

```bash
RagApp/scripts/demo_phone_setup.sh path/to/your.md   # installs the APK, grants the mic, copies models and your file
```

Model files go in `/sdcard/Android/data/com.ragapp/files/models`. The app adopts files it finds there on start.

## Build from source

Requirements: Node 22.11+, JDK 17, Android SDK with NDK 27.3.13750724 and CMake 3.22.1.

```bash
cd RagApp
npm install
npx tsc --noEmit && npm run lint && npx jest     # 175 unit tests

# debug build on an emulator or phone
cd android && ./gradlew :app:installDebug -PreactNativeArchitectures=arm64-v8a
npx react-native start && adb reverse tcp:8081 tcp:8081

# release APKs, one per ABI (arm64 about 198 MB, x86_64 about 134 MB)
cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64
# -> android/app/build/outputs/apk/release/app-arm64-v8a-release.apk (phone)
#    android/app/build/outputs/apk/release/app-x86_64-release.apk     (emulator)
```

Release signing reads `RAGAPP_STORE_FILE`, `RAGAPP_STORE_PASSWORD`, `RAGAPP_KEY_ALIAS` and `RAGAPP_KEY_PASSWORD` from
`~/.gradle/gradle.properties`. Without them the build falls back to debug signing. Keep the keystore out of the repository.

> **Do not upgrade sherpa-onnx to 2.x.** It removed the built-in phonemizer that Piper needs.

## Repository layout

```
RagApp/               the React Native app
  src/voice/            listen, speak, sentence splitting, per-stage timing
  src/rag/              agent prompt and memory (agent.ts), search engine (engine.ts), fusion, query rewriting
  src/ingest/           extract, clean and chunk documents
  src/db/               SQLite schema and repository
  src/models/           model catalog (pinned and checksummed), downloader, restore on start
  src/screens/          Talk, Library, Chat, Models, Eval
  src/eval/             benchmark runners
  android/              Kotlin modules: microphone, Piper TTS, memory info
  scripts/              phone setup script
  __tests__/            Jest tests
docs/VOICE_RAG_PLAN.md   phased plan and measured results for the voice pipeline
evalset/                 documents, 92-question set, scoring scripts, and results (RESULTS.md, VOICE_TIMINGS.md)
testdocs/, voice_test/   small sample documents and voice experiments
apk/                     built APKs (not tracked by git)
```

`InferrLM-main/`, `LLM-Hub-main/` and `pocketpal-ai-main/` are third-party reference projects. They are not part of the app.

## Evaluation

The **Eval** tab is the research harness. In a release build, long-press **Library**, then tap **Eval**. Runs print
`EVAL_*`, `VOICE_TURN` and `AGENT_TURN` JSON lines to logcat:

```bash
adb logcat -s ReactNativeJS
python3 evalset/report_voice.py <log>      # per-stage latency table
```

* **Retrieval and answer quality:** 92 questions over 8 documents, comparing BM25, vector and hybrid search, chunk sizes,
  embedders, prompts and context sizes. Results: `evalset/RESULTS.md`.
* **Voice latency:** time to first sound, split into speech-to-text, search, prefill, first sentence and speech.
  Results: `evalset/VOICE_TIMINGS.md`.
* **Agent conversation:** an 8-turn scripted dialog (greeting, "can you read my file", summary, fact lookup, follow-up,
  thanks, memory). It needs a document pushed first: `adb push your.md <app files dir>/eval/agent/doc.md`. Press it
  after changing the agent prompt.

## Known limits

* Scanned PDFs need OCR, which is not included.
* English only (Whisper base.en and the Piper voice).
* Documents too long to pin are answered through search, which can miss the answer for vague questions.
* Small models make mistakes. Answers come only from the document and general chat, and the agent cannot browse the web.
* No barge-in by speaking: tap the orb to interrupt (talking over the speaker would pick up its own voice).
* Phone speed and memory are not measured yet. See `docs/VOICE_RAG_PLAN.md` for the targets.

## Licences

App code: add your licence here. Models keep their own: Qwen3.5 (Apache-2.0), MiniLM (Apache-2.0), Whisper (MIT),
EmbeddingGemma (Gemma Terms of Use, not Apache-2.0), Piper voice (check the voice's licence before you distribute).
Libraries: llama.rn (MIT), whisper.rn (MIT), sherpa-onnx (Apache-2.0), PdfBox-Android (Apache-2.0).
