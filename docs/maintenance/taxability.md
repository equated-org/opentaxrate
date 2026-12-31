# Taxability rule maintenance

[← Maintenance](cron.md) · [Sources](sources.md) · [Data maintenance](../data.md#taxability-rules) · Policy directory: `artifacts/taxability/rules/`

This is Step 3 of the fortnightly maintenance run ([cron.md](cron.md)). It keeps the rules and separate-tax rates behind `code=` current, verifies citations against archived copies, and gates changes before publication.

Read first: `CLAUDE.md`, `src/taxability/codes.ts`, `artifacts/taxability/rules/*.json`, and `artifacts/taxability/rules/watch.json`.

## Research layout

Under `artifacts/taxability/research/`, start at `README.md`. Use `inventory/` to find a place and `discovery/` for dated records, local sources, the original pilot, and regional and nationwide research. `analysis/` holds coverage and geography audits. `notes/` holds briefs and decisions. `runs/` holds controls, tuning and earlier experiments. `cache/describe-picks.json` stores reusable product selections. Preserve it to avoid paid requests on a rerun.

Under `benchmarks/`, `agency/` supplies the default score, `dev/` holds development inputs, `heldout/` holds reserved sets and `suites/` keeps linked studies intact. Both `suites/` and `discovery/` can contain sealed folders. Keep `evals*`, `test` and `heldout` closed at any depth. Use the approved scorer for aggregate results. Keep the separate generated view in `artifacts/bench/sets/`.

## Research inventory

From the repository root, run `python3 scripts/taxability/inventory.py` after discovery, controls or tuning and after restoring research. Open `artifacts/taxability/research/inventory/README.md`. The command reads local files and rebuilds a private US directory. It never queries a database, opens evaluation sets, or installs rules. The roster, raw capture manifest and dated research remain authoritative. References in JSON use repository-relative paths except the state entries, which are relative to the inventory. Archive file names in CSV are relative to `artifacts/evidence/raw/`.

With `R=artifacts/taxability/research`, use the following path through the records.

1. Open `$R/inventory/US/XX/manifest.json`. Check the date, status, next unit and older records. The state folder separates counties, municipalities, townships, districts and remaining areas. Authority IDs refer to governments. Geographic IDs identify review areas. Some have no reliable crosswalk. Never infer a match from a name or an empty family list.
2. Continue `$R/discovery/us-xx/YYYY-MM-DD/`. Each JSONL file is append-only and the last row per ID wins within a date. The generated state view uses the most recent dated record. Regional reports and earlier reviews remain linked even when there is no dated record. Preserve the government roster in `$R/discovery/autodiscover/roster/roster.csv`. Give independent authors only the inputs allowed by the discovery skill.
3. Follow `provisions.csv` to the original provision, its source ID in `sources.csv`, and the URL and hash in the evidence manifest. A matching capture identifies an edition. Check the actual quote, applicability, date and local scope separately. A catalog mapping describes a possible implementation. It does not prove that a rule exists.
4. A reviewer uses the update-product-rules skill to author a dated rule in a staged copy of `us-XX.json`. Separate levies and boundaries can require `taxes.json` and `areas.json`. Record the provision and rule identifiers together in the run report. Verify citations and compare dev results before promotion. Only accepted rules become lookup data through ingestion.
5. Use `$R/runs/controls-YYYYMMDD/merged/places/XX.json` for new place reviews and `$R/runs/tune-YYYYMMDD/states/XX/` for repair reports and proposals. Keep paths used by benchmarks and active work stable. The private research README lists older work grouped under `notes/` and `runs/`. For old paths consult `$R/runs/history/MOVES.json` first, then `$R/runs/history/2026-12-24-layout.json`. Resolve the first matching path segment only. Tuning links point to proposals even when a later release adopts changes. Check current policy for acceptance.

The directory links to recurring feeds and the policy watch list without copying either. Its generated files can be overwritten on refresh. Keep research notes in the dated records.

## Rules

- **Official sources only:** statutes, regulations, bulletins, notices, matrices, and agency rate tables. Never cite a commercial guide.
- **Exact quotes:** every rule and separate-tax rate must cite its official URL and quote the controlling text verbatim.
- **Explicit uncertainty:** when evidence cannot settle a treatment, write `conditional` with explicit decision criteria, or omit the rule (`not_researched`). Never guess or fall back to the general rate.
- **Keep evals blind:** never read `artifacts/taxability/research/benchmarks/agency/evals/` when writing or editing rules. If `pnpm bench taxability --list` shows a wrong case, read the official page it cites and decide from the law.
- **Archive everything read:** file every official page downloaded during research, cited or not.

## Step 1: Fetch

```bash
pnpm rates maintain taxability     # writes artifacts/maintenance/<run>/taxability/sources.txt and sources.json
```

This snapshots `policy-before` and refetches every cited URL and every page in `watch.json` into `artifacts/evidence/raw/` (older versions move to `previous/`). `sources.txt` flags:

- **CHANGED / NEW** — pages with new text.
- **QUOTE GONE** — cited sentences no longer found on the live page.
- **BLOCKED / FAILED** — pages that refused automated fetching (archived copy is retained).

Special fetch cases:

- **Missing TLS intermediate (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`):** inspect the certificate's `authorityInfoAccess`, verify the chain with `openssl verify`, and append the intermediate to `src/taxability/rules/intermediates.pem` with a comment. Never disable TLS verification.
- **Blocked site (403 / challenge):** read in the Aside browser (never past a CAPTCHA or from third-party mirrors), save verbatim Markdown with first line `Read in the Aside browser on YYYY-MM-DD from <URL>`, and file with `pnpm exec tsx src/cli.ts taxability file URL PATH --via browser`. Keep live fetches whenever the site allows them.
- **POST / dated query lookups:** archive the response with its request body via `pnpm exec tsx src/cli.ts taxability file-answer URL PATH --method POST --body-file BODY`. Repeat the dated POST query on review (the normal GET fetcher skips POST endpoints).
- **Permanently gone page (404 / NXDOMAIN):** keep the archived copy as evidence, run `check-links.mts --write-offline` ([Links](../data.md#links)), and search for the replacement URL.
- **Noisy watch pages:** add `ignoreColumns` in `watch.json` for daily-changing non-substantive columns.

## Step 2: Discover

1. Inspect every **CHANGED / NEW** watch-list entry for new bulletins, notices, rate changes, or laws affecting covered codes.
2. Inspect every **QUOTE GONE** entry to see whether the page was reworded, moved, or substantively changed.
3. Search official agency news for changes announced in the last two months or taking effect in the next two quarters.
4. Update `watch.json` for new recurring indexes or new legislative session URLs.
5. **Streamlined matrix replay** (`#product-matrix-replay`): when an SST member publishes a new Taxability Matrix or Certificate of Compliance, archive both, check question 302010 before extending state rules to local parts, verify `src/taxability/matrix-2026.ts` with `pnpm exec tsx scripts/taxability/check-taxability-matrices.mts`, and score local cited examples with `pnpm bench taxability --files --cases artifacts/taxability/research/benchmarks/dev/examples-2026-12`.

If nothing changed, note "no taxability changes" in the run report and go on to discovery ([cron.md](cron.md), Step 3).

## Step 3: Author and update rules

For each change:
- **New effective date:** close the prior rule with `to` (day before) and add a new rule with `from` (`fromIs: "effective"`). Add announced future changes immediately.
- **Reworded/moved page, same law:** update the citation URL and quote.
- **New exception or ambiguity:** update `conditions` or switch to `conditional` / record in `notes`.

### Rule keys

| Key pattern | Scope | Notes |
| --- | --- | --- |
| `XX` | Statewide rule | Applies to state and local parts unless overridden by a narrower key. |
| `XX:administered` | State-administered parts only | Skips self-collected parts listed in `src/taxability/self-collected.ts` (check Colorado DR 1002 every Jan/Jul). |
| `XX:local:<part>` | Single jurisdiction part | Use exact part `code` from `pnpm rate` (preserving `@`, `>`, spaces). Never key by name. |
| `XX:additional:<tag>` | Separate local/state tax | Must be mapped in `areas.json` with dated rates in `taxes.json` (below). |
| `"rateClass"` on rule | State-published class rate | Use a loader in `src/ingest/class-rates.ts` (e.g. AZ, AL, IL, UT) instead of per-city rules. |

### Separate-tax rates

Separate taxes keep their rates in `artifacts/taxability/rules/taxes.json`, mapped to outlines in `areas.json` ([evidence/taxability/README.md](../../evidence/taxability/README.md)). Ingest loads them into `tax_definitions` and `tax_rates` (`class = 'additional'`).

```json
[
  {
    "tax": "CA:additional:01:66000:lodging",
    "name": "City local transient occupancy tax",
    "shared": ["CA:additional:lodging"],
    "rates": [
      { "rate": 0.105, "from": "2010-01-01", "to": "2024-12-31",
        "source": { "url": "https://example.gov/city/tot", "quote": "The tax is 10.5% of the rent." } },
      { "rate": 0.11, "from": "2025-01-01",
        "source": { "url": "https://example.gov/city/tot-2025", "quote": "Effective 2025, 11%." } }
    ]
  }
]
```

Key rules for `taxes.json`:
- **No silent fallback:** a mapped tax with no rate on a date (`rate: null`, or a catch-all unresearched key) answers `not_researched`, never `0` or general rate. Overlapping dates or unmapped taxes fail ingest.
- **Shared rules:** many localities with the same tax base point `"shared": ["XX:additional:<family>"]` to one unmapped rule key; a locality's own rules override shared keys.
- **Sourcing:** separate taxes default to seller location (`site=seller` required). Add `"sourcing": { "at": "destination", "source": { "url", "quote" } }` only when the source explicitly sources to destination.
- **Fixed amounts:** use `"amount"` (USD) and `"per"` (`night`, `day`, `rental`, `item`) instead of `"rate"`. Returned in `amounts`, never merged into `rate`.
- **Display names:** sentence case from the official source without rate/date; use `{place}` for shared multi-place keys.
- **Exact quotes:** copy verbatim text (comma-separated cells for `.xlsx`; full printed row for PDF tables). Ingest pins the archive hash and `#q-…` anchor automatically.
- **Helpers:** `scripts/taxability/load-separate-taxes.mts FINDINGS.json [RULES_DIR] [--dry]` merges reviewed findings (rates, `amount`/`per`, `rate: null`, `excluded: true`, rules) into `taxes.json` and `areas.json`; `scripts/taxability/convert-separate-rates.mts [RULES_DIR] [--check]` migrates legacy fixed rates off rule rows.

### Conditional decisions

For every `conditional` rule, add a `resolve` object to **every** condition branch so the engine can resolve or prompt cleanly (`src/taxability/facts.ts`, `src/taxability/decisions.ts`, `src/taxability/outcomes.ts`):

| Method | Fields | Rules |
| --- | --- | --- |
| `facts` | Nonempty `match` array of typed sale facts | Fields inside one object are ANDed; array entries are ORed. Branches with different outcomes must be mutually exclusive. Supports booleans, enums (`in`, `not`), numeric ranges (`lt`, `lte`, `gt`, `gte`), and `{ "absent": true }`. |
| `choice` | Shared `topic` + distinct `when` labels | Caller selects the whole matching scenario; never ask the caller to interpret law. |
| `jurisdiction` | `reason`: `local_rule` or `rate_class` | Identifies missing local authority or class-rate table entry. |
| `calculation` | `reason`: `allocation` or `basket` | Identifies missing multi-line or price allocation logic. |
| `research` | `reason`: `missing_rate` or `statutory_scope` | Explain the open question in `notes`. |

Additional constraints:
- Use one method per rule, except `facts` branches may end with a single fallback method (`choice`, `research`, `calculation`, or `jurisdiction`) for unmatched inputs. Put `facts` branches first.
- Never infer a negative fact from an omitted field. Facts must be general sale attributes, never named jurisdictions or laws. A fact declared for certain products (`productFact` in `facts.ts`) may only be used in rules on those codes and the ones under them; the loader rejects it elsewhere.
- Price-band taxes (taxing only the portion above/up to a threshold) use `"bands": [{ "above": 175 }]` (exclusive `above`, inclusive `upTo`) on a `facts` case requiring `item.unitPrice`.
- An exception on a settled rule may carry `resolve` (`kind: "facts"`) to override the default treatment when all fields match.
- When adding a new fact or topic, update `src/taxability/outcomes.ts`, `src/taxability/decisions.ts`, and `src/taxability/index.test.ts`.
- Run `pnpm exec tsx scripts/taxability/check-tax-decisions.mts` before ingest and record counts by method in the report.

### Check local coverage

Use `.agent-skills/maintenance/update-product-rules/SKILL.md` for local gap audits, Aside research, and independent case authoring. Useful commands against the run database:

```bash
pnpm exec tsx --env-file-if-exists=.env scripts/taxability/tax-gaps.mts [OUT.json] [--date YYYY-MM-DD]
DATABASE_URL=... pnpm exec tsx scripts/taxability/check-code-coverage.mts [RULES_DIR] [--report]
pnpm taxability:geo
```

`check-code-coverage.mts` checks every public code across state parts, local parts, own-base jurisdictions (crediting statewide mandates recorded in `local-base-research.json`), separate taxes, and dev cases. `pnpm taxability:geo` verifies custom district outlines and writes `artifacts/taxability/research/analysis/geography/district-coverage.json`.

## Step 4: Verify and gate

```bash
pnpm rates maintain taxability-check
```

This runs all taxability gates in sequence against the run database:
1. Loads rules (`pnpm ingest --kind taxability`) and archives newly cited pages.
2. Runs `check-tax-decisions.mts --loaded`, `pnpm taxability:audit`, and `pnpm bench regions`.
3. Runs `src/cli.ts taxability verify --since "$dir/policy-before"` (every changed rule's citation is archived and its quote matches; a removed rule fails unless `artifacts/maintenance/<run>/approved-removals.json` lists it with who approved it).
4. Runs `vitest` regression tests (`index.test.ts`, `matrix.test.ts`, `test/dated-rates.test.ts`).
5. Runs `pnpm bench taxability --gate` and rejects any rise in wrong count, any newly wrong case ID, or an unreviewed case-set fingerprint change.

- **On pass:** run `pnpm taxability:index` and write a short summary to `artifacts/maintenance/<run>/taxability.md`.
- **On failure:** keep the draft separately in `artifacts/`, restore `policy-before` to `artifacts/taxability/rules`, reload accepted rules, and record the failed checks.

## Adding a code and the frozen contract

Public codes and sale facts are frozen from the December 2026 release (`src/contract.json`, enforced by `src/contract.test.ts`): never remove, rename, or redefine a released code or fact (use `deprecated` aliases if needed).

When adding a new code:
1. Define it in `src/taxability/codes.ts` and `client/src/lib/codes.ts`; update any broader code definition that excludes it.
2. Use `SPLIT_FROM` when splitting a narrower kind out of existing sibling or `.other` codes so existing answers do not change; use `CHARGES` for separately stated bill charges (`food.catering.service`).
3. Keep raw Streamlined codes (`sst.NNNNN`) working via `RAW_ALIASES` in `src/taxability/matrix-products.ts`.
4. Run `pnpm contract` to update `src/contract.json` and document the addition in `client/src/lib/data-releases.json`.
