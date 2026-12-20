# Data maintenance

[← README](../README.md)

A full load is about 5 GB, mostly street and ZIP+4 ranges. Source data is downloaded from publishers and is not committed to Git.

## Refresh

```bash
docker compose build refresh
docker compose run --rm refresh          # all states
docker compose run --rm refresh OH TX WA # selected states
```

Refresh saves downloads and local inputs in [`artifacts/evidence/raw/`](#raw-sources-and-backups)
(`/artifacts/evidence/raw/` in Docker). Mount any custom Docker paths.

| Task | Option |
| --- | --- |
| Read local files | `--dir DIR` |
| Change the data folder (the parent of `evidence/`, `taxability/`, `bench/`) | `--download-dir DIR` or `OPENTAXRATE_DOWNLOAD_DIR`; default `./artifacts` where the command starts |
| Keep the rules or the research elsewhere | `OPENTAXRATE_POLICY_DIR`, `OPENTAXRATE_RESEARCH_DIR` (`src/paths.ts`) |
| Reload existing sources and outlines | `--force` |
| Limit SST and Missouri history | `OPENTAXRATE_HISTORY_FROM=2024-01-01` |

Refresh always reuses files whose names identify an edition. Other downloads
expire after 24 hours. Set `OPENTAXRATE_DOWNLOAD_MAX_AGE_HOURS=0` to fetch
those files on every run.
A complete saved Louisiana filing-period lookup can also be reused with the
same age setting. If any parish page is absent or invalid, refresh starts a
fresh lookup session and obtains the entire period.

### Optional reloads

- `pnpm ingest` reloads supplemental polygons. Refresh checks each shape
  against dated codes and rates. If validation fails, the prior index stays in place.
- `pnpm ingest --kind class-rates [STATE...]` reloads class rates from archived files. [Class rates](context/refresh.html#class-rates) never affect general rates.

### Rebuilding an empty development database

1. Back up the existing database, the raw evidence archive and the reviewed
   policy package. Create a separate local database and apply the migrations
   with `pnpm migrate`. Point every subsequent command at that database.
2. Restore the raw evidence tree, including its manifest and historical
   copies. To verify an archive-only rebuild, isolate the process from
   external network access while allowing its local PostgreSQL connection.
   Replay saved responses for APIs with dated requests and POST bodies
   using the original request identities. Record any unavailable input.
   The download cache's maximum age alone does not guarantee offline operation.
3. Run `pnpm refresh` for the full state set. If refreshing selected states
   in batches, include California's supplemental tax areas with
   `pnpm ingest CA`. Refresh also loads product-class rates, street names,
   rate outlines and supplemental polygons.
4. Load the complete reference geography independently with
   `pnpm ingest --kind boundaries --year 2026 --no-fetch`, or the reference
   year in the restored policy package. Import each reviewed custom district
   GeoJSON in the policy package with `pnpm ingest --kind boundaries
   --geojson FILE`.
5. Load the reviewed policy and separate taxes with
   `pnpm ingest --kind taxability --no-fetch`. Check missing citations and
   region bindings before benchmarking.
6. Compare business keys and content hashes against the working database,
   ignoring generated IDs and acquisition timestamps. Compare source
   editions as well as rates; the latest archive may contain different
   editions from the working database. Run both taxability benchmarks,
   the dev and history address sets, the boundary set, and the dev city
   benchmark with newly resolved addresses. Repeat a small state's refresh
   and compare its hashes.

<details>
<summary>Boundary coverage and gaps</summary>

- Missouri and Utah use local outlines with dated DOR/SST rates. Missouri
  uses the May 2023 MSDIS snapshot before any optional `STATE_LOOKUPS=MO` fallback.
- Minnesota and Washington use each quarter's published areas from `OPENTAXRATE_HISTORY_FROM`.
- Verified combinations missing from boundary files get a new area.
  Unverified features get a `held:` marker among the rate outlines in `geo_areas`.
  Nearby lookups decline or, in California, ask CDTFA.

See [supplemental sources](../src/supplemental-sources.ts) for known gaps.

</details>

## Tax tables and boundaries

For an address, the rate engine finds a set of jurisdictions and their rates.
For an item, the product engine checks the rules for those taxes. An additional
tax can depend on the seller’s location. Both lookups share one polygon table.

The tables are defined in `src/db/schema/`: `areas.ts`, `taxes.ts`,
`ranges.ts`, `sources.ts` and `runtime.ts`.

| Table | Question it answers |
|---|---|
| `geo_areas` | Which dated outlines contain this point? Rate outlines (`purpose = 'rate'`) feed the general rate engine; reference outlines feed separate taxes. |
| `address_ranges`, `zip_ranges` | Which tax set covers this address range? |
| `tax_sets` | Which county, place and districts occur together? |
| `tax_definitions` | Which tax or combined component does each key identify, and which rule scopes can it inherit? |
| `tax_rates` | What general, product-class and separate-tax rates apply on this date? |
| `tax_rules` | How does a particular tax treat the item? |
| `tax_areas` | Which regions include or exclude this separate tax? |
| `source_snapshots`, `source_shapes` | Which dated source evidence and features were imported? |

The [tax definitions](context/refresh.html#tax-definitions) keep one row per
key across dates. To trace a Glendale lookup, split the part code `01:GE`
at the first colon. Use the state and both fields to find its rates.
For a local part, try `AZ:local:01:GE` before the listed scopes.

```sql
SELECT d.state, d.type, d.code, d.name, d.kind, d.scopes,
       r.class, r.rate, r.rate_interstate, r.applies_when, r.source
FROM tax_definitions d
JOIN tax_rates r USING (state, type, code)
WHERE (d.state, d.type, d.code) = ('AZ', '01', 'GE')
  AND DATE '2026-11-03' BETWEEN r.starts_on AND r.ends_on
ORDER BY r.class, r.applies_when;
```

At a Glendale point in Maricopa County on that date, the map returns the
state part `45:04`, county `00:MAR` and city `01:GE`. The same geography
produces three different sale rates.

| Product code | State | County | City | Total |
|---|---:|---:|---:|---:|
| `goods.general` | 5.60% | 0.70% | 2.90% | 9.20% |
| `food.prepared.dine_in` | 5.60% | 0.70% | 3.90% | 10.20% |
| `food.grocery` | 0% | 0% | 2.50% | 2.50% |

For the meal, `AZ:local` selects each local part’s `restaurant` class.
For groceries, `AZ` and `AZ:local:00:MAR` exempt the state and county
parts. The exact city rule `AZ:local:01:GE` selects the `grocery` class.
The city contributes one rate per sale. A missing required class rate
leaves the product unresolved.

Separate taxes use a different join. This query shows the two Chicago
restaurant outlines and the tax's own rate on the day. A sale in either
county can match the same rule. The conditions determine eligibility. Use
the transaction date in place of the example date.

```sql
SELECT r.tax, r.code, a.name, a.region, t.rate, r.conditions
FROM tax_rules r
JOIN tax_areas l ON (l.tax, l.version) = (r.tax, r.area_version)
JOIN geo_areas a USING (state, kind, region)
LEFT JOIN tax_rates t ON (t.state, t.type, t.class) = ('IL', 'additional', 'additional')
  AND t.code = substr(r.tax, 15)
  AND DATE '2026-12-17' BETWEEN t.starts_on AND t.ends_on
WHERE r.tax = 'IL:additional:x:0160001:restaurant'
  AND r.code = 'food.prepared.dine_in' AND NOT l.excluded
  AND DATE '2026-12-17' BETWEEN r.starts_on AND r.ends_on
  AND DATE '2026-12-17' BETWEEN a.starts_on AND a.ends_on;
```

A tax that shares another key's rule (`scopes` on its additional
`tax_definitions` row) is found the same way through that key's rules.

### Upgrade a local database

Create a private full backup with `pg_dump` matching the database server
version. Restore into a new database first. Keep account and usage data private.
Use the release workflow below for a distributable snapshot.

```sh
umask 077
pg_dump -Fc "$DATABASE_URL" -f before-0024.dump
# CLONE_URL points to a newly created, empty local database.
pg_restore --exit-on-error --no-owner -d "$CLONE_URL" before-0024.dump
DATABASE_URL="$CLONE_URL" pnpm migrate
DATABASE_URL="$CLONE_URL" pnpm taxability:audit
```

For a clone at 0020 through 0023, the SQL-only alternative to the migration command is
`psql "$CLONE_URL" -X -f scripts/migrate-0024.sql`. The wrapper checks the
previous migration, applies the missing steps through [0024](../migrations/0024_unified_boundaries.sql)
and records it in the migration history in one transaction. Choose one path.
Older databases need `pnpm migrate`. A database without the policy and boundary
imports still needs the [data loading steps](../evidence/taxability/README.md).

The migration renames the rate, range and product tables in place. It keeps
the reference outlines and copies the rate outlines after taking a lock.
It checks the rate rows and geometry bytes before dropping the old table.
Allow a maintenance window for locks and index creation. A failure rolls back
the transaction. To revert after a successful upgrade, restore the private
backup into a fresh database and pair it with the previous application version.
Keep the original database available until the comparison is complete.

## Taxability rules

Edit one file per jurisdiction in `artifacts/taxability/rules/`.
Each rule gives the tax, product code, dates, treatment, conditions and a
quote from the official source. See the [restore guide](../evidence/taxability/README.md).

```bash
pnpm ingest --kind taxability            # check the files, archive cited pages, replace tax_rules and separate-tax rates
pnpm ingest --kind taxability --no-fetch # the same, fetching nothing; lists pages the archive lacks
pnpm bench taxability                    # score the loaded rules (docs/benchmarks.md)
```

Conditional rules store [structured decisions](maintenance/taxability.md#record-how-the-engine-can-decide-each-case)
beside the wording in the existing `conditions` JSON column. Reingest after
changing a decision. An older snapshot without this metadata still supports
ordinary lookup and leaves that decision open on the structured path.

Separate taxes take their rates from `taxes.json` beside `areas.json`
(see [taxability maintenance](maintenance/taxability.md#separate-tax-rates)).
`scripts/taxability/convert-separate-rates.mts [RULES_DIR]` moves a fixed rate written
on separate-tax rules into that file; it is safe to run again.

Ingest validates all rules, including references and date overlaps, before
replacing `tax_rules`, the additional `tax_definitions` and their
`tax_rates` rows in one transaction. It fetches missing citations
and stops before replacement when a citation has no usable capture or a
quoted passage has no matching highlight. The previously loaded data stays
in place. With `--no-fetch` the same check uses only local copies.

The response includes both the product rule and the separate rate in
force on the requested date in `taxability[code].taxes[].rule.citations`.
Each entry carries the publisher URL and an archived link. Restart the API
after a local reload to clear its in-memory rule cache.

Releases include the loaded citations.

## Artifact directories

Under `artifacts/`, each backed-up group has a restic tag in the private R2 bucket `opentaxrate-sources`.

| Directory | Contents | Tag |
| --- | --- | --- |
| `evidence/raw/` | Agency files, responses and citations | `sources` |
| `taxability/rules/` | Reviewed rules, area mappings and watch list | `policy` |
| `taxability/research/` | Examples, holdouts and analysis scripts | `research` |
| `bench/`, `tuning/` | Benchmark inputs, recorded answers and results | `bench` |
| `sets/` | Private dev and test files by track and jurisdiction, rebuilt with `pnpm bench organize` | `bench` |
| `evidence/text/`, `evidence/cache/` | Extracted text and file hashes | Local only |
| `maintenance/`, `design/` | Run history and design work | Local only |

<details>
<summary>Older checkouts and snapshots</summary>

Older names map as `sources/` or `raw-sources/` → `evidence/raw/`,
`taxability-data/` or `taxability-rules/` → `taxability/rules/`, and
`taxability-research/` (before that, a flat `taxability/`) → `taxability/research/`.
Older `bench` snapshots include research. Keep paths inside the raw archive unchanged.

</details>

## Raw sources and backups

`evidence/raw/` stores captures by URL. Each query or POST has its own folder
with `url.txt`. See `previous/` for older copies and `manifest.jsonl` for fetch
dates, paths and hashes. Archive issues are listed in `KNOWN-BAD.md`,
`UNINDEXED.md` and `GAPS.md`.

File a download with `taxability file URL PATH` or a saved lookup with
`taxability file-answer URL PATH --body-file F`. A page read in a browser
because its site refuses automated fetches is filed with `--via browser`
and shown in the archive as Markdown with a link to the original page
([taxability maintenance](maintenance/taxability.md#1-fetch)).

### Backups

**Private backup** — use the tag and directory above. For example, to save the rules and restore a copy for inspection, run

```sh
BACKUP_TAG=policy scripts/backup-sources.sh artifacts/taxability/rules
BACKUP_TAG=policy scripts/backup-sources.sh --restore "$(mktemp -d)"
```

`pnpm bench restore` restores benchmarks and research, keeping existing files.

**Public upload** — `pnpm rates backup` (also `pnpm bench backup`) saves all
four private snapshots, then publishes source documents to the
[evidence archive](#evidence). Benchmarks and research stay private.
Release publication stops if either step fails.

<details>
<summary>R2 credentials and settings</summary>

- Set `R2_ACCOUNT_ID`, `OPENTAXRATE_RESTIC_PASSWORD` and the key pair
  `OPENTAXRATE_R2_ACCESS_KEY_ID` / `OPENTAXRATE_R2_SECRET_ACCESS_KEY`.
  The fallback pair is `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`.
- For private backups, scope the key to `opentaxrate-sources`. Override
  the repository with `OPENTAXRATE_RESTIC_REPOSITORY`.
- The script reads the environment. `pnpm rates backup` also supports
  `KEYS_ENV` (usually `~/.config/opentaxrate/keys.env`) and the secret
  manager command `OPENTAXRATE_SECRETS_RUN`.

</details>

### Evidence

Run `pnpm exec tsx scripts/evidence/check-evidence.mts` to verify local copies,
quotes, PDF text, request hashes and manifest entries. Missing benchmark
sets or failed checks return exit code 1.

**Publishing** with `pnpm exec tsx src/cli.ts evidence` uploads missing
captures, including older versions, to the public R2 bucket
`opentaxrate-evidence`. The catalog links each URL to its captures and citations.

After upload, [verify public citations](maintenance/cron.md#verify-public-citations)
with `--public-citations`. Use `--public` to check every archived file.

The [archive](https://evidence.opentaxrate.com) serves raw files, readable pages,
URL history (`/url?u=`) and dated copies (`/<YYYYMMDD>/<url>`).
Deploy the Worker from `evidence/` with `wrangler deploy`.

#### Text views and marks: where each link opens

Ingest links each quote to the newest matching capture at
`/sha256/<hash>?view=text#q-<id>`. The ID uses the first ten hex digits of
the quote's SHA-256. Both `tax_rules.citations` and the dated source
of each separate tax participate in the catalog and the local and public
link checks. Run `pnpm taxability:audit` to compare the loaded links and
hashes with the policy files and the local archive.

- **Text** comes from the archived file. Extracts live in `artifacts/evidence/text/<sha256>.json`.
  For gzip responses, the viewer highlights the extracted text and serves the original compressed file at `/raw`.
- **Highlights** use the same matching rules as citation checks. Overlapping
  quotes share a highlight and keep separate anchors.
- **Web pages** can hide navigation when two models agree on the content
  range and all highlights fit. Use `?view=text&full=1` for the full text.

The evidence upload refreshes text and marks. With `OPENROUTER_API_KEY`,
it also crops pages up to `OPENTAXRATE_CROP_BUDGET` (default $1).

```bash
npx tsx scripts/evidence/crop-pages.mts --dry-run
npx tsx scripts/evidence/crop-pages.mts --budget 3
```

#### PDFs: the evidence, and the views beside it

The original PDF is the evidence. Each view links back to the same page.

| View | Purpose |
| --- | --- |
| Text | Check reading order first, then the PDF’s printed layout for table rows. Each highlight records which extraction contains its offsets. |
| Layout | Inspect printed columns with `pdftotext -layout`. |
| Formatted | Read machine-generated tables. Verify them against the PDF. |

**Spreadsheets.** An `.xlsx` copy is read as one CSV line per row (cells
joined by commas, sheet after sheet), so a row quote is checked against
that line. A spreadsheet fetched from a URL with no extension is filed as
`.xlsx`, not `.html`.

**Scans require human review.** If only scans exist, read the quote on the
scan and record `url`, `quote`, `by` and `on` in
`artifacts/taxability/rules/read-off-scans.json`. Machine transcripts alone
cannot support a citation.

<details>
<summary>Generate transcripts and formatted tables</summary>

Set `OPENROUTER_API_KEY` in the environment. Add `--dry-run` to preview the
work. Budgets are in US dollars.

```bash
npx tsx scripts/evidence/transcribe-scans.mts --budget 2
npx tsx scripts/evidence/format-tables.mts --budget 8
```

Two models transcribe image-only pages and flag disagreements. Tables must
retain at least 99% of words, stay within three times the original word count
and finish within the token limit.

The scripts cache results by PDF hash. Monthly backups process new PDFs
when the key is available. The evidence upload includes changed views.

</details>

### Links

Set `RELEASE_DB` to the release database name to check the site, docs, citations and API links.

```bash
pnpm --dir client build
npx tsx --env-file-if-exists=.env scripts/evidence/check-links.mts --db "$RELEASE_DB"
```

Read `/tmp/otr-links/report.md` for redirects, broken links and temporary
failures. Use `--self-test` to test the checker offline.

**Marking originals offline** with `--write-offline` updates
`client/src/lib/offline-originals.json`.

- Two checks at least three days apart must confirm a page is gone.
- Blocked requests, timeouts and server errors leave the status unchanged.
- A successful fetch clears the mark. Filtered runs preserve unchecked URLs.
- Rebuild the site and redeploy the Worker to show changes.

<details>
<summary>How the archive identifies a capture</summary>

- Files are located by hash. Consecutive identical captures share the
  earliest timestamp. Derived hashes live in `artifacts/evidence/cache/source-hashes.json`.
- POST entries use the first 12 hex digits of the full body hash. If an
  older request cannot be reconstructed from `url.txt`, its answer stays
  separate and check 8 fails.
- Dated links skip captures in `KNOWN-BAD.md` and open the last good copy
  on or before the requested day.

</details>

**Live lookups** name the state service in `source`. The archive keeps
bulk refresh inputs, not individual lookup responses. Benchmark answers
stay private under the `bench` tag.

## Upgrading to tax definitions and one rate table

[Migration 0025](../migrations/0025_taxes_and_rates.sql) takes a 0024
database (the 2026-12-17 releases) to the current shape in one transaction:

- renames the tables in place: `geo_boundaries` → `geo_areas` (the
  `rate_boundaries` view is dropped; code filters `purpose = 'rate'`),
  `tax_jurisdictions` → `tax_definitions` (with a `kind` column),
  `tax_boundary_links` → `tax_areas`, `product_tax_rules` → `tax_rules`,
  `tax_street_ranges` → `address_ranges`, `tax_zip_ranges` → `zip_ranges`,
  `tax_jurisdiction_sets` → `tax_sets`, `tax_source_snapshots` →
  `source_snapshots` and `tax_source_features` → `source_shapes`;
- keeps general rates in place, moves every product class into `tax_rates`
  and expands the Streamlined food and drug values into `sst_food_drug` rows
  (this schedule supplies `byType` only; leave missing values null);
- fills `tax_definitions` from the installed rates and rules, and adds the
  checks on separate-tax scopes and rates.

Separate-tax rate rows come from the next taxability ingest, not the
migration: until then a separate tax whose rule says `taxable` answers
not researched.

To publish the new schema, bring the last release forward (below) and
publish the migrated database as a new release. The SQL-only 0024 upgrade
above stops too early. Deploy the matching code first: its migration runs
on production's 0024 database in place. Then pull the new release.
`pnpm rates pull` of an older release into the new schema stops with the
migration-count message before touching the database, as there is no
compatibility view.

### Bring a release forward

A release rebuilt from the last published one, with the working tree's
code, rules and every rate and boundary change made since. Migrating and
reloading taxability alone is not enough: it ships the release's rates
and ranges for every state the working database refreshed since (in
December 2026, Vermont's road ranges, Utah's address points and
Alabama's rates, among them Eufaula's 4.5% from 2026-12-01). Work in a
new database; never in the release's own or the working one.

1. **Restore and migrate.** `MAINT_RUN=RUN pnpm rates maintain prepare TAG`
   (a tag, or the path of a local dump) restores the release into
   `opentaxrate_maint_RUN`, migrates it and keeps a baseline for the
   rate diff. Point `DATABASE_URL` at that database for every step below.
2. **List the sources that moved.** Compare the loaded editions with the
   working database's:

   ```sh
   q="select state||'|'||kind||'|'||file||'|'||rows from sales_tax_data_releases order by 1"
   diff <(docker compose exec -T db psql -U opentaxrate -d opentaxrate_maint_RUN -Atc "$q") \
        <(docker compose exec -T db psql -U opentaxrate -d opentaxrate -Atc "$q")
   ```

   Each state in a differing line was refreshed after the release.
3. **Refresh those states from the saved downloads**, Alaska and Colorado
   aside: `OPENTAXRATE_DOWNLOAD_MAX_AGE_HOURS=1000000 pnpm refresh VT UT AL`.
   Refresh reads every saved edition and download back. It fetches only
   directory listings (the Streamlined rate and boundary indexes, TIGER's
   ADDRFEAT folder), filed in the archive as usual, and an edition the
   archive doesn't hold yet, which is genuinely new and is filed like any
   download. Don't pass `--dir` with copies of archived files: each copy
   would be filed again under the copy's path. Refresh also reloads the
   states' class rates and supplemental outlines.
4. **Shared geography and districts.** `pnpm ingest --kind boundaries
   --year 2026 --no-fetch`, then `pnpm ingest --kind boundaries --geojson
   FILE` for each `artifacts/taxability/rules/*.geojson`.
5. **Class rates.** `OPENTAXRATE_DOWNLOAD_MAX_AGE_HOURS=1000000 pnpm ingest --kind class-rates` (archived files;
   Illinois reads every archived IDOR edition).
6. **Rules.** `pnpm ingest --kind taxability --no-fetch`, then
   `pnpm taxability:audit`.
7. **Check.** `MAINT_RUN=RUN pnpm rates maintain check` (invariants, and
   every rate changed against the release). Then compare each state's
   content hashes with the working database's: address and ZIP ranges, ZIP
   street names, rate and reference outlines, and rates by class. Run
   `docker compose exec -T db psql -U opentaxrate -d DB -At -F'|' <
   scripts/content-hashes.sql | sort` on each and diff. Expect only:
   Alaska and Colorado as in the release (below); Vermont's single-day
   district areas dated by the refresh day, with one `held:` marker; and
   Illinois grocery rows from every archived IDOR edition, which the
   working database may lack. Anything else is a finding.
8. **Benchmark and publish** as for any release ([release checks](#release-checks)):
   `pnpm rates snapshot --check --db D`, the address, taxability and
   regions sets, then `pnpm rates publish`.

**Alaska and Colorado** take their rates from the states' rate services
(pinpoint lookups whose request carries the day), so saved answers can't
be replayed for a new day and a refresh needs the live services. Carry
their rate rows forward from the last release unchanged, and say so in
the release notes ("Alaska and Colorado rates as in TAG"). Refresh them
in a networked maintenance run, whose answers are archived, when they
need to move.

The December 2026 run (`opentaxrate_maint_blockers_forward`, from
`data-2026-12-17-coverage`): restore and migration 73 s, refresh of VT,
UT and AL 42 s (three listings fetched, nothing else), geography 101 s,
class rates 18 s, rules 151 s, check 84 s with no failure and one rate
in force changed (Eufaula). Every state's ranges, street names, outlines
and rates then matched the working database except the expected lines
above.

## Snapshots and releases

**Never refresh or ingest on production.** Load and benchmark locally,
publish to GitHub Releases, then pull the release on production.

```bash
pnpm rates status                      # newest release; what production runs and serves
pnpm rates snapshot [--check]          # this stack's data to data/opentaxrate-DATE.dump
pnpm rates publish [TAG]               # snapshot, then GitHub Release TAG (default data-DATE)
pnpm rates pull TAG --prod             # load release TAG into production
pnpm rates pull TAG --local [--db D]   # load it into this stack (database D), to try it first
pnpm rates load DUMP [--db D]          # replace this stack's published data with DUMP's
pnpm rates install DUMP|URL            # fill a new, empty install from a dump
pnpm rates restore TAG|DUMP --db D     # a release into a new database D, to update or inspect it
pnpm rates maintain STEP               # a maintenance run (below)
```

### Release checks

1. **Snapshot.** Run `pnpm rates snapshot --check`. Unknown tables and
   experimental policy snapshots block export. Dumps include published tax
   data and migration history. Account, billing, request and cache tables are empty.
2. **Publish.** Check `/v1/coverage`, benchmark and sign in with `gh auth login`.
   Choose a new tag. GitHub receives the dump and its SHA-256 checksum.
3. **Deploy before pulling.** The database migrations must match the dump.
   Pull verifies the checksum, transfers the dump and updates `DATA_RELEASE`.
4. **Load.** Only published data changes. Lookups wait during the transaction.
   Failure rolls it back. Success refreshes statistics and restarts the running API.

**Use `install` only on an empty database.** It replaces all tables, including
accounts. Use `pull` for production.

<details>
<summary>Permissions and overrides</summary>

- Publishing and production pulls require GitHub write access. Production also requires SSH.
- For private releases, run `gh release download TAG` and provide the local dump.
- `snapshot` and `publish` accept `--db D`. Set `RELEASE_NOTES` to a notes file.
- Override the compose command, host or repository with `COMPOSE`,
  `OPENTAXRATE_HOST` or `OPENTAXRATE_REPO`.

</details>

## Benchmark data

| Command | Purpose |
| --- | --- |
| `pnpm bench fetch` | Download the [public dev sets](https://github.com/equated-org/opentaxrate-bench) pinned in `bench/benchmark.json`. |
| `pnpm bench restore` | Restore private evaluation sets, recorded answers and taxability research. |
| `pnpm bench publish` | Publish a new dev set. The command rejects evaluation addresses. |

## Maintenance runs

Follow the [fortnightly runbook](maintenance/cron.md) and [source list](maintenance/sources.md).
Run each step with `pnpm rates maintain STEP`.

| Step | Action |
| --- | --- |
| `prepare` | Restore and migrate the latest release locally. |
| `update` | Refresh and ingest new data. |
| `check` | Validate the data and review changes. |
| `bench` | Score fresh points and existing cases. |
| `publish TAG` | Publish after checks pass and approval is in place. |
| `accept` | Save the scores as the next baseline. |

Record each [release](https://opentaxrate.com/docs/releases) in
`client/src/lib/data-releases.json`, newest first.
