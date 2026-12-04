import {buildChatBody, normalizeUrl, parseNdjson} from '../src/rag/ollama';

describe('ollama client helpers', () => {
  it('normalises the server address', () => {
    expect(normalizeUrl('10.0.2.2:11434/')).toBe('http://10.0.2.2:11434');
    expect(normalizeUrl('https://my.host')).toBe('https://my.host');
  });
  it('parses NDJSON across chunk boundaries', () => {
    const a = parseNdjson('{"message":{"content":"Hel"}}\n{"message":{"con');
    expect(a.items).toHaveLength(1);
    const b = parseNdjson(a.rest + 'tent":"lo"}}\n{"done":true,"eval_count":2}\n');
    expect(b.items.map(i => i.message?.content ?? i.done)).toEqual(['lo', true]);
    expect(b.rest).toBe('');
  });
  it('skips damaged lines', () => {
    expect(parseNdjson('oops\n{"done":true}\n').items).toEqual([{done: true}]);
  });
  it('builds a no-thinking streaming request', () => {
    const b = buildChatBody({url: 'x', model: 'qwen3.5:9b'}, [{role: 'user', content: 'hi'}], {numPredict: 300, temperature: 0.1, numCtx: 4096, stop: ['</s>']});
    expect(b).toMatchObject({model: 'qwen3.5:9b', stream: true, think: false});
    expect(b.options).toMatchObject({num_predict: 300, num_ctx: 4096, stop: ['</s>']});
  });
});
