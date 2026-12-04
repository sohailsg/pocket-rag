import {dequantizeInt8, dot, fromBlob, l2Normalize, quantizeInt8, toBlob} from '../src/rag/vec';
import {rrf} from '../src/rag/fusion';

describe('vec', () => {
  test('l2Normalize gives unit length', () => {
    const v = l2Normalize([3, 4]);
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(1, 6);
    expect(v[0]).toBeCloseTo(0.6, 6);
  });
  test('zero vector does not produce NaN', () => {
    expect(Array.from(l2Normalize([0, 0, 0]))).toEqual([0, 0, 0]);
  });
  test('dot of identical unit vectors is 1, orthogonal is 0', () => {
    expect(dot(l2Normalize([1, 2, 3]), l2Normalize([1, 2, 3]))).toBeCloseTo(1, 6);
    expect(dot(l2Normalize([1, 0]), l2Normalize([0, 1]))).toBeCloseTo(0, 6);
  });
  test('blob roundtrip is lossless', () => {
    const v = new Float32Array([0.1, -0.5, 3.25, 1e-7]);
    expect(Array.from(fromBlob(toBlob(v)))).toEqual(Array.from(v));
  });
  test('blob roundtrip works for a view with an offset', () => {
    const big = new Float32Array([9, 9, 1, 2, 3]);
    const view = big.subarray(2);
    expect(Array.from(fromBlob(toBlob(view)))).toEqual([1, 2, 3]);
  });
  test('int8 quantization keeps cosine close', () => {
    const v = l2Normalize(Array.from({length: 384}, (_, i) => Math.sin(i * 0.37) + 0.1 * Math.cos(i)));
    const {q, scale} = quantizeInt8(v);
    const back = dequantizeInt8(q, scale);
    expect(dot(l2Normalize(back), v)).toBeGreaterThan(0.999);
    expect(q.byteLength).toBe(384); // 4x smaller than float32
  });
});

describe('rrf', () => {
  test('items ranked high in both lists win', () => {
    const r = rrf([[{id: 1}, {id: 2}, {id: 3}], [{id: 2}, {id: 1}, {id: 4}]]);
    expect(r.map(x => x.id).slice(0, 2).sort()).toEqual([1, 2]);
  });
  test('an item in only one list is still returned', () => {
    const r = rrf([[{id: 1}], [{id: 2}]]);
    expect(r.map(x => x.id).sort()).toEqual([1, 2]);
  });
  test('records per-list ranks', () => {
    const r = rrf([[{id: 5}, {id: 6}], [{id: 6}]]);
    const six = r.find(x => x.id === 6)!;
    expect(six.ranks).toEqual([2, 1]);
    expect(r.find(x => x.id === 5)!.ranks).toEqual([1, null]);
  });
  test('respects the limit', () => {
    const list = Array.from({length: 30}, (_, i) => ({id: i}));
    expect(rrf([list], 60, 5)).toHaveLength(5);
  });
  test('empty input gives empty output', () => {
    expect(rrf([[], []])).toEqual([]);
  });
});

import {fuseRanked} from '../src/rag/fusion';
describe('fuseRanked', () => {
  test('keeps objects and fuses by id', () => {
    const a = [{id: 1, t: 'a'}, {id: 2, t: 'b'}];
    const b = [{id: 2, t: 'b2'}, {id: 3, t: 'c'}];
    const r = fuseRanked([a, b], 60, 5);
    expect(r[0].id).toBe(2); // appears in both lists
    expect(r[0].t).toBe('b'); // first-seen object kept
    expect(r.map(x => x.id).sort()).toEqual([1, 2, 3]);
  });
  test('a bad second list cannot remove a strong hit from the first', () => {
    const good = [{id: 10}, {id: 11}, {id: 12}];
    const bad = [{id: 99}];
    expect(fuseRanked([good, bad], 60, 3).map(x => x.id)).toContain(10);
  });
});
