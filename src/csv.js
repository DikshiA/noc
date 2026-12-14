import fs from 'node:fs';
import { IST_OFFSET_MS } from './config.js';

export function readSmallCsv(path) {
  const [head, ...lines] = fs.readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean);
  const cols = head.split(',');
  return lines.map((l) => {
    const p = l.split(',');
    const o = {};
    cols.forEach((c, i) => (o[c] = p[i] ?? ''));
    return o;
  });
}
export function loadCells(path) {
  const rows = readSmallCsv(path);
  return rows.map((r) => ({
    id: r.cell_id, site: r.site_id, cluster: r.cluster, vendor: r.vendor, band: r.band_mhz,
    status: r.status, decommissionedAt: r.decommissioned_at ? Date.parse(r.decommissioned_at) : null,
  }));
}
// "2026-12-08 01:30" in India time -> UTC ms
export function istToUtcMs(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s.trim());
  if (!m) throw new Error('bad IST time ' + s);
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - IST_OFFSET_MS;
}
export function loadWindows(path) {
  const bySite = new Map();
  for (const r of readSmallCsv(path)) {
    const w = { ticket: r.ticket, site: r.site_id, activity: r.activity,
      startMs: istToUtcMs(r.start_ist), endMs: istToUtcMs(r.end_ist) };
    if (!bySite.has(w.site)) bySite.set(w.site, []);
    bySite.get(w.site).push(w);
  }
  return bySite;
}
