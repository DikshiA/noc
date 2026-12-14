// All tunable rules live here so a change request is a one-line edit.
export const HANDOVER_REF = 'NOC-8951';
export const INTERVAL_MS = 5 * 60 * 1000;
export const T = 576;                                   // 48h of 5-minute intervals
export const FEED_START_MS = Date.UTC(2026, 11, 7, 0, 0, 0); // 2026-12-07 00:00 UTC (data dictionary)
export const DAY = 288;                                  // day 2 starts at interval 288
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const MIN_DOWN_RUN_BEFORE = 2;                    // R5
export const MIN_DOWN_RUN_AFTER = 3;                     // change request
// Data dictionary says BRAVO sends a 0..1 ratio. The DATA says CHARLIE does (see README).
// Scale to a percentage per vendor. `npm run ingest` prints the per-vendor max PRB after scaling (all should be <= 100).
export const PRB_SCALE = { ALPHA: 1, BRAVO: 1, CHARLIE: 100 };
export const SLEEPING = {
  minRun: 12,            // at least 1 hour of silence
  minBaselineFrac: 0.8,  // >=80% of the same slots the day before had real traffic
};
