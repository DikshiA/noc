import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCells, loadWindows } from './csv.js';
import { loadSnapshot } from './state.js';
import { analyse, answersOf } from './analysis.js';
import { heatmapRows } from './detect.js';
import { reply } from './reply.js';
import { MIN_DOWN_RUN_BEFORE, MIN_DOWN_RUN_AFTER, PRB_SCALE, T } from './config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cells = loadCells(path.join(root, 'data/cells.csv'));
const windows = loadWindows(path.join(root, 'data/maintenance.csv'));

function stage(file, minRun) {
  const p = path.join(root, 'state', file);
  if (!fs.existsSync(p)) return null;
  const { store, meta } = loadSnapshot(p);
  const a = analyse(store, cells, windows, minRun);
  return { store, meta, a, heat: heatmapRows(store, cells, a.incidents, a.sleepers) };
}
const stages = { before: stage('snapshot.json', MIN_DOWN_RUN_BEFORE), after: stage('snapshot.after.json', MIN_DOWN_RUN_AFTER) };
if (!stages.before) { console.error('No state yet. Run: npm run ingest'); process.exit(1); }
const pick = (q) => (q === 'before' ? stages.before : stages.after || stages.before);

const strip = (i) => ({ id: i.id, site: i.site, cells: i.cells, start: i.start, end: i.end, startTs: i.startTs, endTs: i.endTs,
  intervals: i.intervals, planned: i.planned, ticket: i.ticket, activity: i.activity,
  why: i.planned ? `Fully inside approved window ${i.ticket} (${i.activity}) for ${i.site}.` : `${i.cells.length} cell(s) on ${i.site} reported avail_sec = 0 for ${i.intervals} intervals in a row with no approved window covering it.` });

const routes = {
  '/api/overview': (s) => {
    const a = s.a; const inc = a.incidents;
    const worst = [...a.unplanned].sort((x, y) => y.cells.length * y.intervals - x.cells.length * x.intervals).slice(0, 3).map(strip);
    return { stage: s === stages.before ? 'before' : 'after', minDownRun: a.minRun, answers: answersOf(a),
      incidents: { total: inc.length, planned: inc.length - a.unplanned.length, unplanned: a.unplanned.length },
      worst, cellCount: cells.length, intervals: T, feedStart: '2026-12-07T00:00:00Z' };
  },
  '/api/incidents': (s) => ({ incidents: s.a.incidents.map(strip) }),
  '/api/sleeping': (s) => ({ sleeping: s.a.sleepers }),
  '/api/quality': (s) => {
    const m = s.meta.stats || {};
    return { ledger: { ...m, duplicatesResolved: (m.replaced || 0) + (m.dropped || 0), lateRows: s.meta.late || null },
      prbScaleByVendor: PRB_SCALE, note: 'Data dictionary says BRAVO sends a 0..1 ratio; the data shows CHARLIE does. CHARLIE is scaled x100.' };
  },
  '/api/heatmap': (s) => ({ cells: cells.map((c) => ({ id: c.id, site: c.site, vendor: c.vendor })), rows: s.heat, legend: ['up', 'missing', 'short down (not an incident)', 'unplanned incident', 'planned incident', 'sleeping', 'decommissioned'] }),
};

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(reply(obj))); };
  try {
    if (u.pathname.startsWith('/api/')) {
      const h = routes[u.pathname];
      if (!h) return send(404, { error: 'not found' });
      return send(200, h(pick(u.searchParams.get('stage'))));
    }
    const file = path.join(root, 'web', u.pathname === '/' ? 'index.html' : u.pathname);
    if (!file.startsWith(path.join(root, 'web')) || !fs.existsSync(file)) return send(404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  } catch (e) { send(500, { error: String(e.message || e) }); }
});
const port = +process.env.PORT || 3000;
server.listen(port, () => console.log(`Console on http://localhost:${port}`));
