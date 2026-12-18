# Benchmarks

[← README](../README.md)

We compare OpenTaxRate's combined rates with official state answers. Results
separate correct rates, wrong rates, and declined lookups.

## Published results

| Test | Tested | Correct | Wrong | Declined |
|---|---|---:|---:|---:|
| Development addresses | 2026-10-23 | 5,301 / 5,317 | 4 | 12 |
| Held-out comparison (`evalA`) | 2026-10-22 | 275 / 277 | 0 | 2 |

Development addresses guide improvements. The held-out comparison is a
separate sample, run with geocoding providers and no live state lookup.
See the [provider comparison](https://opentaxrate.com/benchmarks) for its
configuration and results with self-hosted geocoders only.

## The sets

| Set | Size | What it measures |
|---|---|---|
| Development addresses | about 5,300 labelled | geocoding, address ranges, maps and refusals |
| Held-out addresses | about 2,000 across private eval splits | the pipeline on addresses reserved from tuning |
| History | about 1,070 labelled | addresses on past dates (2024–2025) |
| Typos | 373 | addresses typed with mistakes |
| Boundary points | 2,836 point-dates in TX, CO, AK, AZ, VA, SC | rates and jurisdiction breakdowns near lines, without geocoding |
| Taxability | over 1,100 sales across every state, DC and every province | whether a kind of sale (the `code` parameter) is taxed, against the agencies' own worked examples |

Addresses are sampled from the USDOT National Address Database,
OpenStreetMap, Mississippi's parcels and OpenAddresses across all states.
The public development datasets are in
[opentaxrate-bench](https://github.com/equated-org/opentaxrate-bench);
[bench/benchmark.json](../bench/benchmark.json) pins their version and splits.[^public]

## A quick check, with nothing to install

```bash
node scripts/spot-check.mjs              # 30 random public dev addresses, hosted API, no key
node scripts/spot-check.mjs --n 100 --seed 7 --api http://localhost:8080
```

[spot-check.mjs](../scripts/spot-check.mjs) downloads the pinned public dataset,
asks an API about a seeded random sample on each case's own date, and scores the
answers with the same tolerance as below. Without `OPENTAXRATE_API_KEY` it paces
itself to the public limit (10 a minute) and uses only the hosted geocoders, so
it declines more than the published runs. Dev addresses were tuned on; treat the
result as a sanity check, not a held-out score.

## How to benchmark

Requires Node 22+, pnpm, and the [local database setup](development.md).
Use a disposable local database: pulling a release replaces its tax data.

```bash
pnpm bench fetch                          # pinned public development sets
pnpm rates pull TAG --local                # choose a published data release
KEYS_ENV=keys.env pnpm bench all base       # development, history, boundary
```

Make the change, then run and compare:

```bash
KEYS_ENV=keys.env pnpm bench all mine
pnpm bench compare mine-dev base-dev dev
pnpm bench compare mine-history base-history history
pnpm bench compare mine base boundary
```

Keep a change only if wrong answers do not rise in any set. Inspect individual
misses with `LIST=1 pnpm bench compare mine-dev base-dev dev`; missing
answers mean an incomplete run. Run one trial at a time.

| Command | Use |
|---|---|
| `pnpm bench dev NAME [SETTINGS]` | development addresses |
| `pnpm bench history NAME [SETTINGS]` | past dates |
| `pnpm bench boundary NAME [SETTINGS]` | boundary points; `MARGIN=15` metres by default |
| `pnpm bench split batch-dev-typos NAME` | typo set, separate from `all` |
| `pnpm bench eval NAME` | private held-out sets; once after tuning, when available |
| `pnpm bench taxability [--files] [--cases DIR] [--list or --gate]` | score imported rules or use --files to run offline |
| `pnpm bench taxability --describe [--cases DIR] [--out FILE]` | the same cases with each one's `facts` sent as `describe=`, with and without its code |
| `pnpm bench cost` | recorded geocoder spend |

`SETTINGS` is a JSON override, e.g. `'{"breakdownMarginMetres":30}'`.
The first run can call external geocoders; later runs reuse recorded answers.
Check provider settings and costs before starting.[^replay]

## Scoring and limits

A correct combined rate does not establish a correct jurisdiction breakdown.
Boundary scoring reports breakdown differences separately. Boundary points
stress difficult cases; their refusal rate is not a forecast of normal traffic.

<details>
<summary>Scoring rules, dependencies and reproduction</summary>

- **Tolerance:** the absolute rate difference must be less than `0.00005`
  (0.005 percentage points).
- **Official-source conflicts:** an exact SST street-range match can count as
  correct even when the state's map label differs. The scorer reports these
  separately as “right by the address database.”
- **Disputes:** cases in [disputes.json](../scripts/tuning/disputes.json) are
  counted separately and excluded from the scored denominator. Unlabelled
  cases are not scored; missing run answers are reported separately.
- **Uncertainty:** scorers report the one-sided 95% Clopper–Pearson upper
  bound on wrong rates among answered cases. Zero observed wrong answers
  does not establish a zero error rate.
- **Shared sources:** ingestion and labels can use the same official data.
  Alaska, Colorado and Missouri have Avalara-operated official lookups;
  the provider comparison discloses this dependency. This is agreement with
  official answers, not an independent tax audit.
- **Reproduction:** record the code commit, data release, benchmark version,
  run name, provider configuration, settings, boundary margin and replay
  files used. Public data alone cannot reproduce the private held-out test
  or guarantee identical live geocoder results.

The address scorer is [score.ts](../scripts/tuning/score.ts); boundary scoring
is [boundary/score.ts](../scripts/tuning/boundary/score.ts). See
[source coverage](maintenance/sources.md) for dated-data limits and
[benchmark refresh](maintenance/bench-refresh.md) for sampling and labelling.

</details>

[^public]: Held-out sets, recorded geocodes, state-lookup replays and other providers' raw answers remain private. Rows without a redistribution licence publish source references rather than address text; `fetch` skips these, so a public run can have fewer addresses than the full development run.

[^replay]: `KEYS_ENV` names an optional local credentials file; never commit it. The trial runner uses enabled providers with `STATE_LOOKUPS=MO` and Nominatim disabled. Replays live in `artifacts/tuning` (`TUNE_DIR` overrides it); a maintainer with backup credentials can use `pnpm bench restore`. Changes inside geocoder adapters need fresh calls because replays store already-matched answers; use a new `TUNE_DIR`. See [tuning notes](../scripts/tuning/README.md).

## Taxability

Run these from the repository root. The first two commands require the matching gitignored case directories.

```sh
pnpm bench taxability --files --cases artifacts/taxability/research/examples-2026-12
pnpm bench taxability --files
pnpm bench taxability --gate
```

The first command scores local product examples with citations. The second uses
the private evals in the local artifacts directory with the same checked-in rules.
The last tests the imported rules in the selected database and prints the case
fingerprint and IDs of wrong answers. Compare it with the second command with
`--gate` added. Keep the local examples separate so the private fingerprint
stays comparable. Run `pnpm test src/taxability/matrix.test.ts` to assert the
individual expected answers and refusals.

For the full rule replay and additional cited examples, run

```sh
# Structural coverage and branch replay, independent of the agency examples
pnpm exec tsx scripts/taxability/check-tax-decisions.mts
mkdir -p artifacts/taxability/research
pnpm exec tsx scripts/taxability/evaluate-tax-rules.mts > artifacts/taxability/research/rules.jsonl
pnpm bench taxability --files --cases artifacts/taxability/research/examples-followup
```

The replay checks each rule's date boundaries, treatment, rate and choices
using nominal parts. It checks consistency with the stored rules. It cannot
establish that a statute was interpreted correctly. Keep the JSONL and the
example files in ignored artifacts. The follow-up cases include examples
derived from the same state forms as the rules. Keep their scores separate
from the private benchmark.

For a numeric product test, supply the exact general `parts` from the
address response and set `expected.rate` to the combined item rate.
Both the code and description benchmarks use these parts when provided.
Record assumptions about seller eligibility or smaller districts in
`facts`. A code-only lookup still declines when those facts are needed.
Keep normalized component tests separate from actual address totals.
A check for `sales: "taxed"` alone cannot catch a missing increment.

For a municipal case, set `localCode` to the part code from the address
response and set `expected.local`. Without a code the runner uses a generic
local part where applicable. Use the address engine to verify the actual
combined rate.

`artifacts/taxability/research/evals/` holds one sale per case, taken from a tax
agency's own worked example or statement, with the sentence that settles it
quoted word for word: the code it falls under (`src/taxability/codes.ts`),
the date, and what each tax does with it. `dev/` is the development set, one
file per state, DC, province and territory; the top-level `us.json` and
`canada.json` were the first cases written. Like the other sets it lives
outside the repository and is backed up by `pnpm rates backup` (the rule
research it was written against is beside it, in `artifacts/taxability/research/rules/`).
The cases are written apart from the rules in `artifacts/taxability/rules/` and
never read them, so a rule and its test can't share a misreading.

`pnpm bench taxability` scores every case: *right* when every tax comes out
as the source says; *wrong* when a tax is charged that the source says isn't,
or the reverse; *kind* when the amount agrees but zero-rated and exempt are
swapped; *declined* when the rule is conditional and the code doesn't carry
the deciding fact; *not researched* when no rule covers the place, code and
date. Keep a rule change only if *wrong* doesn't rise. Add a case by copying
an agency example into the place's file; a new case that scores *wrong* is
settled by reading the page, not by editing the case.

A rule that taxes each part at its own class rate (`rateClass`) scores as
*declined*: the cases name a state, not a location, and the rate it charges
is the location's loaded one, which may be zero.

A case may also carry `given`: the attributes a caller would send as
`facts=`, grouped the same way (`{"sale":{"sellerProvidesUtensils":false}}`).
Two sets are written for this, by separate authors who saw neither the rules
nor each other's cases, with the attribute list in
`artifacts/taxability/research/ATTRIBUTES.md`:

- `artifacts/taxability/research/attributes-dev` is for development.
- `artifacts/taxability/research/evals-attributes` is held out. Score it, but
  never read it while writing rules or choosing attributes.

Many cases are twins that differ in one attribute and have opposite answers.
An attribute the API doesn't take yet is not sent, and the scorer counts it
below the totals, so the score is what a caller would get today.

`pnpm bench taxability --describe` sends each case's `facts` sentence as
`describe=` (`src/taxability/describe-bench.ts`) and scores the answer the
same way, twice: *code*, with the case's code, and *text*, with none, so the
picker chooses the code as well. A text answer with no one code (candidates)
counts as declined. The text run also counts the code step: the case's code,
broader, narrower, listed among the candidates, none, or another code. Jev's
answers are kept in `artifacts/taxability/research/describe-picks.json` by
(model, instructions, options, text), so a rerun asks nothing new and gives
the same numbers; without `TYPESAFE_API_KEY` the file is replayed alone.
Each mode is reported over all cases and over the API-valid slice
(descriptions of at most 200 characters, as `describe=` takes them), with
the right answers whose rate the scorer can't tell from another positive
rate (`rate-unchecked`: add `expected.rate` where the case's source states
it), and the `needs` the declines name. `--half A` or `--half B` scores a
deterministic half (by a hash of place and id): choose settings on A,
confirm on B, then report all of dev.
`OPENTAXRATE_DESCRIBE_PICKS` points the run at another copy of the picks
file (a worktree tuning on its own copy; merge it back after), and the last
line counts the calls the cache didn't answer.
Tune `describeCodeAccept` and `describeConditionAccept` (`src/params.ts`,
`SETTINGS` as above via `OTR_PARAMS`) on the dev cases, keeping both runs at
zero *wrong*; score `--cases artifacts/taxability/research/evals-holdout` once, with
the prompts and thresholds frozen. The `facts` sentences restate an agency's
example and often name the deciding fact, so they flatter the text step
compared with a merchant's receipt line.

**Held-out contamination, 2026-11-02.** The describe run on
`evals-holdout` was scored once with everything frozen (code mode 275 right,
3 wrong; text mode 245 right, 2 wrong), and three changes were then made
because of those wrong cases: the count guard (`describeReadsCounts`, after
ho-qc-05: six bakery items read as fewer than six), the CT
`construction.real_property.improvement` new-construction and remodel wording
(after ho-ct-03, Ruling 96-2) and the MA `food.prepared.cold` salad wording
(after ho-ma-01, Letter Ruling 12-2). Each rule's `notes` says so. Held-out
describe scores from then on are no longer a clean check of those three
changes; a fresh held-out sample is needed for one.


### Address and item checks

For local replay, supply recorded address points to the rate engine and
`matchSellerAreas` with the same date and uncertainty. Disable live state
lookups and remote geocoding. Keep a fixed list of address, item, date,
source and expectation before a trial. Count refusals against labelled
coverage, and list cases without independent expectations separately.

Report full numeric prices, ordinary tax-base decisions and individual
local charges separately. A uniform base decision can be made without a
settled address rate only when every relevant rule chain agrees. It never
establishes a combined price. Repeating the same state form across cities
checks routing but adds no independent legal evidence. Group by issuer,
city and item to make repeated examples visible.

Use `pnpm taxability:geo` after loading boundaries and policy. It checks
the pinned database mapping, lists dated sources in
`artifacts/taxability/research/geography/links.json`, verifies citations and scores
the saved positive and negative examples. The place-by-product grid checks
routing separately. A place point cannot establish every address in a city.
The additional-tax cases in `artifacts/taxability/research/additional-taxes/{cases,components}`
are code-only checks using supplied rate parts, without seller coordinates.

### Regional checks across countries

Run `pnpm bench regions` against a migrated local database with the
archived evidence and private benchmarks restored. The script prepares
expectations before loading the database. It never reads the authoring
package. It writes `checks.jsonl` and `summary.json` in
`artifacts/taxability/research/regions/`.

- The US and Canadian cases use the separately authored development
  examples. Each cited passage must match a checksum-verified agency
  document. A quote match establishes provenance. It cannot establish
  that the scenario was interpreted correctly. Some documents also
  support the rules. These are development examples, not a blind holdout.
- Additional code-only cases use the supplied rate parts. Missing seller
  coordinates limit what can be established about a separate levy.
- For Wake County the AddressNC county and county FIPS determine membership.
  An ordinary, taxable, on-site restaurant meal is simulated at each distinct
  point. The county return supplies the increment. Only the Wake charge
  is scored. The general part is a fixture. Distance to the loaded outline
  groups results by proximity and never determines the expected answer.
  Three conflicting locations were excluded before scoring. Count declines
  against coverage. These locations concentrate on one county and give no
  nationwide estimate. The data include only successfully retrieved features.
- Each private `regions/sources/nc-*.json` has a matching `.meta` file
  containing its SHA-256 and public query URL. Keep the files together.
  The source snapshot is part of the research backup. `pairs.py` groups the
  results into disjoint pairs across the county line within 100 metres
  of each other. A pair is a slice of the data, not an extra test.

Earlier rule-derived and synthetic probes remain diagnostics only.
`pnpm taxability:geo` and `scripts/taxability/evaluate-tax-rules.mts` check internal
consistency. Do not combine those totals with source-backed results.

For a paired comparison on the private address sample, run the following
after `pnpm taxability:geo`. Both runs reuse the same saved general-rate answers.

```sh
runner=artifacts/taxability/research/addresses-1000/run.mts
pnpm exec tsx "$runner" same-parts foundation --parts-only
pnpm exec tsx "$runner" same-geo foundation
```

Compare the two summary files only when the input digests match. Count
unresolved rows against the labeled total and exclude unlabeled rows.

The on-site meal comparison replays nine previously labeled scenarios with
2025 Census Gazetteer points. It keeps the original general parts, facts and
totals. It measures seller-area routing against the supplied base. Each
scenario also appears in the code-only audit, so report the two views
separately. An internal point is a location probe, not a restaurant address.
