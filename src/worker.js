import { parentPort, workerData } from 'node:worker_threads';
import { createStore, parseRow, ingestRow } from './store.js';

// Each worker receives every raw chunk but only PARSES rows of cells it owns (cell index % workers === id).
const { cellIds, scales, id, workers } = workerData;
const idx = new Map(cellIds.map((c, i) => [c, i]));
const store = createStore(cellIds.length);
const owned = new Uint8Array(cellIds.length);
const stats = { rowsIn: 0, malformed: 0, unknownCell: 0, newRows: 0, replaced: 0, dropped: 0 };

parentPort.on('message', (m) => {
  if (m.type === 'chunk') {
    const lines = m.text.split('\n');
    for (let line of lines) {
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line) continue;
      const b = line.indexOf(',', line.indexOf(',') + 1);
      const ci = idx.get(line.slice(b + 1, line.indexOf(',', b + 1)));
      if (ci === undefined) { if (id !== 0) continue; stats.rowsIn++; stats.unknownCell++; continue; }
      if (ci % workers !== id) continue;
      stats.rowsIn++;
      const row = parseRow(line);
      if (!row) { stats.malformed++; continue; }
      owned[ci] = 1;
      const r = ingestRow(store, ci, row, scales[ci]);
      if (r === 'new') stats.newRows++; else if (r === 'replaced') stats.replaced++; else stats.dropped++;
    }
    parentPort.postMessage({ type: 'ack' });
  } else if (m.type === 'done') {
    parentPort.postMessage({ type: 'result', stats, owned, store },
      [owned.buffer, store.seq.buffer, store.avail.buffer, store.dl.buffer, store.prb.buffer,
       store.rrc.buffer, store.att.buffer, store.drop.buffer]);
  }
});
