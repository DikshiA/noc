import { loadCells, loadWindows } from '../src/csv.js';
import { runPipeline } from '../src/pipeline.js';
import { saveSnapshot } from '../src/state.js';
import { analyse, answersOf } from '../src/analysis.js';
import { MIN_DOWN_RUN_BEFORE, PRB_SCALE, T } from '../src/config.js';

const args = process.argv.slice(2);
const wi = args.indexOf('--workers');
const workers = wi >= 0 && Number.isInteger(+args[wi + 1]) && +args[wi + 1] > 0 ? +args[wi + 1] : 4;
const cells = loadCells('data/cells.csv');
const windows = loadWindows('data/maintenance.csv');
const scales = cells.map((c) => PRB_SCALE[c.vendor] ?? 1);

const r = await runPipeline('data/kpi_5min.csv', cells, scales, workers);
console.log(`streamed ${r.rowsRead} rows in ${r.seconds.toFixed(2)}s with ${workers} worker(s) = ${r.rowsPerSec} rows/s`);
console.log('ledger', r.stats);
const maxPrb = {};
cells.forEach((c, ci) => { for (let i = 0; i < T; i++) { const p = r.store.prb[ci * T + i]; if (!Number.isNaN(p) && p > (maxPrb[c.vendor] ?? -1)) maxPrb[c.vendor] = p; } });
console.log('max PRB % per vendor after scaling:', Object.fromEntries(Object.entries(maxPrb).map(([k, v]) => [k, +v.toFixed(2)])));
saveSnapshot('state/snapshot.json', r.store, { stats: r.stats, workers, rowsPerSec: r.rowsPerSec });
const a = analyse(r.store, cells, windows, MIN_DOWN_RUN_BEFORE);
const ans = answersOf(a);
console.log('\nA1 clean readings       :', ans.clean_readings);
console.log('A2 total traffic (GB)   :', ans.total_traffic_gb.toFixed(2));
console.log('A3 unplanned incidents  :', ans.unplanned_incidents, `(all incidents ${a.incidents.length}, planned ${a.incidents.length - a.unplanned.length})`);
console.log('A4 mean PRB (%)         :', ans.mean_prb_pct.toFixed(2));
console.log('A5 sleeping cells       :', ans.sleeping_cells.join(','));
