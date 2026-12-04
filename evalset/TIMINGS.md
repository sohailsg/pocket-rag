# Timing pivot tables (emulator, relative only)

Column headings are the chunk size in characters.

### Import time, total seconds (extract + chunk + embed) for the whole corpus

Whole corpus; lower is faster.

| corpus | search model | 200 | 400 | 800 |
|---|---|---|---|---|
| covid | embeddinggemma-300m-q8 | 75.6 | 69.0 | 61.5 |
| covid | minilm-l6-v2-f16 | 35.2 | 28.4 | 24.3 |
| hard | embeddinggemma-300m-q8 | 3.6 | 3.1 | 3.1 |
| hard | minilm-l6-v2-f16 | 1.4 | 1.2 | 1.2 |
| main | embeddinggemma-300m-q8 | 7.6 | 6.6 | 6.1 |
| main | minilm-l6-v2-f16 | 3.2 | 2.7 | 2.5 |

### Embedding time only, seconds

Whole corpus; lower is faster.

| corpus | search model | 200 | 400 | 800 |
|---|---|---|---|---|
| covid | embeddinggemma-300m-q8 | 68.6 | 61.9 | 54.5 |
| covid | minilm-l6-v2-f16 | 28.9 | 25.3 | 21.3 |
| hard | embeddinggemma-300m-q8 | 3.3 | 2.9 | 2.9 |
| hard | minilm-l6-v2-f16 | 1.2 | 1.0 | 1.0 |
| main | embeddinggemma-300m-q8 | 7.3 | 6.3 | 5.9 |
| main | minilm-l6-v2-f16 | 2.9 | 2.4 | 2.3 |

### Embedding time per chunk, ms

Whole corpus; lower is faster.

| corpus | search model | 200 | 400 | 800 |
|---|---|---|---|---|
| covid | embeddinggemma-300m-q8 | 68.0 | 118.0 | 217.2 |
| covid | minilm-l6-v2-f16 | 28.6 | 48.2 | 84.8 |
| hard | embeddinggemma-300m-q8 | 74.3 | 98.2 | 97.7 |
| hard | minilm-l6-v2-f16 | 26.5 | 34.1 | 34.7 |
| main | embeddinggemma-300m-q8 | 68.1 | 121.8 | 150.3 |
| main | minilm-l6-v2-f16 | 27.0 | 46.8 | 57.9 |

### Chunks created

More chunks = more to embed and search.

| corpus | search model | 200 | 400 | 800 |
|---|---|---|---|---|
| covid | embeddinggemma-300m-q8 | 1,010 | 525 | 251 |
| covid | minilm-l6-v2-f16 | 1,010 | 525 | 251 |
| hard | embeddinggemma-300m-q8 | 45 | 30 | 30 |
| hard | minilm-l6-v2-f16 | 45 | 30 | 30 |
| main | embeddinggemma-300m-q8 | 107 | 52 | 39 |
| main | minilm-l6-v2-f16 | 107 | 52 | 39 |

### Search time per query, ms (median)

Time to find the passages, before the chat model starts. bm25 = keyword only.

| corpus | search model | method | 200 | 400 | 800 |
|---|---|---|---|---|---|
| covid | embeddinggemma-300m-q8 | bm25 | 0 | 0 | 0 |
| covid | embeddinggemma-300m-q8 | hybrid | 34 | 39 | 35 |
| covid | embeddinggemma-300m-q8 | vector | 35 | 38 | 37 |
| covid | minilm-l6-v2-f16 | bm25 | 0 | 0 | 0 |
| covid | minilm-l6-v2-f16 | hybrid | 12 | 11 | 12 |
| covid | minilm-l6-v2-f16 | vector | 11 | 11 | 11 |
| hard | embeddinggemma-300m-q8 | bm25 | 0 | 0 | 0 |
| hard | embeddinggemma-300m-q8 | hybrid | 40 | 39 | 39 |
| hard | embeddinggemma-300m-q8 | vector | 39 | 39 | 40 |
| hard | minilm-l6-v2-f16 | bm25 | 0 | 0 | 0 |
| hard | minilm-l6-v2-f16 | hybrid | 13 | 13 | 13 |
| hard | minilm-l6-v2-f16 | vector | 12 | 12 | 12 |
| main | embeddinggemma-300m-q8 | bm25 | 0 | 0 | 0 |
| main | embeddinggemma-300m-q8 | hybrid | 33 | 32 | 33 |
| main | embeddinggemma-300m-q8 | vector | 32 | 32 | 32 |
| main | minilm-l6-v2-f16 | bm25 | 0 | 0 | 0 |
| main | minilm-l6-v2-f16 | hybrid | 12 | 11 | 11 |
| main | minilm-l6-v2-f16 | vector | 11 | 11 | 10 |

### Time to first token, seconds (median)

Chat-model answer generation. Rows differ in context size (n_ctx) and passages (k), so compare like with like.

| corpus | chat model | prompt | n_ctx | k | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|
| covid | qwen2.5-1.5b-q4+gemma | fewshot | 4096 | 4 | – | – | 27.5 |
| hard | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | – | 10.9 | – |
| main | qwen2.5-0.5b-q4 | fewshot | 2048 | 4 | – | 13.9 | – |
| main | qwen2.5-0.5b-q4 | soft | 2048 | 4 | – | 14.0 | – |
| main | qwen2.5-0.5b-q4 | strict | 2048 | 4 | – | 13.1 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | 12.6 | 13.1 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 4096 | 8 | – | 25.7 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 8192 | 16 | – | 52.9 | – |
| main | qwen2.5-1.5b-q4 | soft | 2048 | 4 | – | 13.3 | – |

### Total time per answer, seconds (median)

Chat-model answer generation. Rows differ in context size (n_ctx) and passages (k), so compare like with like.

| corpus | chat model | prompt | n_ctx | k | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|
| covid | qwen2.5-1.5b-q4+gemma | fewshot | 4096 | 4 | – | – | 29.1 |
| hard | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | – | 12.2 | – |
| main | qwen2.5-0.5b-q4 | fewshot | 2048 | 4 | – | 15.7 | – |
| main | qwen2.5-0.5b-q4 | soft | 2048 | 4 | – | 15.4 | – |
| main | qwen2.5-0.5b-q4 | strict | 2048 | 4 | – | 13.9 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | 13.9 | 14.5 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 4096 | 8 | – | 27.4 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 8192 | 16 | – | 54.4 | – |
| main | qwen2.5-1.5b-q4 | soft | 2048 | 4 | – | 14.2 | – |

### Generation speed, tokens/second (median)

Chat-model answer generation. Rows differ in context size (n_ctx) and passages (k), so compare like with like.

| corpus | chat model | prompt | n_ctx | k | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|
| covid | qwen2.5-1.5b-q4+gemma | fewshot | 4096 | 4 | – | – | 15.0 |
| hard | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | – | 16.2 | – |
| main | qwen2.5-0.5b-q4 | fewshot | 2048 | 4 | – | 17.7 | – |
| main | qwen2.5-0.5b-q4 | soft | 2048 | 4 | – | 18.1 | – |
| main | qwen2.5-0.5b-q4 | strict | 2048 | 4 | – | 19.5 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | 15.5 | 15.8 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 4096 | 8 | – | 15.0 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 8192 | 16 | – | 13.8 | – |
| main | qwen2.5-1.5b-q4 | soft | 2048 | 4 | – | 16.2 | – |

### Questions timed (n)

Number of answers behind each generation cell.

| corpus | chat model | prompt | n_ctx | k | 200 | 400 | 800 |
|---|---|---|---|---|---|---|---|
| covid | qwen2.5-1.5b-q4+gemma | fewshot | 4096 | 4 | – | – | 7 |
| hard | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | – | 45 | – |
| main | qwen2.5-0.5b-q4 | fewshot | 2048 | 4 | – | 30 | – |
| main | qwen2.5-0.5b-q4 | soft | 2048 | 4 | – | 30 | – |
| main | qwen2.5-0.5b-q4 | strict | 2048 | 4 | – | 30 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 2048 | 4 | 92 | 152 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 4096 | 8 | – | 30 | – |
| main | qwen2.5-1.5b-q4 | fewshot | 8192 | 16 | – | 30 | – |
| main | qwen2.5-1.5b-q4 | soft | 2048 | 4 | – | 30 | – |

### Chat-model load time, seconds

| model | n_ctx | load s |
|---|---|---|
| qwen2.5-1.5b-q4+gemma | 4096 | 2.6 |
| qwen2.5-0.5b-q4 | 2048 | 0.6 |
| qwen2.5-1.5b-q4 | 2048 | 1.0 |
| qwen2.5-1.5b-q4 | 2048 | 1.3 |
| qwen2.5-1.5b-q4 | 4096 | 1.0 |
| qwen2.5-1.5b-q4 | 8192 | 0.9 |
| qwen2.5-1.5b-q4 | 2048 | 1.3 |
| qwen2.5-1.5b-q4 | 2048 | 1.1 |
| qwen2.5-1.5b-q4 | 2048 | 1.4 |
