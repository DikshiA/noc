import fs from 'node:fs';
import { createStore } from './store.js';

const FIELDS = { seq: Int32Array, avail: Int16Array, dl: Float64Array, prb: Float32Array, rrc: Int32Array, att: Int32Array, drop: Int32Array };

export function saveSnapshot(path, store, meta) {
  const o = { meta, n: store.n, arrays: {} };
  for (const f of Object.keys(FIELDS)) o.arrays[f] = Buffer.from(store[f].buffer, store[f].byteOffset, store[f].byteLength).toString('base64');
  fs.mkdirSync(path.replace(/[^/\\]+$/, ''), { recursive: true });
  fs.writeFileSync(path, JSON.stringify(o));
}
export function loadSnapshot(path) {
  const o = JSON.parse(fs.readFileSync(path, 'utf8'));
  const store = createStore(o.n);
  for (const [f, C] of Object.entries(FIELDS)) {
    const b = Buffer.from(o.arrays[f], 'base64');
    store[f] = new C(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  }
  return { store, meta: o.meta };
}
