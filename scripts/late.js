import fs from 'node:fs';
import { loadCells, loadWindows } from '../src/csv.js';
import { loadSnapshot, saveSnapshot } from '../src/state.js';
import { parseRow, ingestRow } from '../src/store.js';
import { cellAggregate, buildAggregates, totals, findIncidents } from '../src/detect.js';
import { MIN_DOWN_RUN_BEFORE, MIN_DOWN_RUN_AFTER, PRB_SCALE, T } from '../src/config.js';

const cells = loadCells('data/cells.csv');
const windows = loadWindows('data/maintenance.csv');
const idx = new Map(cells.map((c, i) => [c.id, i]));
const { store, meta } = loadSnapshot('state/snapshot.json');
const agg = buildAggregates(store); // from the snapshot, NOT from the 277k-row feed
const before = totals(agg);
const incBefore = findIncidents(store, cells, windows, MIN_DOWN_RUN_BEFORE).filter((i) => !i.planned).length;

const lines = fs.readFileSync('data/kpi_late.csv', 'utf8').split(/\r?\n/).filter(Boolean).slice(1);
const dirty = new Set();
const c = { rows: 0, filledGap: 0, replaced: 0, dropped: 0, bad: 0 };
for (const line of lines) {
  const row = parseRow(line);
  const ci = row ? idx.get(row.cell) : undefined;
  if (!row || ci === undefined) { c.bad++; continue; }
  c.rows++;
  const r = ingestRow(store, ci, row, PRB_SCALE[cells[ci].vendor] ?? 1);   // R1 still applies
  if (r === 'new') c.filledGap++; else if (r === 'replaced') c.replaced++; else c.dropped++;
  if (r !== 'dropped') dirty.add(ci);
}
// incremental: only touched cells are recomputed (R3 depends on neighbours in time, so a whole cell is redone)
for (const ci of dirty) agg.per[ci] = cellAggregate(store, ci, agg.vol.subarray(ci * T, (ci + 1) * T));
const after = totals(agg);
const inc3 = findIncidents(store, cells, windows, MIN_DOWN_RUN_AFTER);
const unplanned3 = inc3.filter((i) => !i.planned);
const inc2late = findIncidents(store, cells, windows, MIN_DOWN_RUN_BEFORE).filter((i) => !i.planned).length;
saveSnapshot('state/snapshot.after.json', store, { ...meta, late: c });

console.log('late rows:', c, `| cells recomputed: ${dirty.size} of ${cells.length}`);
console.log(`clean readings ${before.clean} -> ${after.clean}`);
console.log(`traffic GB ${before.trafficGB.toFixed(2)} -> ${after.trafficGB.toFixed(2)}`);
console.log(`unplanned (min run 2, no late) ${incBefore} | (min run 2, with late) ${inc2late} | (min run 3, with late) ${unplanned3.length}`);
console.log('\nA6 total traffic after change (GB):', after.trafficGB.toFixed(2));
console.log('A7 unplanned incidents after change:', unplanned3.length);
