---
name: maintenance
description: Run fortnightly tax data maintenance, audit or sync the public evidence archive, or roll out an approved data release.
---

# OpenTaxRate maintenance

Work from the repository root. All file paths below are relative to the repository root. Never modify production without explicit human approval.

Choose the workflow that matches the request and follow its labeled steps in order.

## Workflow A: Fortnightly data maintenance

Full runbook: `docs/maintenance/cron.md`. Rules and watch list: `docs/maintenance/sources.md`, `docs/maintenance/taxability.md`.

### Step 0: Refresh benchmark
Follow `docs/maintenance/bench-refresh.md` (14-day fresh address check; quarterly full redraw when due).

### Step 1: Check for new rates and sources
1. Inspect the newest release with `pnpm rates status` and the previous run's `check.tsv`.
2. Check recurring publications in `docs/maintenance/sources.md` (Streamlined, MO, TX, CO/AK, MN, WA, CA, monthly adapters, hand-kept tables, Canada, product code lists) and search for upcoming local rate changes.
3. File every official page read into the archive (`pnpm exec tsx src/cli.ts taxability file URL PATH`, or `file-answer` for POST/query lookups).

### Step 2: Prepare, update, and check
1. Run `pnpm rates maintain prepare` (restores and migrates the newest release into `opentaxrate_maint_<run>`).
2. Run `pnpm rates maintain update` (or pass changed states, e.g. `TX MO`).
3. Run `pnpm rates maintain check` and inspect `artifacts/maintenance/<run>/check.txt` and `check.tsv`. Stop on any failed invariant or unexplained diff.

### Step 3: Review and check taxability rules
Follow `docs/maintenance/taxability.md`:
1. Run `pnpm rates maintain taxability` to refetch cited and watched pages.
2. Inspect `sources.txt` (`CHANGED`, `QUOTE GONE`, `BLOCKED`) and update affected rules and dated separate rates in `taxes.json`.
3. If a source change reveals a missing district, rate, or local rule, use `../jurisdiction-coverage/SKILL.md` for the affected slice.
4. Run `pnpm rates maintain taxability-check` and `pnpm taxability:audit` against the run database. If a gate fails, keep the draft in `artifacts/` and restore `policy-before`.
5. On pass, rebuild the public index with `pnpm taxability:index`.

### Step 4: Benchmark and verify release gates
1. Run `KEYS_ENV=<path> pnpm rates maintain bench`.
2. Run `pnpm exec tsx scripts/evidence/check-evidence.mts`.
3. Verify every gate in `docs/maintenance/cron.md#step-4-verify-gates-or-ask-approval`: invariants pass, evidence passes, no `REGRESSION`, spend under budget, every rate change explained, no unreviewed code changes.
4. Write `artifacts/maintenance/<run>/report.md` and `notes.md`. In an attended run, stop and wait for explicit approval.

### Step 5: Publish, verify public citations, and accept
1. Run `MAINT_APPROVED=yes pnpm rates maintain publish data-<run>` (or `MAINT_AUTO_PUBLISH=yes` unattended). This backs up all private restic tags and uploads public evidence first.
2. Run `pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations` and record checks 13 and 15 (report missing copies separately from missing highlights).
3. Only after public citations pass, run `pnpm rates maintain accept`.
4. Add the release entry to `client/src/lib/data-releases.json`, verify `pnpm typecheck` and `pnpm --dir client check`, push to `main`, and deploy the site with `scripts/deploy-site.sh`.

## Workflow B: Evidence-only audit or sync

Keep scope limited to the evidence archive (`docs/data.md#evidence`).

### Step 1: Check local integrity
1. Run `pnpm exec tsx scripts/evidence/check-evidence.mts`.
2. Run `pnpm taxability:audit` against the target database. If a quote fails, inspect the captured edition and exact row before editing; preserve the original capture.

### Step 2: Sync archive (only if authorized)
Run `pnpm exec tsx src/cli.ts evidence` with configured R2 credentials. (Skip this step for a read-only audit.)

### Step 3: Verify live copies and highlights
Run `pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations`. Report missing copies (check 13) separately from missing highlights (check 15).

## Workflow C: Production release rollout (approved only)

Run Step 1 before touching production and again in Step 4 after restart. Compare before/after results in the run report.

### Step 1: Pre-flight checks
1. **Private tables:** In a read-only SQL transaction on production, record `count(*)` for every table in `EMPTY_TABLES` in `scripts/rates`. Save only table names and counts in the private run directory.
2. **API compatibility:** Run `pnpm --dir client showcase --check` and verify this existing product lookup still returns HTTP 200 with legacy fields:

```bash
set -o pipefail
curl -fsS --max-time 30 -w '\n%{http_code}' 'https://api.opentaxrate.com/v1/rate?state=OH&street=90+W+Broad+St&city=Columbus&zip=43215&code=food.water' |
  jq -se 'length == 2 and .[1] == 200 and (.[0] |
    (.rate | type == "number") and (.parts | type == "array") and
    (.taxability["food.water"] | has("rate") and (.treatment | type == "string") and (.taxes | type == "array")))'
```

### Step 2: Deploy code (if migrations changed)
Check `pnpm rates status`. If the release has newer migrations than production, run `scripts/deploy.sh` first.

### Step 3: Pull release
Run `pnpm rates pull <TAG> --prod`. Never use `install` on an existing production database, and never clear request history to refresh a cache.

### Step 4: Post-flight checks and cleanup
1. Re-run both checks from Step 1. Investigate any missing table or unexplained drop in private-table counts before declaring success.
2. Once production serves the release, drop the local run database with `pnpm rates maintain drop`.
