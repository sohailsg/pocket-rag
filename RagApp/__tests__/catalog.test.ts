import {byId, CATALOG, downloadUrl, missing, ramTier, recommendedSet, setEntries, spaceNeeded, totalBytes} from '../src/models/catalog';

describe('model catalog', () => {
  it('pins every file to a commit and a sha256', () => {
    for (const e of CATALOG) {
      expect(e.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(e.bytes).toBeGreaterThan(1e7);
      expect(downloadUrl(e)).toBe(`https://huggingface.co/${e.repo}/resolve/${e.revision}/${e.path}`);
    }
    expect(new Set(CATALOG.map(e => e.id)).size).toBe(CATALOG.length);
    expect(new Set(CATALOG.map(e => e.file)).size).toBe(CATALOG.length);
  });

  it('keeps the established local file names (vector tags depend on them)', () => {
    expect(byId('minilm-f16').file).toBe('minilm-l6-v2-f16.gguf');
    expect(byId('embeddinggemma-q8').file).toBe('embeddinggemma-300m-q8.gguf');
    expect(() => byId('nope')).toThrow();
  });

  it('marks phones under 5 GB as lean', () => {
    expect(ramTier(3912)).toBe('lean'); // the 4 GB emulator
    expect(ramTier(5700)).toBe('standard');
    expect(ramTier(0)).toBe('standard'); // unknown: do not downgrade
  });

  it('recommends smaller chat and search models for lean phones', () => {
    const lean = recommendedSet('lean');
    const std = recommendedSet('standard');
    expect(lean.chat.bytes).toBeLessThan(std.chat.bytes);
    expect(lean.search.id).toBe('minilm-f16');
    expect(std.search.id).toBe('embeddinggemma-q8');
    expect(setEntries(lean).map(e => e.kind)).toEqual(['search', 'chat', 'voice']);
  });

  it('lists only what is not installed with the right size', () => {
    const s = recommendedSet('lean');
    const todo = missing(s, [
      {name: s.search.file, bytes: s.search.bytes},
      {name: s.chat.file, bytes: 123}, // partial / different file: download again
    ]);
    expect(todo.map(e => e.id)).toEqual([s.chat.id, s.voice.id]);
    expect(totalBytes(todo)).toBe(s.chat.bytes + s.voice.bytes);
    expect(spaceNeeded(todo)).toBeGreaterThan(totalBytes(todo));
  });
});
