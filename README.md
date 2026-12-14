RECEIPT: DGP1.eyJ2IjoxLCJyIjoiMjMyMDAxIiwibiI6IkRpa3NoaSBBZGFuaSIsInMiOjE3OTcyMjc3MzE5ODUsImEiOnsiYTEiOiIyNzIwODAiLCJhMiI6IjY0ODQ3Ljc5IiwiYTMiOiIyMSIsImE0IjoiNDIuMDciLCJhNSI6Ik1IOTE2MS0yLE1INTMwNC0zLE1IMTA3OS0yLE1IMzg0OS0yIiwiYTYiOiI2NDg0OS4zOCIsImE3IjoiMTgifSwidCI6eyJhMSI6Wzc3Njg3NDEsNzk3ODI2OV0sImEyIjpbNzk5MzIwOCw3OTkzMjA4XSwiYTMiOls3OTk2NzcwLDc5OTY5NjJdLCJhNCI6WzgwMDU4MDEsODAwNTgwMV0sImE1IjpbODA1NTkzMCw4MDU1OTMwXSwiYTYiOls4MDY1OTc2LDgwNjU5NzZdLCJhNyI6WzgwNjkzNDEsODA3MDAyM119LCJjciI6MzU5MDU0MywiZyI6ODQyNzg1M30.6ms056

# Night shift handover: streaming KPI pipeline and console

Reads `kpi_5min.csv` as a live feed (streamed, never loaded whole), cleans it with several workers, finds incidents and sleeping cells, and serves a console for the next shift. Plain Node.js, **no npm install needed** (Node 20 or newer).

## How to run
1. Put `kpi_5min.csv`, `kpi_late.csv`, `cells.csv`, `maintenance.csv` in `data/` (they are git-ignored).
2. `npm run ingest` streams the feed, writes `state/snapshot.json`, prints **A1 to A5**. Use `-- --workers 4` to set workers.
3. `npm run late` applies the change request (late rows and the 3-interval rule) from the snapshot, without re-reading the feed, and prints **A6 and A7**.
4. `npm start` serves the console at http://localhost:3000 (toggle original feed vs after change request).
5. `npm test` runs 9 rule tests. `npm run bench` measures rows/s with 1, 2 and 4 workers and checks the result is identical for all.

## What I found wrong in the data dictionary
The dictionary says **BRAVO** sends PRB as a 0..1 ratio. The data says it is **CHARLIE**: CHARLIE's `prb_util` never exceeds 0.995, while ALPHA and BRAVO both reach 99.5. I scale CHARLIE x100 (R7: PRB is a percentage). Effect on A4: no scaling gives 33.70, following the dictionary (BRAVO x100) gives 1252.07, correct is 42.07.

## Design
- **Streaming and workers:** the main thread reads 1 MB chunks and cuts them at line boundaries. Every worker gets each chunk but only parses rows of cells it owns (`cell index % workers`), so dedup and ordering state is never shared. Backpressure: at most 6 chunks in flight per worker.
- **State is bounded by cells x intervals (480 x 576), not by rows**, so memory does not grow with the feed.
- **R1** highest `ingest_seq` wins (also for late rows). **R3** per cell in time order after dedup; first reading is 0; a lower reading is a restart. **R4** down means a row exists with `avail_sec` 0, a missing row is never down. **R5** runs of N or more down intervals, then same-site incidents that share an interval merge. **R6** planned only if the whole incident is inside an approved window (IST converted to UTC). **R7** empty PRB left out.
- **Change request without re-reading the feed:** the snapshot holds the clean per-cell state. Late rows go through the same R1 rule, only touched cells are recomputed (29 of 480), totals are adjusted, and incidents are re-derived from the snapshot with the new 3-interval rule. All thresholds are in `src/config.js`.
- **Sleeping cells:** a cell is flagged when it reports `avail_sec > 0` but has 0 bytes, 0 users and 0 call attempts for at least 1 hour, in slots where the same cell was clearly busy the day before (at least 80% of slots). Cells that are quiet at the same time every day (for example the daily night dip) fail that test and are not flagged. Each suspect shows its evidence: expected vs actual volume, and sibling cells on the same site, which were normal, so the fault is the cell itself.
- **Console:** headline numbers, "what broke", a 480-cell x 48 h heatmap (click an incident to highlight it), incident table with reasons, sleeping suspects with yesterday-vs-today charts, and a data-quality ledger.
- **API contract:** every JSON response, including errors and 404s, has `"handover_ref": "NOC-8951"` (one helper, `src/reply.js`, covered by a test).

## Results
| | Original feed | After change request |
|---|---|---|
| Clean readings | 272,080 | 272,149 |
| Traffic (GB) | 64,847.79 | 64,849.38 |
| Unplanned incidents | 21 | 18 |
| Mean PRB (%) | 42.07 | |
| Sleeping cells | MH9161-2, MH5304-3, MH1079-2, MH3849-2 | |

I cross-checked A1 to A7 with a separate Python script written independently of this code, and the numbers agree. The ledger: 277,442 rows streamed, 5,362 duplicates resolved, 92 late rows (69 filled gaps, 23 replaced readings).

## Assumptions
- Incident merging uses a shared interval (touching but not overlapping incidents stay separate); on this data merging touching incidents gives the same counts.
- An approved window does not mean the work happened. A window with no outage inside it changes nothing, and an incident only partly inside a window stays unplanned.
- Sleeping cells are judged day 2 against day 1 of the same cell.

## What I cut
- No map with geography (the data has no coordinates); the heatmap of all cells over time is the map.
- No live websocket replay; the console reads the finished state.
- No persistence beyond the snapshot file.

## Throughput
Measured with `npm run bench` on my laptop (3 runs each, median shown):

| Workers | rows/s (median of 3) |
|---|---|
| 1 | 713,615 |
| 2 | 1,020,889 |
| 4 | 1,062,093 |

4 workers is about 1.5x faster than 1 worker, and the result is identical for 1, 2 and 4 workers (checked by the bench script). The gain flattens after 2 workers because the file is only 18 MB: reading it and starting the workers is a large part of the roughly 0.3 s total run, and reading the file is not parallel.

## AI use
Built with Claude as the AI assistant. I read, ran and tested the code and can explain every module.
