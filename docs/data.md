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

### Optional reloads

- `pnpm ingest` reloads supplemental polygons. Refresh checks each shape
  against dated codes and rates. If validation fails, the prior index stays in place.
- `pnpm ingest --kind class-rates [STATE...]` reloads restaurant and grocery
  rates from archived files. [Class rates](context/refresh.html#class-rates) never affect general rates.

<details>
<summary>Boundary coverage and gaps</summary>

- Missouri and Utah use local outlines with dated DOR/SST rates. Missouri
  uses the May 2023 MSDIS snapshot before any optional `STATE_LOOKUPS=MO` fallback.
- Minnesota and Washington use each quarter's published areas from `OPENTAXRATE_HISTORY_FROM`.
- Verified combinations missing from boundary files get a new area.
  Unverified features get a `held:` marker in `rate_boundaries`.
  Nearby lookups decline or, in California, ask CDTFA.

See [supplemental sources](../src/ingest/supplemental-sources.ts) for known gaps.

</details>

## Tax tables and boundaries

For an address, the rate engine finds a set of jurisdictions and their rates.
For an item, the product engine checks the rules for those taxes. An additional
tax can depend on the seller’s location. Both lookups share one polygon table.

| Table or view | Question it answers |
|---|---|
| `geo_boundaries` | Which dated outlines contain this point? |
| `rate_boundaries` (view) | Which outlines can the general rate engine use? |
| `tax_street_ranges`, `tax_zip_ranges` | Which jurisdiction set covers this address range? |
| `tax_jurisdiction_sets` | Which county, place and districts occur together? |
| `tax_jurisdictions` | What names and IDs did the publisher give them? |
| `tax_rates`, `tax_class_rates` | What general and product-class rates apply on this date? |
| `product_tax_rules` | How does a particular tax treat the item? |
| `tax_boundary_links` | Which regions include or exclude this additional tax? |

For example, this query shows the two Chicago restaurant outlines. A sale in
either county can match the same rule. The conditions determine eligibility.
Use the transaction date in place of the example date.

```sql
SELECT r.tax, r.code, b.name, b.region, r.conditions
FROM product_tax_rules r
JOIN tax_boundary_links l ON (l.tax, l.version) = (r.tax, r.area_version)
JOIN geo_boundaries b USING (state, kind, region)
WHERE r.tax = 'IL:additional:x:0160001:restaurant'
  AND r.code = 'food.prepared.dine_in' AND NOT l.excluded
  AND DATE '2026-12-17' BETWEEN r.starts_on AND r.ends_on
  AND DATE '2026-12-17' BETWEEN b.starts_on AND b.ends_on;
```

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
pnpm ingest --kind taxability            # check the files, archive cited pages, replace product_tax_rules
pnpm ingest --kind taxability --no-fetch # the same, fetching nothing; lists pages the archive lacks
pnpm bench taxability                    # score the loaded rules (docs/benchmarks.md)
```

Conditional rules store [structured decisions](maintenance/taxability.md#record-how-the-engine-can-decide-each-case)
beside the wording in the existing `conditions` JSON column. Reingest after
changing a decision. An older snapshot without this metadata still supports
ordinary lookup and leaves that decision open on the structured path.

Ingest validates all rules, including references and date overlaps, before
replacing `product_tax_rules` in one transaction. It fetches missing citations
and reports unavailable pages without dropping rules.

Releases include the table. Restart the API to reload it.

## Artifact directories

Under `artifacts/`, each backed-up group has a restic tag in the private R2 bucket `opentaxrate-sources`.

| Directory | Contents | Tag |
| --- | --- | --- |
| `evidence/raw/` | Agency files, responses and citations | `sources` |
| `taxability/rules/` | Reviewed rules, area mappings and watch list | `policy` |
| `taxability/research/` | Examples, holdouts and analysis scripts | `research` |
| `bench/`, `tuning/` | Benchmarks, recorded answers and results | `bench` |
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
`taxability file-answer URL PATH --body-file F`.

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
the quote's SHA-256.

- **Text** comes from the archived file. Extracts live in `artifacts/evidence/text/<sha256>.json`.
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
| Text | Check quotes against `pdftotext` output in reading order. Retry without hyphens for line breaks. |
| Layout | Inspect printed columns with `pdftotext -layout`. |
| Formatted | Read machine-generated tables. Verify them against the PDF. |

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
