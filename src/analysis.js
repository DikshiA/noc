import { buildAggregates, totals, findIncidents, findSleeping, heatmapRows } from './detect.js';

export function analyse(store, cells, windows, minRun) {
  const agg = buildAggregates(store);
  const t = totals(agg);
  const incidents = findIncidents(store, cells, windows, minRun);
  const sleepers = findSleeping(store, cells, agg, windows);
  const unplanned = incidents.filter((i) => !i.planned);
  return { agg, totals: t, incidents, unplanned, sleepers, minRun };
}
export const answersOf = (a) => ({
  clean_readings: a.totals.clean,
  total_traffic_gb: +a.totals.trafficGB.toFixed(2),
  unplanned_incidents: a.unplanned.length,
  mean_prb_pct: +a.totals.meanPrb.toFixed(2),
  sleeping_cells: a.sleepers.map((s) => s.cell),
});
