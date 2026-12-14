import { T, DAY, INTERVAL_MS, FEED_START_MS, SLEEPING } from './config.js';

export const tsOf = (i) => new Date(FEED_START_MS + i * INTERVAL_MS).toISOString().replace('.000Z', 'Z');

// R3: volume = reading - previous reading (time order); lower reading => restart => volume = reading;
// a cell's first reading counts as zero. Returns the cell's total, fills out[0..T).
export function cellVolumes(store, ci, out) {
  let prev = null, total = 0;
  const base = ci * T;
  for (let i = 0; i < T; i++) {
    out[i] = 0;
    if (store.seq[base + i] === 0) continue;
    const x = store.dl[base + i];
    if (prev !== null) { const v = x < prev ? x : x - prev; out[i] = v; total += v; }
    prev = x;
  }
  return total;
}

// Per-cell aggregates; also the unit that late rows update incrementally.
export function cellAggregate(store, ci, volOut) {
  const base = ci * T;
  let clean = 0, prbSum = 0, prbCnt = 0;
  for (let i = 0; i < T; i++) {
    if (store.seq[base + i] === 0) continue;
    clean++;
    const p = store.prb[base + i];
    if (!Number.isNaN(p)) { prbSum += p; prbCnt++; }
  }
  const volTotal = cellVolumes(store, ci, volOut);
  return { clean, prbSum, prbCnt, volTotal };
}

export function buildAggregates(store) {
  const n = store.n;
  const vol = new Float64Array(n * T);
  const per = new Array(n);
  for (let ci = 0; ci < n; ci++) per[ci] = cellAggregate(store, ci, vol.subarray(ci * T, (ci + 1) * T));
  return { vol, per };
}

export function totals(agg) {
  let clean = 0, traffic = 0, prbSum = 0, prbCnt = 0;
  for (const p of agg.per) { clean += p.clean; traffic += p.volTotal; prbSum += p.prbSum; prbCnt += p.prbCnt; }
  return { clean, trafficGB: traffic / 1e9, meanPrb: prbSum / prbCnt };
}

// R4: down only when a row exists and avail_sec == 0. A missing row is NOT down.
// R5: >= minRun consecutive down intervals for a cell; same-site incidents that overlap in time merge.
// R6: planned only if fully inside an approved window for its site.
export function findIncidents(store, cells, windowsBySite, minRun) {
  const runs = [];
  for (let ci = 0; ci < store.n; ci++) {
    const base = ci * T;
    let s = -1;
    for (let i = 0; i <= T; i++) {
      const down = i < T && store.avail[base + i] === 0;
      if (down && s < 0) s = i;
      if (!down && s >= 0) { if (i - s >= minRun) runs.push({ ci, cell: cells[ci].id, site: cells[ci].site, start: s, end: i - 1 }); s = -1; }
    }
  }
  const bySite = new Map();
  for (const r of runs) { if (!bySite.has(r.site)) bySite.set(r.site, []); bySite.get(r.site).push(r); }
  const incidents = [];
  for (const [site, list] of bySite) {
    list.sort((a, b) => a.start - b.start || a.end - b.end);
    let cur = null;
    for (const r of list) {
      if (cur && r.start <= cur.end) { cur.end = Math.max(cur.end, r.end); cur.runs.push(r); }
      else { if (cur) incidents.push(cur); cur = { site, start: r.start, end: r.end, runs: [r] }; }
    }
    if (cur) incidents.push(cur);
  }
  for (const inc of incidents) {
    const s = FEED_START_MS + inc.start * INTERVAL_MS, e = FEED_START_MS + (inc.end + 1) * INTERVAL_MS;
    const w = (windowsBySite.get(inc.site) || []).find((x) => s >= x.startMs && e <= x.endMs);
    inc.planned = !!w; inc.ticket = w ? w.ticket : null; inc.activity = w ? w.activity : null;
    inc.cells = [...new Set(inc.runs.map((r) => r.cell))];
    inc.intervals = inc.end - inc.start + 1;
    inc.startTs = tsOf(inc.start); inc.endTs = tsOf(inc.end + 1);
  }
  incidents.sort((a, b) => a.start - b.start || a.site.localeCompare(b.site));
  incidents.forEach((x, k) => (x.id = 'INC-' + String(k + 1).padStart(3, '0')));
  return incidents;
}

// Sleeping cell: reports itself available, but serves nobody (no traffic, no users, no call attempts)
// for a sustained run, in slots where the SAME cell had real traffic the day before.
// A cell that is quiet at the same time every day fails the baseline test and is not flagged.
export function findSleeping(store, cells, agg, windowsBySite, p = SLEEPING) {
  const out = [];
  for (let ci = 0; ci < store.n; ci++) {
    const base = ci * T;
    for (let day = 1; day * DAY < T; day++) {
      let run = [];
      const close = () => {
        if (run.length >= p.minRun) {
          const active = run.filter((i) => { const j = i - DAY; return store.seq[base + j] !== 0 && store.rrc[base + j] > 0 && agg.vol[base + j] > 0; }).length;
          const frac = active / run.length;
          if (frac >= p.minBaselineFrac) out.push(describeSleeper(store, cells, agg, windowsBySite, ci, run, frac));
        }
        run = [];
      };
      for (let i = day * DAY; i < (day + 1) * DAY; i++) {
        const k = base + i;
        const idle = store.seq[k] !== 0 && store.avail[k] > 0 && agg.vol[k] === 0 && store.rrc[k] === 0 && store.att[k] === 0;
        if (idle) run.push(i); else close();
      }
      close();
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence);
}

function describeSleeper(store, cells, agg, windowsBySite, ci, run, frac) {
  const base = ci * T, s = run[0], e = run[run.length - 1];
  let expected = 0;
  for (const i of run) expected += agg.vol[base + i - DAY];
  const sibs = cells.map((c, k) => ({ c, k })).filter((x) => x.c.site === cells[ci].site && x.k !== ci);
  let sibNow = 0, sibBefore = 0;
  for (const { k } of sibs) for (const i of run) { sibNow += agg.vol[k * T + i]; sibBefore += agg.vol[k * T + i - DAY]; }
  const sMs = FEED_START_MS + s * INTERVAL_MS, eMs = FEED_START_MS + (e + 1) * INTERVAL_MS;
  const inWindow = (windowsBySite.get(cells[ci].site) || []).some((w) => sMs < w.endMs && eMs > w.startMs);
  const series = (d) => Array.from({ length: DAY }, (_, i) => agg.vol[base + d * DAY + i] / 1e9);
  return {
    cell: cells[ci].id, site: cells[ci].site, vendor: cells[ci].vendor,
    start: s, end: e, startTs: tsOf(s), endTs: tsOf(e + 1), intervals: run.length, hours: +(run.length / 12).toFixed(1),
    baselineActiveFrac: +frac.toFixed(2),
    expectedGB: +(expected / 1e9).toFixed(2), actualGB: 0,
    siblingsTodayVsYesterday: sibBefore > 0 ? +(sibNow / sibBefore).toFixed(2) : null,
    inMaintenanceWindow: inWindow,
    confidence: +(frac * Math.min(1, run.length / 36)).toFixed(2),
    why: `Reported available (avail_sec > 0) but carried 0 bytes, 0 users and 0 call attempts for ${(run.length / 12).toFixed(1)} h, in slots where it carried about ${(expected / 1e9 / run.length).toFixed(2)} GB per 5 min the day before. Sibling cells on ${cells[ci].site} were at ${sibBefore > 0 ? Math.round((sibNow / sibBefore) * 100) : '?'}% of yesterday, so the site is fine and only this cell is silent.`,
    series: { yesterday: series(0), today: series(1) },
  };
}

// 0 up, 1 missing, 2 short down (not an incident), 3 unplanned down, 4 planned down, 5 sleeping, 6 after decommission
export function heatmapRows(store, cells, incidents, sleepers) {
  const rows = [];
  const mark = new Map();
  for (const inc of incidents) for (const r of inc.runs) for (let i = r.start; i <= r.end; i++) mark.set(r.ci * T + i, inc.planned ? 4 : 3);
  for (const sl of sleepers) { const ci = cells.findIndex((c) => c.id === sl.cell); for (let i = sl.start; i <= sl.end; i++) mark.set(ci * T + i, 5); }
  for (let ci = 0; ci < store.n; ci++) {
    let s = '';
    for (let i = 0; i < T; i++) {
      const k = ci * T + i;
      if (mark.has(k)) { s += mark.get(k); continue; }
      if (store.seq[k] === 0) {
        const d = cells[ci].decommissionedAt;
        s += d !== null && FEED_START_MS + i * INTERVAL_MS >= d ? '6' : '1';
      } else s += store.avail[k] === 0 ? '2' : '0';
    }
    rows.push(s);
  }
  return rows;
}
