import {embedderOptionsFor, embedModelName, formatBytes, isEmbeddingModel} from '../src/models/names';

describe('model names', () => {
  it('separates embedding models from chat models', () => {
    for (const n of ['minilm.gguf', 'embeddinggemma-300m-q8.gguf', 'bge-small-en.gguf', 'nomic-embed-text.gguf', 'gemma.gguf']) {
      expect(isEmbeddingModel(n)).toBe(true);
    }
    for (const n of ['model.gguf', 'model15.gguf', 'qwen2.5-1.5b-q4.gguf', 'gemma-2-2b-it.gguf', 'Llama-3.2-1B.gguf']) {
      expect(isEmbeddingModel(n)).toBe(false);
    }
  });
  it('names the embed model and picks prefixes', () => {
    expect(embedModelName('embeddinggemma-300m-q8.gguf')).toBe('embeddinggemma-300m-q8');
    expect(embedderOptionsFor('embeddinggemma-300m-q8.gguf').queryPrefix).toContain('task: search result');
    expect(embedderOptionsFor('minilm.gguf')).toEqual({});
  });
  it('formats sizes', () => {
    expect(formatBytes(1117320736)).toBe('1.12 GB');
    expect(formatBytes(45949216)).toBe('46 MB');
  });
});
