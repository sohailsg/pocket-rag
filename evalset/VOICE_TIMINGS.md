# Voice turn timings (Phase 0 baseline)

Run `vb1796741197305`: 10 turns from recorded questions (eval/wav), same path as hands-free Chat.
Device RAM 3912.3 MB. Chat model `Qwen3.5-2B-Q4_K_M.gguf`, n_ctx 2048; search model `embeddinggemma-300m-q8`, chunk 800; STT whisper; TTS piper.

TTFA = time from the question audio being complete to the first sound of the answer. Real mic turns add the end-of-speech wait (650 ms silence) on top; the bench feeds files, so that wait is 0 here.

## Stage summary

| Stage | n | median | p90 | max |
|---|---|---|---|---|
| Speech-to-text (whisper) | 10 | 3.43 s | 3.57 s | 3.58 s |
| Search (embed + vector) | 10 | 0.04 s | 0.06 s | 0.07 s |
| Prompt processing (to 1st token) | 10 | 10.76 s | 12.00 s | 14.36 s |
| Generate 1st sentence | 10 | 1.08 s | 1.25 s | 1.76 s |
| TTS 1st sentence to sound | 10 | 1.25 s | 1.92 s | 2.04 s |
| **TTFA** (audio complete -> sound) | 10 | 17.42 s | 18.60 s | 19.10 s |
| TTFA + end-of-speech wait | 10 | 17.42 s | 18.60 s | 19.10 s |
| Whole turn incl. playback | 10 | 23.22 s | 26.34 s | 26.41 s |

## Memory

| Point | app RSS | peak RSS (VmHWM) | PSS | device avail | low memory |
|---|---|---|---|---|---|
| start | 174.2 MB | 174.2 MB | 66 MB | 2390.8 MB | False |
| models_loaded | 1847.4 MB | 1847.4 MB | 1770 MB | 1130.8 MB | False |
| ingested | 1863.5 MB | 1869.7 MB | 1782.2 MB | 1176.8 MB | False |
| voice_warm | 2258.5 MB | 2258.5 MB | 2175.9 MB | 804.4 MB | False |
| end | 2360.5 MB | 2365.3 MB | 2381.8 MB | 498 MB | False |

Peak app RSS during turns: **2362.5 MB** (Phase 1 target < 2 200 MB). Lowest device free memory: 461 MB. Android low-memory flag seen: False.

Earlier app exits recorded by Android: none.

## Per turn

| # | question id | heard OK | prompt tok | tok/s | stt | search | prefill | 1st sent. | tts | **TTFA** | peak RSS | min avail |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | r1 | yes | 266 | 14.1 | 3.35 s | 0.04 s | 12.00 s | 1.76 s | 1.07 s | **18.22 s** | 2308.1 MB | 506.9 MB |
| 2 | r5 | 2 err | 280 | 10.2 | 3.58 s | 0.06 s | 11.90 s | 1.02 s | 2.04 s | **18.60 s** | 2314.4 MB | 503.9 MB |
| 3 | r9 | yes | 282 | 11 | 3.52 s | 0.03 s | 11.78 s | 1.15 s | 1.85 s | **18.33 s** | 2317.9 MB | 461 MB |
| 4 | h3 | yes | 243 | 14.8 | 3.38 s | 0.04 s | 10.12 s | 1.08 s | 1.25 s | **15.86 s** | 2319.4 MB | 468 MB |
| 5 | h7 | yes | 228 | 15 | 3.43 s | 0.04 s | 9.55 s | 1.20 s | 0.79 s | **15.00 s** | 2322.7 MB | 557.1 MB |
| 6 | s1 | yes | 342 | 14.6 | 3.40 s | 0.03 s | 14.36 s | 0.68 s | 0.63 s | **19.10 s** | 2349.2 MB | 505.7 MB |
| 7 | s5 | yes | 209 | 9.3 | 3.46 s | 0.06 s | 9.09 s | 0.81 s | 1.89 s | **15.30 s** | 2350 MB | 506 MB |
| 8 | s9 | 1 err | 240 | 8.6 | 3.36 s | 0.06 s | 10.04 s | 1.06 s | 1.51 s | **16.02 s** | 2352.4 MB | 522.5 MB |
| 9 | a4 | yes | 252 | 9.7 | 3.44 s | 0.07 s | 10.76 s | 1.25 s | 1.92 s | **17.44 s** | 2359.8 MB | 486.2 MB |
| 10 | a8 | yes | 275 | 13.6 | 3.57 s | 0.03 s | 11.84 s | 1.10 s | 0.88 s | **17.42 s** | 2362.5 MB | 482 MB |
