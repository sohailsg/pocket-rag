# Implementation plan: local voice-to-voice RAG on a 4 GB device

Source: *Building a Local Voice-to-Voice RAG Agent on Mobile & Emulator* (8-page guide).
Target: RagApp (React Native 0.87, llama.rn, op-sqlite + sqlite-vec, sherpa-onnx 1.13.8).
Date: 2026-12-08.

## 1. Where RagApp stands against the guide

| Guide stage | Guide says | RagApp today | Gap |
|---|---|---|---|
| Mic + VAD | AudioRecord 16 kHz mono, 20 ms frames, Silero VAD | `AudioRecModule.kt`: 16 kHz mono, 20 ms frames, **energy** endpointing (650 ms silence), AEC + NS attached | Replace energy gate with Silero VAD |
| STT | sherpa-onnx **streaming** Zipformer INT8 | whisper.rn base.en q5_1, **whole clip after silence** (WER 2.6 %, ~3.4 s/clip on emulator) | Add streaming recognizer; keep Whisper as "accurate" mode |
| Embeddings | MiniLM INT8 via ONNX Runtime | MiniLM f16 / EmbeddingGemma Q8 GGUF via llama.rn | None in function; 4 GB profile must use MiniLM (Gemma is 330 MB) |
| Vector store | SQLite + sqlite-vec | op-sqlite + sqlite-vec scan, FTS5 BM25, hybrid RRF, int8 vectors tested | None |
| Pre-index on PC | Python builds `knowledge.db` | Ingestion only on device (md only) | Optional knowledge-pack builder (Phase 6) |
| LLM | Qwen3.5-0.8B Q4_K_M or 2B IQ2_M, mmap, q8_0 KV, n_ctx 1024, 4 threads | Qwen3.5-2B Q4_K_M default, n_ctx 2048, f16 KV, 4 threads, mmap default | Low-memory profile + RAM-tier auto-select |
| Prompt | < 700 tokens, 2–3 spoken sentences, top 2–3 chunks | `brief` mode: k = 2, 1 200-char context budget, 110 tokens out, "voice" variant | Measure real token count; hard cap |
| Sentence-chunked TTS | Flush on `. ? !`, speak while LLM streams | `speakStreaming()` + Piper generates one sentence ahead | Add clause flush (comma after 6+ words) |
| TTS | Piper/VITS via sherpa-onnx, AudioTrack stream | `PiperTtsModule.kt`, lessac-medium int8, AudioTrack MODE_STREAM | None |
| Barge-in | VAD during playback cancels LLM + flushes audio | **Not built** (echo risk); tap End to interrupt | Build, behind a setting |
| Download-once | APK < 50 MB, models fetched on first launch with checksum + atomic rename | APK ~300 MB (two ABIs, Piper bundled); models imported with the file picker | ABI split + downloader |
| Profiling | Memory Profiler < 2.2 GB RSS, Time-to-First-Audio on real phone | Emulator is 8 GB; TTFT measured, TTFA and RSS not | 4 GB AVD + per-stage timing + real phone |

## 2. Deliberate deviations from the guide

1. **Stay on React Native.** The guide suggests Kotlin/Compose or Flutter. RagApp's audio-heavy parts already run in Kotlin native modules, so a rewrite would gain nothing. New audio work also goes in Kotlin, and only text and events cross to JS.
2. **No ONNX Runtime for embeddings.** llama.rn already embeds MiniLM GGUF in ~11 ms/query. Adding ORT would add a second runtime and more APK size for no measured gain.
3. **Keep Whisper as a selectable mode.** Its 2.6 % WER is the benchmark the streaming recognizer has to match. Switch the default only if the eval supports it.
4. **TTFA target.** The guide promises "1–2 s". Our emulator measurement puts ~97 % of answer time in prompt prefill (15–23 s for 350–550 prompt tokens). The realistic targets are therefore: emulator TTFA < 8 s and arm64 phone TTFA < 3 s. Phase 2 exists to close that gap.
5. **2-bit 2B is not assumed to be good.** IQ2_M often damages small models badly. Treat it as an eval arm, not a default.
6. **Silero VAD window.** Silero takes 512-sample (32 ms) windows at 16 kHz, not 320. Keep capturing 20 ms frames and let sherpa's `Vad` buffer them.
7. **sherpa-onnx stays on 1.13.8.** 2.x dropped the built-in espeak phonemizer, which breaks Piper. Verified: the 1.13.8 AAR already ships `Vad`, `SileroVadModelConfig`, `OnlineRecognizer`, `OnlineStream` and `OnlineTransducerModelConfig`, so streaming STT needs no upgrade.

## 3. Phases

Order: 0 → 1 → 2 → 3 → 4 → 5, with 6 optional. Each phase ends with a measured result written to `evalset/`.

### Phase 0: 4 GB test rig and stage timing (S)

- Create AVD `SLM_RAG_4GB`: x86_64, API 31+, RAM 4096 MB, 4 cores, host mic on. Keep `SLM_RAG_Phone` (8 GB) for regression.
- New native method `Sys.memInfo()` in a small Kotlin module. It returns `Debug.getPss()`, `ActivityManager.MemoryInfo.{totalMem, availMem, lowMemory}`, and `Process` RSS from `/proc/self/status` (VmRSS, VmHWM).
- Stage timestamps for each voice turn (`src/voice/timing.ts`): `speechEnd → transcript → retrieved → firstToken → firstSentence → firstAudioFrame`. **TTFA = firstAudioFrame − speechEnd.** Piper must report when it writes its first frame (event from `PiperTtsModule.playSamples`).
- Log them as `VOICE_TURN` lines (same pattern as `EVAL_ROW`), plus `evalset/report_voice.py` to turn them into tables.
- **Done when:** a 10-turn session on the 4 GB AVD produces a TTFA table and a peak-RSS figure for the current default config. That run is the baseline.

**Result (2026-12-08): done.** The full report is in `evalset/VOICE_TIMINGS.md` and the raw log in `evalset/logs/voice_bench_4gb_log.txt`. Config: Qwen3.5-2B Q4_K_M at n_ctx 2048, EmbeddingGemma, chunk 800, Whisper base.en, Piper.

| Measure | Baseline | Target |
|---|---|---|
| TTFA median / p90 | **17.4 s / 18.6 s** | < 3 s on a phone |
| Prompt processing (prefill) | 10.8 s median for 209–342 prompt tokens (~25 tok/s) | |
| Whisper STT | 3.4 s | |
| First sentence generated | 1.1 s | |
| Piper, first sentence to sound | 1.25 s | |
| Search | 0.04 s | |
| Peak app RSS | **2 363 MB** | < 2 200 MB |
| Lowest device free memory | 461 MB | |
| App killed | no | |

The run also showed:

- **Prefill is 62 % of TTFA.** Voice prompts are already well under 700 tokens, so Phase 2 has to win through prefix reuse and a smaller or faster model, not through trimming.
- **There is no KV prefix reuse today.** Turn 6 (342 tokens) took 14.4 s and turn 7 (209 tokens) took 9.1 s, so prefill time follows the whole prompt length on every turn.
- **Whisper adds about 400 MB of RSS** (models loaded 1 847 MB → voice warm 2 258 MB) and 3.4 s per turn. Both make the Phase 3 streaming STT and the "one ASR model loaded" rule worthwhile.
- **Loading the models made Android's low-memory killer close 42 background processes.** RagApp survived, but the 2B Q4 + Gemma + Whisper set is already over budget on 4 GB.
- **Emulator setup notes for this API 37 image:** SurfaceFlinger aborts (`hasReadColorBufferDma`) unless 3-button navigation is enabled (`cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton`). `adb shell screencap` triggers the same crash, so take screenshots with `adb emu screenrecord screenshot <file>`. Release builds take models pushed to `/sdcard/Android/data/com.ragapp/files/models/`; the bench moves them in through `ModelFiles.adoptPushed`.
- **App bug found:** with 3-button navigation, the bottom tab bar is drawn under the system navigation bar because the bottom inset is not applied.

### Phase 1: low-memory LLM profile (M)

- `engine.loadLlm()`: pass `use_mmap: true` explicitly and add `cache_type_k` / `cache_type_v` (`'q8_0'`). Both options exist in llama.rn 0.13.0-rc.11 (`src/types.ts`). A quantized V cache needs flash attention, so confirm from the init log that `flash_attn_type: 'auto'` actually turns it on. If it doesn't, quantize K only.
- Models to fetch and test: Qwen3.5-0.8B Q4_K_M, Qwen3.5-2B IQ2_M (and Q3_K_M as a middle arm). Check the exact HF repo and file names and their licenses before adding them.
- Run `generationRun.ts` (main 92 q, voice/brief prompt) for: 0.8B Q4, 2B IQ2_M, 2B Q3_K_M, and 2B Q4_K_M as reference. Each at n_ctx 1024 and 2048, KV f16 and q8_0. Record correct %, refusals, TTFT, and peak RSS from Phase 0.
- RAM-tier auto-select in `src/models/manager.ts`. Below ~5 GB total RAM: the "lean" profile (winning small model, n_ctx 1024, q8_0 KV, MiniLM embedder). Otherwise: the current profile. The user can override it in the Models tab.
- **Done when:** a 4 GB profile keeps the app's peak RSS < 2.2 GB through a full voice turn with no LMK kill, and scores ≥ 80/92 on the main set. If none passes, report the best trade-off.

### Phase 2: cut prefill time (M)

Prefill dominates latency, so this phase matters more than any STT change.

- Count real voice-prompt tokens (`llm.tokenize`) and log them. Enforce a hard cap of 700 by trimming context passages first, then history.
- Put the static part (system prompt + voice instructions) first and identical every turn, so llama.cpp reuses its KV prefix across turns. Measure TTFT on turn 1 vs turns 2–10. If llama.rn drops the cache between `completion()` calls, try `saveSession`/`loadSession` for the system prefix.
- Shorter few-shot in voice mode: one example, or none if accuracy holds.
- Test `n_threads` 4 vs 6 on the 4 GB AVD now, and repeat on the phone in Phase 5 (big.LITTLE).
- **Done when:** emulator TTFT on turns 2+ is at least 40 % lower than the Phase 0 baseline, and the voice-set accuracy loss is ≤ 2 questions.

### Phase 3: streaming STT with Silero VAD (L)

- New `VoiceInModule.kt` (leave `AudioRecModule` in place as the Whisper path):
  - AudioRecord 16 kHz, 16-bit mono, `VOICE_RECOGNITION` source, 20 ms reads on a high-priority thread.
  - sherpa `Vad` (silero_vad.onnx, ~2 MB) gates audio. While speech is on, frames go into an `OnlineStream` of an `OnlineRecognizer` (small English streaming Zipformer transducer, INT8).
  - Emits `voicePartial` events (live text in the question box) and `voiceFinal` after 500 ms of trailing silence. The 450–600 ms window comes from the guide; tune it on the 40 clips.
  - Model files go in `filesDir/models/stt-stream/` and are fetched with the Phase 4 downloader.
- `src/voice/stt.ts`: an `SttEngine = 'stream' | 'whisper'` setting. The hands-free loop in `ChatScreen` uses whichever one is active.
- Eval: extend the "Voice input test" (40 Piper-synthesized questions, `wer.ts`) to both engines. Record WER and **speech-end → final-text latency**.
- **Done when:** streaming WER ≤ 5 % and the endpoint-to-text time is ≤ 300 ms on the emulator. If WER is worse than Whisper by more than 2 points, keep Whisper as the default and offer streaming as "fast".

### Phase 4: small APK and download-once models (M)

- `build.gradle`: `splits { abi { enable true; reset(); include 'arm64-v8a', 'x86_64'; universalApk false } }`. Measure each APK and list what is left (llama.rn CPU variants, ggml-hexagon, sherpa `.so`, Piper voice). Target < 80 MB for arm64. The guide's 50 MB is achievable only if the 20 MB Piper voice also moves to download; decide that from the measurement.
- `ModelFilesModule.kt` → `download(url, sha256, destName)`:
  - streams into `filesDir/models/<name>.part`
  - resumes with an HTTP `Range` header
  - checks SHA-256
  - finishes with an atomic `File.renameTo` into the final path
  - emits progress events and supports cancel.
- `src/models/catalog.ts`: one entry per model (id, role, URL, bytes, sha256, license, min RAM tier). The first-run SetupCard offers "Download recommended set for this phone" based on the Phase 1 tier. Picker import stays as the fully offline path.
- After setup, the app needs no network. Verify in airplane mode.
- **Done when:** the arm64 APK installs on a clean AVD, first-run download finishes with checksums verified, killing the app mid-download then resuming works, and a voice turn works in airplane mode.

**Built without a device run (2026-12-08; still needs the on-device checks above):**
- `src/models/catalog.ts`: 7 entries (four Qwen3.5 chat quants, EmbeddingGemma, MiniLM, Whisper base.en). Each is pinned to a Hugging Face commit with its sha256 and byte size, and each hash matches the local file used in the evals. `ramTier()` puts phones under 5000 MB in the lean tier. `recommendedSet()` gives lean = Q3_K_M + MiniLM + Whisper and standard = Q4_K_M + EmbeddingGemma + Whisper. The lean chat model is provisional until arms 5–6 finish. Tests are in `__tests__/catalog.test.ts`.
- `ModelFilesModule.download(id, url, sha256, destName, bytes)` and `cancelDownload(id)`:
  - accept https only and follow redirects by hand, so the Range header survives the HF → CDN hop
  - write to `.part` and, on resume, re-hash the bytes already there
  - check free space (rest of the file + 200 MB) before starting
  - emit `ModelDownload` progress every 300 ms
  - verify size and sha256; a mismatch deletes the part
  - rename atomically when done
  - keep the part on cancel, so the next tap resumes
- `src/models/download.ts`: downloads the files one after another with overall progress, and turns native error codes into plain-language messages.
- Models tab: a "Recommended for this phone" card shows the RAM, the set, and which files are already installed. It downloads what is missing after a confirm dialog with the total size and space needed, and has a Stop button. When the download finishes, the app loads the search and chat models and selects the voice model.
- First-run restore takes the tier into account: lean phones prefer MiniLM, and either embedder is used if it is the only one installed.
- `build.gradle`: ABI splits. Only the ABIs in `reactNativeArchitectures` are split, with no universal APK. Each ABI gets its own versionCode: 1000 + versionCode for arm64 and 2000 + versionCode for x86_64. **The output is now `app-<abi>-release.apk`, not `app-release.apk`.** APK sizes are not measured yet.

### Phase 5: barge-in, then a real phone (M)

- Keep VAD running during TTS playback. Switch the voice session to `MODE_IN_COMMUNICATION` with `VOICE_COMMUNICATION` capture so hardware AEC has the playback reference, and play TTS with `USAGE_VOICE_COMMUNICATION`.
- Trigger: ≥ 250 ms of VAD speech while `isSpeaking()`. Then call `stopSpeaking()` + `engine.stopGeneration()` + `AudioTrack.pause/flush`, and the captured audio becomes the next turn.
- Self-trigger guard: ignore VAD for the first 300 ms of each sentence's playback, and require mic energy above the playback-correlated level. Default **off** (the setting is "Interrupt by speaking") until it passes on a phone. The emulator cannot test echo.
- Clause-level TTS flush: in `speakable.completeSentences`, also cut at a comma after 6+ words. Unit-test it in `speakable.test.ts`. **Done (2026-12-08), on-device TTFA effect not yet measured.** The streaming cursor is now `{sentences, clause}`. The first clause break (`, ; :` followed by more text) with ≥ 6 words is spoken before its sentence ends; breaks inside unfinished brackets don't count. This happens only for the first piece of an answer: later sentences stay whole, so prosody is unchanged. The `firstSentence` timing mark now means "first piece handed to TTS".
- Real arm64 4 GB phone: install the arm64 APK with `adb install`, then run a 10-turn session. Record TTFA, peak RSS, tokens/s, `n_threads` 4 vs 6, battery drain for 10 minutes of conversation (`dumpsys batterystats`), and thermal throttling (`dumpsys thermalservice`). Write the results to `evalset/VOICE_TIMINGS.md`.
- **Done when:** the phone TTFA median is < 3 s, there are no LMK kills over 10 turns, and barge-in triggers on real speech in ≥ 9/10 tries with ≤ 1 false trigger in 10 played answers.

### Phase 6 (optional): PC-built knowledge pack (M)

Only needed once corpora get too big to ingest on the phone. On the emulator today, the COVID corpus ingests in 28 s with MiniLM.

- `tools/build_pack.ts` runs on the PC with Node/tsx and **reuses `src/ingest/chunker.ts` + `mdclean.ts`**, so chunks match the on-device ingest exactly. It embeds with the **same GGUF file** through `llama-server --embedding`, applying the same prefixes and normalization as `src/rag/embedder.ts`. It writes a db with the schema v2 tables plus a `pack_meta` row (embedder file name + sha256, chunk size, schema version).
- App: Library → "Import knowledge pack (.db)". The app checks schema version and refuses a pack whose embedder doesn't match the loaded one, then attaches the pack or copies its rows.
- **Done when:** top-1 agreement between the PC pack and on-device ingest of the same docs is ≥ 0.98 (the same check as the int8-vs-float32 test).

## 4. Memory budget for the lean profile (estimates; Phase 0/1 replace them with measured values)

| Component | Guide estimate | Our files |
|---|---|---|
| Android + services | 1 500 MB | fixed |
| LLM weights + KV | 1 000 MB (0.8B Q4) / 1 350 MB (2B IQ2_M) | to measure; 2B Q4_K_M file alone is 1.28 GB, so it does not fit the lean tier |
| VAD + STT + TTS | 220 MB | Silero ~2 MB + streaming Zipformer int8 + Piper 20 MB + espeak data. Whisper base.en (60 MB) must **not** stay loaded at the same time |
| Embeddings + SQLite | 120 MB | MiniLM f16 GGUF ~45 MB; EmbeddingGemma (330 MB) is excluded from the lean tier |
| UI + audio buffers | 400–550 MB | RN + Hermes; measure |

Rule: at most one ASR model and one LLM loaded at a time. Release Whisper when the streaming engine is active, and the reverse.

## 5. Risks and open questions

- **Prefill speed** on a real 4 GB phone is unknown. If Phase 2 doesn't reach < 3 s TTFA, the remaining lever is a smaller model or fewer context tokens, both of which cost accuracy.
- **Streaming Zipformer accuracy** on domain words (product names in the eval set) may fall well short of Whisper. Phase 3 measures this.
- **AEC quality varies widely** between phones, so barge-in may need to stay optional.
- **Licenses:** Qwen3.5 0.8B/2B quant repos, the Zipformer model, and Silero VAD need checking before anything is redistributed through the download catalog.
- **Guide figures** (memory per model, "<20 ms" retrieval, "1–2 s" TTFA) are published estimates. The plan treats them as hypotheses until our own measurements confirm them.

## 6. Definition of done

On a real 4 GB arm64 phone, in airplane mode, after a one-time model download:

- a hands-free voice turn has a median TTFA < 3 s
- peak app RSS < 2.2 GB with no LMK kills over a 10-turn session
- main-set accuracy ≥ 80/92 with the lean profile
- STT WER ≤ 5 % on the 40-clip voice set
- the arm64 APK is < 80 MB.

All numbers go in `evalset/VOICE_TIMINGS.md`.
