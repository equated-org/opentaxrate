# Benchmark refresh

[← Maintenance](cron.md) · [Benchmarks](../benchmarks.md)

Step 0 of the fortnightly maintenance run ([cron.md](cron.md)). Runs a small fresh address sample every 14 days and redraws the full address benchmark once a quarter. Helper scripts written for a refresh live in `artifacts/bench/refresh/<run>/` (never committed).

Read first: [benchmarks.md](../benchmarks.md), `bench/benchmark.json`, `scripts/tuning/README.md`, and `artifacts/maintenance/bench-refresh.json` (`last_refresh` and `next_due`; if the file is missing, create it with the date in `bench/benchmark.json` and three months later). Reference docs and prior samplers/labellers live in `artifacts/bench/` (`pnpm bench restore` if absent).

## Rules

- **Open address sources only:** USDOT National Address Database, OpenAddresses (`spark-3:/home/winxton/pelias/data/openaddresses` via ssh, copy sampled rows only), OSM extracts, and Mississippi MARIS parcels. Record each row's source and source ID.
- **Official labels only:** use each state's own lookup service or published table, never a commercial tax service. Refuse unsettled cases with the reason. Pace calls to at most 1/sec per host; stop on 403 or 429.
- **Spend and privacy:** stay under `MAINT_GEOCODE_BUDGET`. Commit only `bench/benchmark.json` and docs. Never publish an eval split.

## Fresh check (every 14 days)

### Step 1: Draw addresses
Reuse the samplers in `artifacts/bench/refresh/r4` and `r5`. Sample ~300 new random addresses (~6 per state), deduplicated against all existing sets in `artifacts/bench/pool/sets/`.

### Step 2: Label with official services
Label each address for today's date using official state services and save as `fresh-<run>` (`cases.csv`, `official.jsonl`) in `artifacts/bench/pool/sets/` and `answers/`.

### Step 3: Score against the maintenance database
After Step 2 of `cron.md` updates the run database, run:

```bash
DATABASE_URL=<run-db-url> pnpm bench split fresh-<run> fresh-<run>
```

Write the one-line score to `artifacts/maintenance/<run>/fresh.txt`. `maintain bench` reports it beside the standing sets (informational, not a gate).

## Quarterly redraw

Run when `next_due` in `artifacts/maintenance/bench-refresh.json` has passed:

### Step 1: Draw new splits
Sample ~5,900 dev and ~2,200 eval addresses across all states (weighted by county housing units where NAD is thin), deduplicated against all earlier sets. Name by quarter (`qYYYY-N-dev`, `qYYYY-N-eval`).

### Step 2: Label addresses and boundary points
Label every address as above and re-label boundary points for today as a new set beside the old.

### Step 3: Score old and new splits
Run `pnpm bench split` on each new split (recording geocodes) and score the current release on both old and new benchmarks to separate sample shift from regressions.

### Step 4: Update `bench/benchmark.json`
Point `bench/benchmark.json` at the new splits and date version while keeping older split files for reproducibility.

### Step 5: Publish and back up
Run `pnpm bench publish` (dev splits only) and `pnpm bench backup`. Update `last_refresh` and `next_due` (+3 months) in `artifacts/maintenance/bench-refresh.json`.

### Step 6: Re-baseline the maintenance gate
Update `artifacts/maintenance/accepted` with the new benchmark's scores.

Report the fresh check score, whether a quarterly redraw ran (counts by state: drawn, labelled, refused), geocoder spend, and any failures.
