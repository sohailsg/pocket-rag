// Vector helpers. Pure TypeScript, unit-tested.

export function l2Normalize(v: ArrayLike<number>): Float32Array {
  const out = new Float32Array(v.length);
  let n = 0;
  for (let i = 0; i < v.length; i++) {
    n += v[i] * v[i];
  }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) {
    out[i] = v[i] / n;
  }
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    s += a[i] * b[i];
  }
  return s;
}

/** float32 vector -> ArrayBuffer for a SQLite BLOB. */
export function toBlob(v: Float32Array): ArrayBuffer {
  return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
}

export function fromBlob(b: ArrayBuffer | ArrayBufferView): Float32Array {
  if (ArrayBuffer.isView(b)) {
    return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  }
  return new Float32Array(b.slice(0));
}

/** Symmetric int8 quantization (for the float32 vs int8 size experiment). */
export function quantizeInt8(v: Float32Array): {q: Int8Array; scale: number} {
  let max = 0;
  for (let i = 0; i < v.length; i++) {
    max = Math.max(max, Math.abs(v[i]));
  }
  const scale = max / 127 || 1;
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) {
    q[i] = Math.round(v[i] / scale);
  }
  return {q, scale};
}

export function dequantizeInt8(q: Int8Array, scale: number): Float32Array {
  const out = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) {
    out[i] = q[i] * scale;
  }
  return out;
}
