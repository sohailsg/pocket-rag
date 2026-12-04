# RagApp: offline document Q&A with a small language model (Android)

An Android app (React Native) that imports documents, indexes them on the phone and answers questions from them with a
small language model running locally through llama.cpp (`llama.rn`). Nothing leaves the device. It is also a research
harness: every design choice (chunk size, embedder, search method, prompt, model, context size, vector storage) can be
measured with the built-in **Eval** tab.

## What it does

| Area | Implementation |
|---|---|
| Documents | PDF (native PdfBox), DOCX, HTML, TXT, MD, CSV. Scanned PDFs need OCR (not included). |
| Chunking | Recursive, structure-aware (markdown headings), sizes 200/400/800 chars, ~15 % overlap; parent-child mode (small child searched, large parent shown to the model). |
| Metadata | file, page, chunk index, type, import date, heading. Chat can filter by file and by import date (24 h / 7 d / 30 d). |
| Storage | One SQLite file (OP-SQLite): text, metadata, float32 vectors, FTS5 index. |
| Search | BM25 (FTS5, stopword-filtered queries), vector (sqlite-vec exact cosine), hybrid = both fused with Reciprocal Rank Fusion (k = 60). |
| Embedders | MiniLM-L6-v2 (384 d, default), EmbeddingGemma-300M (768 d), any GGUF embedder through the Models tab. |
| Generation | Strict "answer only from context" prompt with citations and a not-found refusal; few-shot variant; multi-turn with query rewriting. |
| Models | Any GGUF chat model (tested: Qwen2.5 0.5B and 1.5B Q4). Import from storage in the **Models** tab; context 2k/4k/8k. |

## Results

Full results, tables and caveats: `../evalset/RESULTS.md`. Best configuration found: Qwen2.5-1.5B Q4 + few-shot prompt, chunk 400,
top-4, hybrid search, 2k context (88/92 on the 92-question set, keyword-scored). A signed release APK (arm64-v8a + x86_64, 180 MB,
no models bundled) is in `../dist/RagApp-1.0-release.apk`.

## Tabs

* **Library**: import documents, pick the chunk size, load the embedder, test searches (bm25 / vector / hybrid).
* **Chat**: ask questions; sources are listed with cited ones marked `*`; filters by file and date; timing for every answer.
* **Models**: import `.gguf` files, load a chat model, choose an embedder, re-embed the library after switching embedders.
* **Eval**: the research harness (see below).

## Build and run

Requirements: Node 20+, JDK 17, Android SDK with NDK 27.3.13750724 and CMake 3.22.1 (see `android/local.properties`).

```bash
npm install
npx jest                                # 65 unit tests (chunker, fusion, prompts, metrics, formats, filters, ...)

# debug build on an emulator (x86_64) or device
cd android && ./gradlew :app:installDebug -PreactNativeArchitectures=x86_64
npx react-native start                  # Metro
adb reverse tcp:8081 tcp:8081

# signed release APK, arm64 phones + x86_64 emulators
cd android && ./gradlew :app:assembleRelease
# -> android/app/build/outputs/apk/release/app-release.apk
```

Release signing reads `RAGAPP_STORE_FILE`, `RAGAPP_STORE_PASSWORD`, `RAGAPP_KEY_ALIAS`, `RAGAPP_KEY_PASSWORD` from
`~/.gradle/gradle.properties`; the keystore is kept outside the repository. Without them the build falls back to debug signing.

Models are not bundled. Use the Models tab, or for development:

```bash
adb push model.gguf /data/local/tmp/ && adb shell "run-as com.ragapp cp /data/local/tmp/model.gguf files/model.gguf"
```

## Evaluation harness

`evalset/` (next to this folder) holds 8 generated documents (7 text + a 3-page PDF) and `build_questions.py`, which writes and
**validates** `questions.json`: 92 questions (33 exact-term, 29 paraphrase, 10 multi-fact, 10 unanswerable, 10 follow-up);
every evidence string is checked against the real document text. Push the documents to `files/eval/` in the app, then use the Eval tab:

| Button | Measures |
|---|---|
| Run retrieval eval | hit@1/3/5, MRR, evidence coverage for bm25 / vector / hybrid at 200/400/800 chars |
| Gen 0.5B / Gen 1.5B | answers for a 30-question subset with the strict / soft / few-shot prompts: keyword score, refusals, citations, latency |
| Scale 1k + 10k, Scale to 100k | real embeddings of synthetic distractors; query latency of JS brute force vs sqlite-vec scan vs vec0; quality vs corpus size |
| Retrieval: Gemma / parent-child | EmbeddingGemma vs MiniLM; parent-child vs flat chunks |
| int8 vs float32 | ranking quality, top-5 overlap and size of quantized vectors |
| Ctx 2k/4k/8k | answer quality and latency with larger context and more retrieved chunks |

Results are written to logcat as `EVAL_*` JSON lines. Collect them with `adb logcat -s ReactNativeJS` and summarise with
`evalset/report_gen.py <log> <outdir>` (also writes `scoring_sheet.csv` with an empty `manual` column for hand scoring).

## Caveats

* Emulator speed and memory are only valid as relative comparisons between variants, not as phone performance. Test on real arm64 phones before quoting absolute numbers.
* The question set was written by the same assistant that wrote the documents, so questions share wording with the text; this favours BM25. The synthetic distractors used in the scale test are topically unlike the questions.
* Licences: MiniLM (Apache-2.0); Qwen2.5 models (check the exact licence of the checkpoint you ship; verify before distribution); EmbeddingGemma is under the Gemma Terms of Use (not Apache-2.0); PdfBox-Android (Apache-2.0); llama.rn (MIT).
