import { T, FEED_START_MS, INTERVAL_MS } from './config.js';

// Compact per-cell x per-interval state. Size depends on cells*intervals, never on rows in the file.
export function createStore(n) {
  const size = n * T;
  return {
    n,
    seq: new Int32Array(size),                 // 0 = no reading
    avail: new Int16Array(size).fill(-1),      // -1 = missing row
    dl: new Float64Array(size),
    prb: new Float32Array(size).fill(NaN),     // NaN = empty value (R7)
    rrc: new Int32Array(size),
    att: new Int32Array(size),
    drop: new Int32Array(size),
  };
}

export function parseRow(line) {
  const p = line.split(',');
  if (p.length < 9) return null;
  const seq = +p[0];
  const t = Date.parse(p[1]);
  const i = (t - FEED_START_MS) / INTERVAL_MS;
  if (!Number.isInteger(seq) || seq <= 0 || !Number.isInteger(i) || i < 0 || i >= T) return null;
  return {
    seq, i, cell: p[2], dl: +p[3],
    prb: p[4] === '' ? NaN : +p[4],
    rrc: +p[5], drop: +p[6], att: +p[7], avail: +p[8],
  };
}

// R1: one reading per cell per interval, highest ingest_seq wins.
// returns 'new' | 'replaced' | 'dropped'
export function ingestRow(store, ci, row, prbScale) {
  const k = ci * T + row.i;
  const old = store.seq[k];
  if (old !== 0 && row.seq <= old) return 'dropped';
  store.seq[k] = row.seq;
  store.avail[k] = row.avail;
  store.dl[k] = row.dl;
  store.prb[k] = Number.isNaN(row.prb) ? NaN : row.prb * prbScale;
  store.rrc[k] = row.rrc;
  store.att[k] = row.att;
  store.drop[k] = row.drop;
  return old === 0 ? 'new' : 'replaced';
}
