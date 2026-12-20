---
name: jurisdiction-coverage
description: Audit and close local tax coverage gaps by jurisdiction, product, and date using official sources and independent cases.
---

# Jurisdiction and product coverage

Work from the repository root. All file paths below are relative to the repository root.
Read `docs/maintenance/taxability.md#check-local-coverage` and `docs/benchmarks.md#cities-and-products` for archive and scoring details. Publication and releases stay with `../maintenance/SKILL.md`.

## Step 1: Choose scope and baseline

Default to fixing gaps locally. Stop early if asked for an audit-only inventory or research-only pass.

1. Record the target geography, product catalog version, effective date (`day`), and sale scenarios. Create an ignored run directory under `artifacts/taxability/research/` (or the active maintenance run).
2. **Keep evaluation writing blind:** if writing independent cases, complete Step 4 **before** opening engine rules, gap reports, or scores. If you already saw engine data for a slice, export a neutral target CSV (jurisdiction ID, product, scenario, date — no answers or scores) and label cases in a fresh context.
3. Before editing any engine data, snapshot `artifacts/taxability/rules` to `$run/policy-before`, use an isolated local database, and take a `../benchmark/SKILL.md` baseline on the unchanged dev set.

## Step 2: Inventory gaps

1. Enumerate applicable states, counties, municipalities, unincorporated areas, and districts from official lists and dated boundaries, including entities with no local rate row.
2. Refresh gap reports against the local run database (`DATABASE_URL`, `day`, `run` set):

```sh
mkdir -p "${run:?choose an output directory}"
pnpm exec tsx scripts/taxability/tax-gaps.mts "$run/taxes.json" --date "${day:?YYYY-MM-DD}"
pnpm exec tsx scripts/taxability/check-code-coverage.mts --date "$day" --report \
  --out "$run/coverage" --population artifacts/taxability/research/coverage/inputs/sub-est2024.csv
```

3. Inspect `$run/coverage/`:
   - Missing products or local profiles: `matrix.json`, `gaps.json`, `local-profile-gaps.json`
   - Own-base jurisdictions: `home-rule.json`, `targets-cities/`
   - Separate taxes needing area, rate, or rule: `separate.json`
   - Research vs. case mismatches: `evaluation.json`

## Step 3: Research and archive official sources

1. State the exact missing question first (e.g. "Does this county hotel tax apply inside this city on this date?"). Check `docs/maintenance/sources.md`, `artifacts/taxability/rules/watch.json`, and existing archives first.
2. Search official government domains for statutes, ordinances, rate tables, filing instructions, returns, district maps, and opt-in schedules. Statewide rules cover localities only with dated legal authority or a complete exception register (`local-base-research.json`). Absence from a list never proves exemption or 0%.
3. Use Aside (`aside host list`, `aside guide repl`) to inspect interactive agency pages and list candidate forms:

```sh
aside repl --host "$host" "var p = await openTab($(node -p 'JSON.stringify(process.argv[1])' "$url"))
try {
  console.log(p.url(), await p.title())
  console.log(await p.evaluate(() => Array.from(document.links)
    .filter(a => /tax|fee|return|ordinance|district|exempt|rate|form/i.test(a.innerText))
    .map(a => [a.innerText, a.href])))
} finally { await closeTab(p) }"
```

4. Archive every official page read (including inconclusive evidence) following `docs/maintenance/taxability.md#step-1-fetch`. Prefer raw bytes; use `--via browser` with the dated header line only when automated fetches are blocked. Leave CAPTCHA/anti-bot challenges unresolved.

```sh
pnpm exec tsx src/cli.ts taxability file "$url" "$download"
pnpm exec tsx src/cli.ts taxability file "$url" "$transcription" --via browser
```

5. Record original URL, edition, exact quote, capture date, and SHA-256 from `artifacts/evidence/raw/manifest.jsonl`. Add new recurring indexes/schedules to `watch.json` and `docs/maintenance/sources.md`.

## Step 4: Build independent cases (blind context)

Never let rule researchers inspect `evals*`, `city-eval/statements/`, or `city-eval/places/`. Preserve existing IDs and private eval splits.

1. In a blind context using only neutral targets and official sources, write source statements and place entries with exact quotes, dates, sale text, explicit facts, and expected components (totals only when every part is established).
2. Validate quotes and compile into a fresh candidate directory (never hand-edit compiled cases or infer expectations from engine output):

```sh
city=artifacts/taxability/research/city-eval
pnpm exec tsx "$city/check.mts" "$state"
python3 -I "$city/compile.py" "$city/addresses/placed.csv" "$city/addresses/found-placed.csv" \
  "$run/candidate" --dev-only --date "$day"
```

## Step 5: Repair in batches and verify

Group gaps by controlling source, prioritizing potential wrong answers, then missing answers, then untested coverage.

| Finding | Action |
| --- | --- |
| Researched without case | Add an independent cited case (both outcomes + omitted fact for conditionals). |
| Missing rule / treatment | Add dated cited rule in state JSON; verify valid inheritance before adding narrower rules. |
| Missing tax or area | Add definition, dated area links/exclusions, and custom GeoJSON if needed; run `pnpm taxability:geo`. |
| Missing rate | Add dated rate in `taxes.json` (or fix class-rate ingest); never plug a gap with 0% or general rate. |
| Missing condition / citation | Encode `resolve` facts/choices and attach exact archived quote and URL. |

Keep genuinely ambiguous or unmapped items as explicit questions or refusals with the missing proposition recorded.

### Verification checklist
1. Validate policy and reload locally:
   - `pnpm exec tsx scripts/taxability/check-tax-decisions.mts`
   - `pnpm exec tsx src/cli.ts taxability verify --since "$run/policy-before"`
   - Reload changed data locally and run relevant `pnpm test` and `pnpm typecheck` for code edits.
2. Benchmark and compare by case ID against baseline:
   - `pnpm bench cities "$cases" "$run/after" --rates "$run/after/rates.json"` (score candidate cases separately).
   - Investigate any new wrong answer even if totals improve.
3. Re-run both Step 2 inventory commands into a fresh directory (passing `--cases "$run/candidate/cases-dev"` for new cases) and verify answers and citations for each repair.
4. Report before/fixed/pending/blocked counts by gap type, sources with evidence links, changed files, score deltas, and unchecked areas. In a prepared maintenance run, finish through `docs/maintenance/taxability.md#step-4-verify-and-gate`.
