import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { T } from './config.js';
import { createStore } from './store.js';

const MAX_INFLIGHT = 6; // batches in flight per worker (backpressure)

// Streams the CSV in chunks (never loads the file), routes each row to the worker that owns its cell
// (cell index % workers) so dedup/ordering state is never shared between workers.
export async function runPipeline(csvPath, cells, scales, workers = 4) {
  const t0 = performance.now();
  const ws = [];
  const inflight = new Array(workers).fill(0);
  let wake = null;
  const results = [];
  for (let w = 0; w < workers; w++) {
    const worker = new Worker(new URL('./worker.js', import.meta.url), {
      workerData: { cellIds: cells.map((c) => c.id), scales, id: w, workers },
    });
    worker.on('message', (m) => {
      if (m.type === 'ack') { inflight[w]--; if (wake) { const f = wake; wake = null; f(); } }
      else if (m.type === 'result') results[w] = m;
    });
    ws.push(worker);
  }
  let header = null, tail = '', rowsRead = 0;
  const send = async (text) => {
    for (let w = 0; w < workers; w++) while (inflight[w] >= MAX_INFLIGHT) await new Promise((r) => (wake = r));
    for (let w = 0; w < workers; w++) { inflight[w]++; ws[w].postMessage({ type: 'chunk', text }); }
  };
  // The main thread only reads and cuts the file at line boundaries (no per-row work),
  // so the file is streamed, never loaded whole, and parsing is what runs in parallel.
  const stream = fs.createReadStream(csvPath, { encoding: 'utf8', highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    let text = tail + chunk;
    if (header === null) { const nl = text.indexOf('\n'); header = text.slice(0, nl); text = text.slice(nl + 1); }
    const cut = text.lastIndexOf('\n');
    if (cut < 0) { tail = text; continue; }
    tail = text.slice(cut + 1);
    const body = text.slice(0, cut + 1);
    for (let k = body.indexOf('\n'); k >= 0; k = body.indexOf('\n', k + 1)) rowsRead++;
    await send(body);
  }
  if (tail.trim()) { rowsRead++; await send(tail + '\n'); }
  for (let w = 0; w < workers; w++) ws[w].postMessage({ type: 'done' });
  while (results.filter(Boolean).length < workers) await new Promise((r) => setTimeout(r, 2));
  await Promise.all(ws.map((x) => x.terminate()));

  // merge: each worker owns disjoint cells
  const store = createStore(cells.length);
  const stats = { rowsIn: 0, malformed: 0, unknownCell: 0, newRows: 0, replaced: 0, dropped: 0 };
  for (const r of results) {
    for (const k of Object.keys(stats)) stats[k] += r.stats[k];
    for (let ci = 0; ci < cells.length; ci++) {
      if (!r.owned[ci]) continue;
      const lo = ci * T, hi = lo + T;
      for (const f of ['seq', 'avail', 'dl', 'prb', 'rrc', 'att', 'drop']) store[f].set(r.store[f].subarray(lo, hi), lo);
    }
  }
  const seconds = (performance.now() - t0) / 1000;
  return { store, stats, rowsRead, seconds, rowsPerSec: Math.round(rowsRead / seconds), workers };
}
