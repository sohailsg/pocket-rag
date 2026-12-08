import {parseSaved, planRestore} from '../src/models/restore';

const f = (name: string) => ({name, path: '/x/' + name, bytes: 1});
const store = (o: Record<string, string>) => (k: string) => o[k] ?? null;

describe('parseSaved', () => {
  it('reads names and a valid context size', () => {
    expect(parseSaved(store({chatModel: 'q.gguf', embedModel: 'minilm.gguf', ctx: '4096'}))).toEqual({chat: 'q.gguf', embed: 'minilm.gguf', ctx: 4096});
  });
  it('falls back to defaults', () => {
    expect(parseSaved(store({ctx: '12'}))).toEqual({chat: null, embed: null, ctx: 2048});
  });
});

describe('planRestore', () => {
  const files = [f('qwen2.5-1.5b-q4.gguf'), f('minilm-l6-v2-f16.gguf')];
  it('matches installed files', () => {
    const p = planRestore({chat: 'qwen2.5-1.5b-q4.gguf', embed: 'minilm-l6-v2-f16.gguf', ctx: 2048}, files);
    expect(p.chat?.path).toBe('/x/qwen2.5-1.5b-q4.gguf');
    expect(p.embed?.name).toBe('minilm-l6-v2-f16.gguf');
    expect(p.missing).toEqual([]);
  });
  it('reports a deleted model instead of loading it', () => {
    const p = planRestore({chat: 'gone.gguf', embed: null, ctx: 2048}, files);
    expect(p.chat).toBeNull();
    expect(p.missing).toEqual(['gone.gguf']);
  });
  it('does not load a chat model into the embedder slot', () => {
    const p = planRestore({chat: null, embed: 'qwen2.5-1.5b-q4.gguf', ctx: 2048}, files);
    expect(p.embed).toBeNull();
    expect(p.missing).toEqual(['qwen2.5-1.5b-q4.gguf']);
  });
  it('loads no chat model when nothing was saved, but picks up an installed search model', () => {
    expect(planRestore({chat: null, embed: null, ctx: 2048}, files)).toEqual({chat: null, embed: files[1], ctx: 2048, missing: []});
    expect(planRestore({chat: null, embed: null, ctx: 2048}, [files[0]])).toEqual({chat: null, embed: null, ctx: 2048, missing: []});
  });
});

describe('first-run default search model', () => {
  const f = (name: string) => ({name, path: '/m/' + name, bytes: 1});
  it('prefers EmbeddingGemma when nothing was saved', () => {
    const plan = planRestore({chat: null, embed: null, ctx: 2048}, [f('minilm-l6-v2-f16.gguf'), f('embeddinggemma-300m-q8.gguf')]);
    expect(plan.embed?.name).toBe('embeddinggemma-300m-q8.gguf');
  });
  it('keeps the saved choice', () => {
    const plan = planRestore({chat: null, embed: 'minilm-l6-v2-f16.gguf', ctx: 2048}, [f('minilm-l6-v2-f16.gguf'), f('embeddinggemma-300m-q8.gguf')]);
    expect(plan.embed?.name).toBe('minilm-l6-v2-f16.gguf');
  });
  it('prefers MiniLM on a lean phone, and falls back to whichever is installed', () => {
    const both = [f('minilm-l6-v2-f16.gguf'), f('embeddinggemma-300m-q8.gguf')];
    expect(planRestore({chat: null, embed: null, ctx: 2048}, both, 'lean').embed?.name).toBe('minilm-l6-v2-f16.gguf');
    expect(planRestore({chat: null, embed: null, ctx: 2048}, [f('embeddinggemma-300m-q8.gguf')], 'lean').embed?.name).toBe('embeddinggemma-300m-q8.gguf');
    expect(planRestore({chat: null, embed: null, ctx: 2048}, [f('minilm-l6-v2-f16.gguf')]).embed?.name).toBe('minilm-l6-v2-f16.gguf');
  });
});
