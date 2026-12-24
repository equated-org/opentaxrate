---
name: benchmark
description: Measure OpenTaxRate accuracy against official state answers before and after engine, parameter, or data changes.
---

# Benchmarking OpenTaxRate

Work from the repository root. All file paths below are relative to the repository root.
Every benchmark runs through `pnpm bench` (`scripts/bench`). Details: `docs/benchmarks.md` and `scripts/tuning/README.md`.

## Sets

| Set | Command | Measures | Cost |
| --- | --- | --- | --- |
| Dev addresses (~5,300) | `pnpm bench dev NAME [PARAMS]` | Full pipeline: geocoding, ranges, map, refusals | $0 (replayed) |
| Held-out (~2,000) | `pnpm bench eval NAME` | Unseen addresses — run once at the end, never tune on it | $0 |
| History | `pnpm bench history NAME` | Dev addresses on past dates | $0 |
| Boundary (~2,800) | `pnpm bench boundary NAME [PARAMS]` | Outlines, rates, edge rules (no geocoding) | $0 |
| Taxability | `pnpm bench taxability [--files] [--gate]` | Product rules against agency examples | $0 |
| Cities & products | `pnpm bench cities CASES OUT --rates OUT/rates.json` | Address + product statements | $0 |
| All standing sets | `pnpm bench all NAME [PARAMS]` | Dev, history, and boundary | $0 |
| New split | `pnpm bench split SPLIT NAME` | Pipeline on a new sample | ~$1 / 1,000 first run |

`PARAMS` is an `OTR_PARAMS` JSON override, e.g. `'{"breakdownMarginMetres":30}'`.

## Steps

### Step 1: Check setup and baseline
1. Ensure dev sets are present (`pnpm bench fetch` for public dev sets; `pnpm bench restore` for private evals/replays).
2. Record starting geocoder spend with `pnpm bench cost`.
3. Run the baseline on unchanged code/data: `pnpm bench all base` (and `pnpm bench cities` on the unchanged dev cases for product changes).

### Step 2: Apply change and run trial
Prefer tuning a setting in `src/params.ts` over adding new code. Run under a new name:
`pnpm bench all mine '{"setting":value}'`.

### Step 3: Compare results
```bash
pnpm bench compare mine-dev base-dev dev
pnpm bench compare mine-history base-history history
pnpm bench compare mine base boundary
```
Add `LIST=1` to inspect individual misses. For cities and products, compare the same dev case IDs before and after, keeping part-level checks separate from complete answers.

### Step 4: Evaluate gates
1. Keep a change only if **wrong** answers do not rise on any set and **right** answers improve on dev.
2. Confirm any margin change on dev (boundary declines are much higher than normal traffic).
3. Run `pnpm bench eval NAME` once at the end and check `pnpm bench cost` (keep a round under $10).

### Step 5: Record settled result
1. Update the setting's comment in `src/params.ts` with the measured numbers.
2. Send unresolved taxes or missing coverage to `.agent-skills/maintenance/update-product-rules/SKILL.md`.

## Rules

- Run one trial at a time (shared replay files; `trial.sh` locks).
- A wrong rate is worse than a refusal. Always report right, wrong, declined, and the wrong-rate upper bound.
- Disputed official answers go in `scripts/tuning/disputes.json` only with both official sources cited.
- Never commit `artifacts/` or publish an eval split (`pnpm bench export` blocks leaks).
- New sets are drawn via `docs/maintenance/bench-refresh.md`.
