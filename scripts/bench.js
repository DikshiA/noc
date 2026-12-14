import { loadCells } from '../src/csv.js';
import { runPipeline } from '../src/pipeline.js';
import { PRB_SCALE } from '../src/config.js';
import crypto from 'node:crypto';
const cells = loadCells('data/cells.csv');
const scales = cells.map((c) => PRB_SCALE[c.vendor] ?? 1);
const sig = (s) => crypto.createHash('md5').update(Buffer.from(s.dl.buffer)).update(Buffer.from(s.seq.buffer)).digest('hex');
let ref = null;
for (const w of [1, 2, 4]) {
  const rates = [];
  for (let k = 0; k < 3; k++) {
    const r = await runPipeline('data/kpi_5min.csv', cells, scales, w);
    rates.push(r.rowsPerSec);
    const h = sig(r.store);
    if (ref === null) ref = h; else if (h !== ref) { console.error('MISMATCH: result depends on worker count!'); process.exit(1); }
  }
  console.log(`${w} worker(s): ${rates.join(', ')} rows/s (median ${rates.sort((a, b) => a - b)[1]})`);
}
console.log('Result identical for 1, 2 and 4 workers.');
