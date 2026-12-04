# Chat-model comparison (EmbeddingGemma, vector, chunk 800, few-shot prompt, k=4)

Phone models run on the emulator CPU; Ollama models run on the PC. COVID correctness is a loose reference-overlap proxy.

| Model | Corpus | n | Auto-correct | Not-found | Median s/answer | tok/s |
|---|---|---|---|---|---|---|
| ollama-llama3.2:latest+gemma | covid | 59 | 14 (23%) | 21 | 0.4 | 135.6 |
| ollama-llama3.2:latest+gemma | main | 92 | 90 (97%) | 12 | 0.3 | 139.3 |
| ollama-mistral:latest+gemma | covid | 59 | 25 (42%) | 10 | 0.9 | 70.4 |
| ollama-mistral:latest+gemma | main | 92 | 87 (94%) | 13 | 0.6 | 72.4 |
| ollama-qwen2.5:14b+gemma | covid | 59 | 27 (45%) | 11 | 1.6 | 35.9 |
| ollama-qwen2.5:14b+gemma | main | 92 | 92 (100%) | 10 | 0.9 | 37.0 |
| ollama-qwen3.5:9b+gemma | covid | 59 | 27 (45%) | 20 | 1.2 | 54.9 |
| ollama-qwen3.5:9b+gemma | main | 92 | 92 (100%) | 10 | 0.7 | 55.2 |
| qwen2.5-1.5b-q4+gemma | covid | 59 | 21 (35%) | 3 | 31.1 | 14.9 |
| qwen2.5-1.5b-q4+gemma | main | 92 | 83 (90%) | 7 | 18.7 | 15.6 |
| qwen3.5-2b-q4km+gemma | covid | 59 | 24 (40%) | 16 | 33.6 | 13.5 |
| qwen3.5-2b-q4km+gemma | main | 92 | 90 (97%) | 11 | 20.9 | 13.5 |
| qwen3.5-4b-q4km+gemma | covid | 59 | 32 (54%) | 9 | 86.9 | 6.1 |
| qwen3.5-4b-q4km+gemma | main | 92 | 91 (98%) | 10 | 57.5 | 6.2 |
