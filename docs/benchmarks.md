# Benchmarks

[← README](../README.md) · [Benchmark skill](../.agent-skills/benchmark/SKILL.md) · [Benchmark refresh](maintenance/bench-refresh.md)

OpenTaxRate scores its rates and product taxability against official state answers, reporting **right**, **wrong**, and **declined** separately. A wrong rate is worse than a refusal.

## The sets

Public development sets live in [opentaxrate-bench](https://github.com/equated-org/opentaxrate-bench) (version pinned in `bench/benchmark.json`). Held-out eval splits, geocoder replays, and city/product research stay private in restic (`pnpm bench restore`). See [opentaxrate.com/benchmarks](https://opentaxrate.com/benchmarks) for published results and provider comparisons.

| Set | Size | What it measures |
| --- | --- | --- |
| Dev addresses | ~5,300 | Full pipeline: geocoding, street ranges, map, refusals |
| Held-out addresses (`eval*`) | ~2,000 | Same on unseen addresses — never tune on these |
| History | ~1,070 | Dev addresses on past dates (2024–2025) |
| Typos | 373 | Addresses with spelling mistakes |
| Boundary points | ~2,800 | Outlines, rate tables, and edge rules near lines (no geocoding) |
| Taxability | 1,100+ | Product rules (`code=`, `facts=`, `describe=`) against agency examples |
| Cities & products | Address × product | Real street addresses scored against independent published statements |

## Quick spot-check (no setup)

```bash
node scripts/spot-check.mjs                                  # 30 random public dev addresses against hosted API
node scripts/spot-check.mjs --n 100 --seed 7 --api http://localhost:8080
```

Without `OPENTAXRATE_API_KEY`, it paces to 10 req/min and uses public geocoders only. Dev addresses were tuned on; treat as a sanity check, not a held-out score.

## Running address benchmarks

Requires Node 22+, pnpm, and a local database ([development.md](development.md)). Run one trial at a time (shared replay files).

```bash
pnpm bench fetch                            # download pinned public dev sets
pnpm rates pull TAG --local                 # load a published data release locally
KEYS_ENV=keys.env pnpm bench all base       # baseline: dev, history, boundary
# make change, then run and compare:
KEYS_ENV=keys.env pnpm bench all mine '{"breakdownMarginMetres":30}'
pnpm bench compare mine-dev base-dev dev
pnpm bench compare mine-history base-history history
pnpm bench compare mine base boundary
```

Keep a change only if **wrong** does not rise on any set. Add `LIST=1` to `compare` to inspect misses.

| Command | Use |
| --- | --- |
| `pnpm bench dev NAME [SETTINGS]` | Development addresses |
| `pnpm bench history NAME [SETTINGS]` | Past dates |
| `pnpm bench boundary NAME [SETTINGS]` | Boundary points (`MARGIN=15` m default) |
| `pnpm bench split SPLIT NAME` | Single split (e.g. `batch-dev-typos`, `fresh-<run>`) |
| `pnpm bench eval NAME` | Private held-out sets (run once at the end) |
| `pnpm bench cost` | Recorded geocoder spend |

## Scoring and limits

A correct combined rate does not guarantee a correct jurisdiction breakdown; boundary scoring reports breakdown mismatches separately. Boundary points stress edges, so their refusal rate is far above normal traffic.

<details>
<summary>Scoring rules, disputes, and reproduction</summary>

- **Tolerance:** `|diff| < 0.00005` (0.005 percentage points).
- **SST address database:** an exact Streamlined street-range match counts as right even if the state's map differs (reported separately as "right by the address database").
- **Disputes:** official-source conflicts listed in `scripts/tuning/disputes.json` (with both official sources cited) are excluded from the scored denominator.
- **Uncertainty:** scorers report the one-sided 95% Clopper–Pearson upper bound on wrong rate among answered cases.
- **Shared sources:** AK, CO, and MO official lookups are Avalara-operated; ingestion and labels can share official sources.
- **Replays:** `KEYS_ENV` supplies optional geocoder keys; replays live in `artifacts/bench/runs` (`TUNE_DIR`). Changes inside geocoder adapters require a fresh `TUNE_DIR`. See `scripts/tuning/README.md`.

</details>

## Taxability

See the [research layout](maintenance/taxability.md#research-layout) for dev inputs, mixed suites and reusable caches. Score product rules against agency worked examples (`artifacts/taxability/research/benchmarks/agency/evals/`):

```bash
pnpm bench taxability --files --cases artifacts/taxability/research/benchmarks/dev/examples-2026-12  # cited local examples
pnpm bench taxability --files                                                          # file-only rules check
pnpm bench taxability --gate                                                           # database rules + fingerprint gate
pnpm bench taxability --describe [--cases DIR] [--out FILE]                            # test describe= picker (cached)
```

Outcomes: **right** (all taxes match source), **wrong** (taxed vs. exempt mismatch), **kind** (amount agrees, zero-rated vs. exempt swapped), **declined** (conditional rule needs missing facts or location class rate), **not researched** (no rule). Keep a rule change only if **wrong** does not rise and no case becomes newly wrong.

Other taxability verification commands:

- `pnpm exec tsx scripts/taxability/check-tax-decisions.mts` — validates every `resolve` branch and compiled segment.
- `pnpm taxability:geo` — checks custom district outlines, links, and positive/negative edge cases (`artifacts/taxability/research/analysis/geography/`).
- `pnpm bench regions` — scores regional US/Canada examples and boundary-pair checks against the local database (`artifacts/taxability/research/benchmarks/suites/regions/`).
- Attribute sets: `benchmarks/dev/attributes-dev` (development) and `benchmarks/heldout/evals-attributes` (held out — never read while authoring rules).

## Cities and products

The largest taxability benchmark scores real street addresses against published state and local statements built independently from engine rules (`scripts/bench-cities.mts`):

1. Blind writers collect cited official statements (place, product, deciding facts, treatment/rate, verbatim quote verified against the archive).
2. The case builder joins statements to real interior addresses (≥ 60 m from Census boundaries) and holds out cases if either the place or the state/product falls in its reserved hash bucket (one in five per key). Never edit compiled cases by hand.
3. Run and compare by case ID:

```bash
pnpm bench cities CASES_DIR OUT_DIR --rates OUT_DIR/rates.json
```

Seller area queries group addresses by state and date and send up to 256 sites per query to limit database temporary storage. Use a directory of city JSONL files, such as `artifacts/bench/sets/dev/taxability/IN/cities`.

Add `--final-rate` to a set where every case has a sourced combined rate for the sale date, such as `artifacts/bench/sets/dev/taxability/OH/sales`. It then compares every rate, even where our general rate disagrees with the case's. `sales-parts` and `sales-national` check only parts of an answer: read their "parts (checks only)" line and keep them out of final-rate accuracy. `--states`, `--product` and `--jurisdiction` narrow a run. Count distinct sales as well as cases, since one sale can repeat at many addresses.

To write new cases, use the [autodiscover-product-rules skill](../.agent-skills/maintenance/autodiscover-product-rules/SKILL.md).

Empty selections, duplicate case IDs and rejected sale facts fail the run.
Check `invalid.txt` for excluded facts. The summary reports right and wrong as
shares of all selected cases, plus wrong as a share of cases scored right or
wrong. The rate cache now keys each address
by its location, sale date and label date. Older address-only entries are
ignored. Start a fresh cache when the underlying rates or boundaries change.
The development coverage report rejects held-out paths, including the
organized test folders and links to them.

Scoring semantics:
- **Complete answer required:** a case is **right** only when every statement check passes *and* the API returns a final rate. Part-level checks without a final rate are reported separately on `parts (checks only)`.
- **Checks covered:** state/local/named-place taxability, state product rates, separate taxes (rate or fixed `amount`/`per`), completeness ("no further separate tax"), and full combined rate where established.
- **Decline reasons (`declinedAs`):** `rules_open` (unresolved rule/blocker), `no_attribute` (fact not yet in API schema), or `case_could_settle` (narrower code/fact/choice available).
- **Vague sales (`vague: true` on a case):** two independent readers, shown only the sale's words, the codes and the facts, found nothing in them that names a narrower code or a further fact. A question is then the right reply. The report counts these beside the declines, split by whether the published answer was among those offered (`listed`). They are never added to **right**.
- **Diagnostic comparisons:** `summary.txt` also reports what the plain general rate would have scored on open cases (`default`), and optional `--usual-annotations` / `--catalog-defaults` flags evaluate proposed defaults without changing the primary score or API behavior.

Limits: Census outlines stand in for city limits; sub-city taxes are omitted unless mapped; combined rates are expected only when the place ledger confirms complete coverage.

### Product conditions and evidence coverage

A city case has a product code, written sale facts, grouped API inputs in `given`, and independently sourced expectations in `expected`. Only the structured inputs reach the rules. Missing facts remain unknown. A repeated sale at 100 addresses can still exercise only one condition.

For example, an item price belongs in `given.item.unitPrice`. Compare prices below and at a documented threshold and keep an omitted-price control. Keep the same product and other facts constant. If the product category also changes, report that as a separate comparison. A refusal on a deliberately incomplete sale can be the appropriate behavior.

Run the development coverage check against a local rate database and a fresh output folder.

```sh
pnpm exec tsx scripts/taxability/check-code-coverage.mts --report --date "$day" --cases "$dev" --out "$run/coverage"
```

- `conditions.json` groups cases with state assertions by jurisdiction and code. It reports valid nonempty fact sets, distinct sets including the empty input, invalid or unsupported rows, and cases carrying at least one URL and quotation. It counts matches for each fact branch of filed conditional state rules at the report date. Zero hits identify gaps. Repeated addresses count separately in hits. A hit does not prove the answer correct or cover every alternative in that branch.
- `matrix.json`, `backing.json`, `home-rule.json` and `separate.json` cover known rules, citation availability, local bases and separate taxes. Check broad or inherited evidence against primary publications. None of these inventories proves that every applicable source has been discovered.
- Use the dated city benchmark for actual answer scores, local overrides and missing sale inputs. A state treatment check alone cannot certify a combined percentage.

## Organized local sets

The optional `final-rate` suite has explicit expected combined percentages in both folds.

Run `pnpm bench organize` to build a clean dev/test directory view under `artifacts/bench/sets/` (`dev|test` × `general|taxability` × `<STATE>`). Keep `artifacts/bench/sets/` private and edit only source files listed in `artifacts/bench/sets/manifest.json`. Standard release commands read the original pinned inputs.

Where installed, `source-cases` contains additional source-led cases in each fold. Its test fold reserves whole state/product groups and separate places. The development-only `source-variants` suite reuses case IDs for paired input comparisons. Score these suites separately and never concatenate them or tune on test results. The pinned release baseline stays separate.
