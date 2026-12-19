---
name: jurisdiction-coverage
description: Close OpenTaxRate coverage gaps by jurisdiction, tax, product and date. Create independent cases, research official sources, repair local tax rules, rates and geography, then benchmark and verify. Use for coverage inventories, targeted official-source research and Aside form searches. Use maintenance for scheduled refreshes and benchmark for scoring.
---

# Jurisdiction and product coverage

Work from the repository root. Read [taxability maintenance](../../docs/maintenance/taxability.md#check-local-coverage) and [city evaluation](../../docs/benchmarks.md#cities-and-products). Use the official-source and archive rules in those notes.

## Choose the scope

**Default to fixing gaps locally.** An explicit inventory or audit stops with findings. Research-only work stops with archived evidence. Respect narrower instructions on files and data. Keep publication and release decisions with [maintenance](../maintenance/SKILL.md).

- For a **repair or audit**, record the requested geography, product catalog version, effective date and sale scenarios. Use the current public codes by default. List held or proposed codes separately when requested. Start with the jurisdiction inventory even if every tested case passed.
- For **targeted research**, follow the missing tax, product, area or disputed citation through the same steps for that slice. Use dev failures to prioritize. Include incomplete answers that passed part checks.
- For **independent evaluation writing**, skip engine reports, rule files, scores and existing gap lists. Derive expectations from official publications and independent geography alone. Follow the evaluation section below. If already exposed to engine answers for that slice, mark the work as research and leave independent labeling to a fresh context.

Keep research in an ignored run directory under `artifacts/taxability/research/` or the current maintenance run. When a fresh context has neutral targets, complete the independent case work below **before** opening any engine files or running a baseline. Freeze the candidate expectations before switching to rule work. When discovering targets from engine reports, export a neutral CSV (jurisdiction ID, product, scenario, date) for the independent pass. Keep answers, scores and gap categories out of that file.

Before editing engine data, snapshot the policy, case IDs and expectations, inputs and data version. Store the original policy in `$run/policy-before` and set `cases` to the original dev directory. Take the [benchmark](../benchmark/SKILL.md) baseline on the unchanged dev set. Use an isolated local database for reloads.

## Inventory from both directions

1. Enumerate states, counties, municipalities, unincorporated areas, independent cities, relevant districts and administering authorities from official lists and dated boundaries. Reconcile those lists with the state's rate files, local tax registers and opt-in schedules. Keep stable publisher IDs and distinct tax keys. Include entities with no local rate row. Record missing lists and dates.
2. Cross applicable jurisdictions and taxes with the requested codes. A city can span counties. Split by actual intersections, exclusions, district boundaries and sourcing location where they affect the result. Test a representative interior address in each distinct area and both sides of relevant boundaries. Expand transaction facts only where a source distinguishes them. Avoid impossible combinations.
3. Compare the independent inventory with the loaded data and file rules. Prefer existing reports for the same date, catalog and data version. To refresh them, set `DATABASE_URL` to the verified local run database, `day` to the requested ISO date and `run` to a fresh output directory.

```sh
export DATABASE_URL="${DATABASE_URL:?select the local run database}"
mkdir -p "${run:?choose an output directory}"
: "${day:?set YYYY-MM-DD}"
pnpm exec tsx scripts/taxability/tax-gaps.mts "$run/taxes.json" --date "$day"
pnpm exec tsx scripts/taxability/check-code-coverage.mts --date "$day" --report \
  --out "$run/coverage" --population artifacts/taxability/research/coverage/inputs/sub-est2024.csv
```

The first command checks loaded taxes, including area, rate and rule gaps. Inspect dormant taxes separately. The second combines rule files with database parts and dev cases. Check for stale data before attributing a mismatch to missing law. Use these files under `coverage/`:

| Question | Report |
|---|---|
| Which products or local rate profiles are missing? | `matrix.json`, `gaps.json`, `local-profile-gaps.json` |
| Who sets their own taxable base? | `home-rule.json`, `targets-cities/` |
| Which separate taxes need an area, rate or rule? | `separate.json` |
| Where do we have research without cases or cases without research? | `evaluation.json` |

Report-only mode can succeed with gaps. Count jurisdictions absent from the engine separately. If the inventory is incomplete, give a bounded count and identify the unknown portion.

## Research one unresolved question

Write down the missing proposition first, such as “Does this county's hotel charge apply inside this city on this date?” Start with the [city and product lists](../../docs/maintenance/sources.md#city-and-product-lists), [local tax register](../../docs/maintenance/sources.md#local-tax-register), existing archive and maintenance watch list. Reuse a matching edition. Check the live publisher for newer editions when currency matters. Identify who imposes, collects and pays each tax.

- Start with state law, revenue department tables, matrices and local conformity provisions. Use a statewide conclusion across localities only with dated legal authority or a complete register of exceptions covering the product and part types. Follow the `local-base-research.json` checks. Product inheritance in the engine alone establishes no legal authority.
- For remaining gaps, search official domains for the jurisdiction, tax name, product synonyms, effective year and document type. Try ordinances, amendments, filing instructions, returns, exemption certificates, district maps, opt-in resolutions and notices of repeal. A form can reveal a base or rate while leaving geographic reach open.
- Follow links from the administering office. Check footnotes, definitions, special districts, municipal consent, effective dates, exemptions, seller conditions and whether an amount already includes another tax. Preserve conflicting editions and the unresolved question. Absence from a list alone cannot establish exemption or zero.

### Aside and evidence

Use `aside host list` to select an available host and `aside guide repl` for the installed CLI. For example, set `host` and `url` to the selected host and an official page. This reads the page and lists candidate forms in one session.

```sh
aside repl --host "$host" "var taxPage = await openTab($(node -p 'JSON.stringify(process.argv[1])' "$url"))
try {
  console.log(taxPage.url(), await taxPage.title())
  console.log(await taxPage.evaluate(() => Array.from(document.links)
    .filter(a => /tax|fee|return|ordinance|district|exempt|rate|form/i.test(a.innerText))
    .map(a => [a.innerText, a.href])))
} finally { await closeTab(taxPage) }"
```

Open the identified documents and verify the actual text, including PDF tables and footnotes. Prefer original bytes. Inspect redirects and soft errors before filing. For blocked downloads use a readable official browser copy when available. Leave challenges unresolved. Follow [archive instructions](../../docs/maintenance/taxability.md#1-fetch) for every official page read, including inconclusive evidence.

```sh
pnpm exec tsx src/cli.ts taxability file "$url" "$download"
# For a browser transcription instead, with the required dated first line
pnpm exec tsx src/cli.ts taxability file "$url" "$transcription" --via browser
```

Record the original URL, edition, section or page, exact supporting text, capture date, local copy and SHA-256 from `artifacts/evidence/raw/manifest.jsonl`. Verify the bytes and quote. Include the source and evidence links together. Label unpublished captures as local. For maintenance, distinguish recurring indexes and schedules for `watch.json` from individual cited documents that maintenance already refetches. Record new feeds in `docs/maintenance/sources.md`. When a publisher changes a common rule, revisit all covered jurisdictions and codes, including those with zero dev cases.

## Close gaps in batches

Group affected IDs by the source that can settle them. Start with potential wrong answers, then missing answers and untested coverage. Include places with no failures. Work through every applicable row below for each batch. Continue with other groups when one is blocked.

| Finding | Action and proof of closure |
|---|---|
| Researched without a case | Create an independent cited case and verify that it exercises the missing component. For conditional treatment, cover both outcomes and omit the deciding fact once. |
| Case without research, or neither present | Research the legal treatment and implement it in the state policy JSON. Create missing cases independently. Replay the sale and applicable exceptions. |
| Inherited treatment | Check the broader product definition, geographic reach and exceptions against dated authority. Keep valid inheritance and test it. Add a narrower rule only for a real difference. |
| Missing tax or area | Add the definition, dated area links, inclusions, exclusions and required outlines. Verify seller points inside, outside and near the boundary. Run `pnpm taxability:geo` when geography changes. |
| Missing required rate | Find the schedule and verify the tax base, payer, effective interval and whether it is already included. Add a dated separate rate in `taxes.json` or fix the ordinary or alternate rate ingest. Test the transition, an eligible sale and an excluded sale. Confirm the charge appears exactly once. |
| Missing eligibility or exception | Encode product and sale conditions in the state rule JSON. Test qualifying, excluded and unknown facts. Inspect every tax using a changed shared rule. |
| Missing citation | Archive the controlling source and attach the precise quote and URL to the affected record. Verify both links and the cited edition. |

Reconcile database `noRate` with file-based `separate.json` by tax ID and date. Check rates embedded in rules, exempt-only `noCharge`, dormant taxes and stale imports before inserting anything. Never plug a gap with zero or a general rate. If authority conflicts, a map is missing or inputs cannot express the distinction, preserve a question or refusal. Record the missing proposition, sources tried and what would settle it. Keep working on independent fixes.

### Build independent cases

The `evaluation.json` pair count requires a state assertion. Check jurisdiction-specific expectations separately. A local-only case, a region outside the US city dataset or a split reserved for private evaluation can look absent. Use the appropriate regional dataset. Preserve the existing split and never force reserved cases into dev.

Give a blind writer only neutral targets (place IDs, product codes, sale scenarios and dates). A writer who has seen the rules or engine answers for a target must use a fresh independent context for labeling. If unavailable, save neutral targets for that pass, mark them pending and continue engine work. Rule researchers never inspect `evals*`, `city-eval/statements/` or `city-eval/places/`.

In the independent context, follow the private city evaluation brief. Write the source statements and place ledger with the exact quote, date, sale text, explicit facts and expected component. Assert totals only where every part and base is established. Check the quotes and compile into a fresh candidate directory. For example, with `state` set to the US abbreviation:

```sh
city=artifacts/taxability/research/city-eval
pnpm exec tsx "$city/check.mts" "$state"
python3 -I "$city/compile.py" "$city/addresses/placed.csv" "$city/addresses/found-placed.csv" \
  "$run/candidate" --dev-only --date "$day"
```

Inspect checker diagnostics. Confirm the intended assertions survived compilation. Preserve existing IDs and expectations, investigate any dropped or changed cases, and keep newly compiled cases separate from the accepted baseline. Never hand-edit compiled cases or infer expected answers from an engine run.

### Verify and repeat

1. Run `pnpm exec tsx scripts/taxability/check-tax-decisions.mts` and `pnpm exec tsx src/cli.ts taxability verify --since "$run/policy-before"` for policy changes. Reload the changed data locally. Rebuild rate caches after rate or geography changes. Run relevant tests and typecheck for code edits.
2. Run `pnpm bench cities "$cases" "$run/after" --rates "$run/after/rates.json"` on the original dev inputs and compare by ID with baseline. Score the candidate separately. Check complete answers alongside component checks. Investigate new wrong answers even if totals improve. Fix and rerun or isolate the failing edits. Follow the benchmark gates for all affected sets.
3. Rerun both inventory commands into a fresh after directory, passing `--cases "$run/candidate/cases-dev"` to the coverage checker when testing new cases. Compare the same tax, area, code, scenario and date. Verify actual answers and citations for each repair. A disappearing row, dropped tax, new refusal or passing component alone cannot establish success.
4. Repeat until the requested scope is verified or every outstanding item has a specific blocker. Report before, fixed, newly discovered, pending and blocked IDs by gap type, sources with evidence links, changed files, new case counts, score deltas and unchecked areas. Separate verified inheritance from direct research. Keep pending work in the run directory for resumption. In a prepared maintenance run, use [the maintenance gate](../../docs/maintenance/taxability.md#4-check-then-apply-or-propose). Never silently replace an accepted benchmark fingerprint.
