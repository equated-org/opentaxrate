# Fortnightly tax rate maintenance

[← Data maintenance](../data.md) · [Sources](sources.md) · [Taxability](taxability.md) · [Benchmark refresh](bench-refresh.md) · Release log: `client/src/lib/data-releases.json`

This is the runbook for the fortnightly maintenance run (`pnpm rates maintain cron`, or run by hand via `maintenance` skill). It updates published rates, geography, and taxability rules in an isolated run database (`opentaxrate_maint_<run>`), verifies invariants and benchmarks, backs up all inputs, and publishes a release only past every gate. It never touches production.

Set the variables in `.agent-skills/maintenance/SKILL.md` first: without `MAINT_RUN` a run that passes midnight UTC loses its database, and without `KEYS_ENV` the bench and the backup stop. Note `pnpm bench cost` before Step 0: the budget covers the fresh check too.

Read first: `CLAUDE.md`, `docs/data.md`, `docs/maintenance/sources.md`, `docs/context/refresh.html`, and `artifacts/maintenance/accepted`.

## Schedule and environment

Runs at 07:00 server time on alternate Mondays (anchor: Unix day `20808`, Dec 21, 2026):

```cron
0 7 * * 1 [ "$(( ($(date -u +\%s) / 86400 - 20808) \% 14 ))" -eq 0 ] && /path/to/opentaxrate/scripts/rates maintain cron
```

Verify the cron Node 22+ / pnpm / npx environment without starting a run:

```bash
env -i HOME="$HOME" PATH=/usr/bin:/bin scripts/rates maintain cron --check
```

Logs go to `artifacts/maintenance/cron-YYYY-MM-DD.log`. Manual runs do not shift the schedule.

## Guardrails

- **Never touch production.** Never run `refresh`, `ingest`, `pull --prod`, or deploy against production without explicit human approval (see `.agent-skills/maintenance/roll-out-release/SKILL.md` for approved rollouts).
- **Isolated workspace only.** Write only to `opentaxrate_maint_<run>` and `artifacts/maintenance/<run>/`, never to the main `opentaxrate` database.
- **Official sources only.** Never take rates from commercial services. When evidence cannot settle a rate, refuse instead of guessing and record the gap.
- **Archive everything read.** File every official download (`pnpm exec tsx src/cli.ts taxability file URL PATH`) or lookup response (`file-answer URL PATH --body-file FILE`). Keep scratch downloads in `artifacts/maintenance/<run>/research/`, not `/tmp`.
- **Budget and failures.** Keep geocoder spend under `MAINT_GEOCODE_BUDGET` (default `$2`). Stop and investigate any failing stage; record it in `log.txt`.

## Step 0: Refresh the benchmark

Follow [bench-refresh.md](bench-refresh.md): run the 14-day fresh address check (and the quarterly full redraw when `next_due` has passed). Score the fresh set against this run's database in Step 4.

## Step 1: Check for new rates and sources

1. Check what the newest release holds via `pnpm rates status` and the previous run's `check.tsv`.
2. Go through [`feeds.json`](sources.md#watch-list): open every entry that is due, update its `edition` and `checked`, and list the ones whose `loaded` edition is older.
3. Search official agency notices for local rate changes taking effect in the next two quarters (future rows belong in data as soon as published).
4. Record any new or dropped source in [sources.md](sources.md#adding-a-source).

## Step 2: Prepare, update, and check

```bash
pnpm rates maintain prepare              # restore and migrate newest release into opentaxrate_maint_<run>
pnpm rates maintain update               # refresh rates, polygons, boundaries, and rules (or pass states, e.g. TX MO)
pnpm rates maintain check                # run invariants and diff against baseline (check.txt, check.tsv)
```

- `update` takes up to two hours (Alaska and Colorado are asked one batch at a time). A quiet log isn't a hang: run it in the background.
- `check` fails on any invariant (missing state rate, inverted dates, overlapping outline editions, invalid geometry, implausible rate). Fix the root cause.
- Review `check.txt` (by state) and `check.tsv` (every general, class, separate, interstate, and announced rate change). Every changed rate in force today must trace to an official source from Step 1. Stop on unexplained shifts.
- Settle every `ending` line in `check.txt`: a rate that stops within 60 days with nothing after it either truly expires, or the loader missed what comes next and the place's tax will vanish from the answer that day. Read the source.
- `FAIL CA: only N of M tax areas have a rate 21 days from now` means California's next quarter isn't in. CDTFA's history layer and its rate list (`SalesTaxRates<M>-1-<YY>.xlsx`) come out weeks before the quarter; run `maintain update CA` and read its `held` lines. Never wait for the quarter to start.
- The last run before January 1, April 1, July 1 and October 1 must load every state's next-quarter edition and reach production before that day. If the fortnightly date falls less than a week before it, or after it, run early.
- `FAIL XX: no ZIP range names a special district` means the state's boundary file dropped them. Compare the file with the one before it, add the bad edition and its stand-in to `FAULTY_EDITIONS` (`src/ingest/downloads.ts`), refresh the state, and tell the state.
- Rules quoting Colorado's product answers carry the state's own `endedAt`. Ask the service for the day after it, and compare, before that day comes.
- A new city or district needs product rules as well as a rate: without them, groceries and other exempt products are refused there.

## Step 3: Review and check taxability rules

Follow [taxability.md](taxability.md):

1. Run `pnpm rates maintain taxability` to refetch all cited and watched pages (`artifacts/maintenance/<run>/taxability/sources.txt`).
2. Review every changed page, missing quote and blocked fetch, and update `watch.json`. List any left unreviewed in the report.
3. Advance discovery by one unit, even when nothing changed: "Every run" in `.agent-skills/maintenance/autodiscover-product-rules/SKILL.md`.
4. Update affected rules and dated separate rates in `taxes.json`: run one `.agent-skills/maintenance/update-product-rules/SKILL.md` cycle on the states, places or products that changed and on what discovery found. An unattended run may propose new product codes or sale facts in its report but never add them.
5. Run `pnpm rates maintain taxability-check` (it compares the rules with `policy-before`, which step 1 saves, so a rates-only follow-up run needs step 1 or that copy too; it includes the audit and `pnpm bench regions`), then `pnpm rates maintain check` again, so separate-tax changes are compared too. If a gate fails, keep the draft in `artifacts/` and restore `policy-before`.
6. On pass, rebuild the public index with `pnpm taxability:index`.

If nothing changed across rates, geography, or taxability, skip the release: write the report, commit `docs/maintenance/feeds.json`, run `pnpm rates backup` so new discovery records leave this computer, and stop.

## Step 4: Verify gates or ask approval

Run the benchmark and local evidence check:

```bash
KEYS_ENV=path/to/keys.env pnpm rates maintain bench
pnpm rates maintain evidence
```

An unattended run (`MAINT_AUTO_PUBLISH=yes`) publishes only if **every gate** holds; otherwise it stops and leaves a report for a human:

- `maintain check` passed with zero failed invariants.
- `maintain evidence` passed on the current rules (every citation, watched page, and case source has a matching copy, quote, and highlight mark).
- `maintain bench` shows no `REGRESSION` against `artifacts/maintenance/accepted` and geocoder spend is under budget.
- Every changed rate in force today traces to an official publication from Step 1.
- No unreviewed code changes are included (policy data changes must pass `maintain taxability-check`).

Write `artifacts/maintenance/<run>/report.md` (new sources, invariants, rate diff examples, taxability decision counts, bench delta, spend, blockers) and `notes.md` (short release bullets). In an attended run, stop here and wait for explicit approval.

## Step 5: Publish, verify public citations, and accept

```bash
MAINT_APPROVED=yes pnpm rates maintain publish data-<run>   # or MAINT_AUTO_PUBLISH=yes unattended
pnpm rates maintain evidence --public-citations
pnpm rates maintain accept                                   # only after public citations pass
```

1. **Backup and release:** `publish` runs `pnpm rates backup` first (backing up private restic tags `sources`, `policy`, `research`, `bench` and uploading public evidence + PDF/page views — see [Evidence](../data.md#evidence)), then publishes the GitHub Release using `notes.md`.
2. **Verify public citations** (`#verify-public-citations`):

### Verify public citations

Run `pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations` after every release or standalone evidence upload. Record **check 13** (public copies available) and **check 15** (public text views and `#q-…` highlight anchors present) in the run report, reporting missing copies separately from missing highlights.

If the public site serves a stale cache, wait 5 minutes and retry. If gaps persist, inspect the upload log, fix the cause, re-sync with `pnpm exec tsx src/cli.ts evidence`, and recheck. Do not republish the release or run `maintain accept` until resolved.

3. **Record and deploy site:** Prepend the release (tag, ISO date, URL, dump filename/size from `gh release view TAG --json url,publishedAt,assets`, and bullets) to `client/src/lib/data-releases.json`. `maintain accept` has already written the landing page's accuracy figures (`client/src/lib/development-benchmark.json`): check them against `bench.txt`. Commit only those two files, `docs/maintenance/feeds.json` and verified public catalog changes (never `artifacts/` or `data/`). Run `pnpm typecheck`, relevant `pnpm test`, and `pnpm --dir client check`, push to `main`, and deploy the site with `scripts/deploy-site.sh`.
4. **Live examples:** Run `pnpm --dir client showcase --check` and include any failure in the report (do not edit examples unattended).
5. **Production rollout (human-approved only):** Follow `.agent-skills/maintenance/roll-out-release/SKILL.md` (pre-flight private-table counts and API checks → `scripts/deploy.sh` if migrations changed → `pnpm rates pull data-<run> --prod` → post-flight checks → `pnpm rates maintain drop`).

End every run with a short summary: new editions found, checks and bench results, taxability updates, backup snapshots, release/site status, anything waiting for approval, and any failures.
