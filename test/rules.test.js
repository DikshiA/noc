import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, parseRow, ingestRow } from '../src/store.js';
import { cellVolumes, findIncidents } from '../src/detect.js';
import { istToUtcMs } from '../src/csv.js';
import { reply } from '../src/reply.js';
import { T, FEED_START_MS, INTERVAL_MS } from '../src/config.js';

const cellsOf = (...ids) => ids.map((id) => ({ id, site: id.split('-')[0] }));
const put = (st, ci, i, o) => ingestRow(st, ci, { seq: o.seq ?? 1, i, cell: 'x', dl: o.dl ?? 0, prb: o.prb ?? NaN, rrc: 0, drop: 0, att: 0, avail: o.avail ?? 300 }, 1);

test('R1: highest ingest_seq wins, regardless of arrival order', () => {
  const st = createStore(1);
  assert.equal(put(st, 0, 5, { seq: 10, dl: 100 }), 'new');
  assert.equal(put(st, 0, 5, { seq: 9, dl: 999 }), 'dropped');
  assert.equal(put(st, 0, 5, { seq: 11, dl: 200 }), 'replaced');
  assert.equal(st.dl[5], 200);
});

test('R3: first reading is zero, delta in time order, restart uses the reading itself', () => {
  const st = createStore(1); const out = new Float64Array(T);
  put(st, 0, 0, { dl: 1000 }); put(st, 0, 1, { dl: 1500 }); put(st, 0, 2, { dl: 200 }); put(st, 0, 3, { dl: 260 });
  assert.equal(cellVolumes(st, 0, out), 500 + 200 + 60);
  assert.deepEqual([out[0], out[1], out[2], out[3]], [0, 500, 200, 60]);
});

test('R3: a late row filling a gap changes neighbours deltas', () => {
  const st = createStore(1); const out = new Float64Array(T);
  put(st, 0, 0, { dl: 100 }); put(st, 0, 2, { dl: 300 });
  assert.equal(cellVolumes(st, 0, out), 200);
  put(st, 0, 1, { seq: 5, dl: 150 });
  assert.equal(cellVolumes(st, 0, out), 200); // total same, but split 50 + 150
  assert.deepEqual([out[1], out[2]], [50, 150]);
});

test('R4/R5: missing row is not down; a single red square is not an incident', () => {
  const st = createStore(1); const cells = cellsOf('S1-1');
  put(st, 0, 0, { avail: 0 }); put(st, 0, 2, { avail: 0 }); // gap at 1 (missing) => two singles
  assert.equal(findIncidents(st, cells, new Map(), 2).length, 0);
  put(st, 0, 1, { avail: 0 }); // now 3 in a row
  assert.equal(findIncidents(st, cells, new Map(), 2).length, 1);
  assert.equal(findIncidents(st, cells, new Map(), 3).length, 1);
  assert.equal(findIncidents(st, cells, new Map(), 4).length, 0);
});

test('R5: overlapping incidents on one site merge; other sites stay separate', () => {
  const st = createStore(3); const cells = cellsOf('S1-1', 'S1-2', 'S2-1');
  for (const i of [10, 11, 12]) put(st, 0, i, { avail: 0 });
  for (const i of [12, 13, 14]) put(st, 1, i, { avail: 0 });
  for (const i of [10, 11, 12]) put(st, 2, i, { avail: 0 });
  const inc = findIncidents(st, cells, new Map(), 2);
  assert.equal(inc.length, 2);
  const s1 = inc.find((x) => x.site === 'S1');
  assert.deepEqual([s1.start, s1.end, s1.cells.length], [10, 14, 2]);
});

test('R6: planned only if fully inside the window (IST converted to UTC)', () => {
  const st = createStore(1); const cells = cellsOf('S1-1');
  for (const i of [100, 101, 102]) put(st, 0, i, { avail: 0 });
  const s = FEED_START_MS + 100 * INTERVAL_MS, e = FEED_START_MS + 103 * INTERVAL_MS;
  const w = (a, b) => new Map([['S1', [{ ticket: 'T', activity: 'x', startMs: a, endMs: b }]]]);
  assert.equal(findIncidents(st, cells, w(s, e), 2)[0].planned, true);
  assert.equal(findIncidents(st, cells, w(s, e - INTERVAL_MS), 2)[0].planned, false);
  assert.equal(findIncidents(st, cells, w(s + INTERVAL_MS, e), 2)[0].planned, false);
});

test('IST to UTC', () => assert.equal(new Date(istToUtcMs('2026-12-08 01:30')).toISOString(), '2026-12-07T20:00:00.000Z'));

test('parseRow rejects off-grid or out-of-range timestamps and keeps empty PRB as NaN', () => {
  assert.equal(parseRow('1,2026-12-07T00:03:00Z,A-1,1,1,1,0,0,300'), null);
  assert.equal(parseRow('1,2026-12-09T00:00:00Z,A-1,1,1,1,0,0,300'), null);
  assert.ok(Number.isNaN(parseRow('1,2026-12-07T00:00:00Z,A-1,1,,1,0,0,300').prb));
});

test('output contract: handover_ref is always present', () => {
  assert.equal(reply({ a: 1 }).handover_ref, 'NOC-8951');
  assert.equal(reply().handover_ref, 'NOC-8951');
});
