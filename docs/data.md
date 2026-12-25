# Data maintenance

[← README](../README.md) · [Fortnightly runbook](maintenance/cron.md) · [Sources](maintenance/sources.md) · [Refresh architecture](context/refresh.html)

A full database load is ~5 GB (mostly street and ZIP+4 ranges). Downloaded source files stay outside Git under `artifacts/`.

## Refresh and ingest

```bash
docker compose build refresh
docker compose run --rm refresh          # all states
docker compose run --rm refresh OH TX WA # selected states
```

Refresh saves downloads in `artifacts/evidence/raw/` (`/artifacts/evidence/raw/` in Docker).

| Task | Option / command |
| --- | --- |
| Read local files | `--dir DIR` |
| Change artifact root (`evidence/`, `taxability/`, `bench/`) | `--download-dir DIR` or `OPENTAXRATE_DOWNLOAD_DIR` (default `./artifacts`) |
| Override policy or research dirs | `OPENTAXRATE_POLICY_DIR`, `OPENTAXRATE_RESEARCH_DIR` (`src/paths.ts`) |
| Reload existing sources and outlines | `--force` |
| Limit SST / Missouri history | `OPENTAXRATE_HISTORY_FROM=2024-01-01` |
| Force re-download of undated files | `OPENTAXRATE_DOWNLOAD_MAX_AGE_HOURS=0` (default 24 h; dated files are always reused) |
| Reload supplemental polygons only | `pnpm ingest [STATE...]` |
| Reload class rates from archived files | `pnpm ingest --kind class-rates [STATE...]` |
| Reload reference & custom district boundaries | `pnpm ingest --kind boundaries --year 2026 [--no-fetch]` / `--geojson FILE` |

## Database tables

Defined in `src/db/schema/` (`areas.ts`, `taxes.ts`, `ranges.ts`, `sources.ts`, `runtime.ts`).

| Table | Purpose |
| --- | --- |
| `geo_areas` | Dated outlines (`purpose = 'rate'` for general rates; reference/district outlines for separate taxes). |
| `address_ranges`, `zip_ranges` | Street and ZIP+4 ranges mapped to tax sets. |
| `tax_sets` | Co-occurring county, place, and district combinations. |
| `tax_definitions` | One row per tax key across dates, with `kind` and inherited `scopes`. |
| `tax_rates` | Dated general, product-class, `sst_food_drug`, and separate-tax (`class = 'additional'`) rates. |
| `tax_rules` | Dated, cited product taxability rules (`code=`). |
| `tax_areas` | Region inclusions and exclusions linking separate taxes to `geo_areas`. |
| `source_snapshots`, `source_shapes` | Immutable source acquisition metadata and raw imported polygons. |

## Taxability rules

Rules and separate-tax rates live in `artifacts/taxability/rules/` (`{us,ca}-*.json`, `areas.json`, `taxes.json`, `watch.json`). See [evidence/taxability/README.md](../evidence/taxability/README.md) for local restore/load steps and [docs/maintenance/taxability.md](maintenance/taxability.md) for authoring rules.

```bash
pnpm ingest --kind taxability            # validate rules, archive cited pages, load tax_rules + separate tax_rates
pnpm ingest --kind taxability --no-fetch # same using local archive only
pnpm taxability:audit                    # verify loaded rules, links, and hashes against policy files and archive
pnpm bench taxability                    # score loaded rules (docs/benchmarks.md)
```

Ingest validates all references, date overlaps, archived copies, and quote highlights before replacing `tax_rules` and additional `tax_definitions` / `tax_rates` in one transaction. Restart a running API after a local reload to clear its in-memory rule cache.

## Artifact directories

Each backed-up group under `artifacts/` has a restic tag in the private Cloudflare R2 bucket `opentaxrate-sources`.

| Directory | Contents | Restic tag |
| --- | --- | --- |
| `evidence/raw/` | Agency files, lookup responses, and cited pages | `sources` |
| `taxability/rules/` | Reviewed rules, `areas.json`, `taxes.json`, custom GeoJSON, `watch.json` | `policy` |
| `taxability/research/` | [Research inventory](maintenance/taxability.md#research-inventory), dated records, runs, examples and holdouts | `research` |
| `bench/` | Address tests: inputs, `runs/` (replays and scores), `sets/` (the dev/test view from `pnpm bench organize`) | `bench` |
| `maintenance/` | One folder per release run: checks, reports and notes | `records` |
| `archive/` | Finished one-off work, kept for reference. Nothing reads it | `records` |
| `evidence/text/`, `evidence/cache/` | Extracted text, highlight offsets, file hashes | Local only |

<details>
<summary>Older directory names</summary>

Earlier snapshots used `sources/` or `raw-sources/` (`evidence/raw/`), `taxability-data/` or `taxability-rules/` (`taxability/rules/`), and `taxability-research/` (`taxability/research/`). Keep internal paths inside `evidence/raw/` unchanged.

</details>

## Raw sources and backups

`artifacts/evidence/raw/` stores captures by URL (POST/query answers get a hashed folder with `url.txt`), older captures in `previous/`, and fetch metadata in `manifest.jsonl`. Archive issues are tracked in `KNOWN-BAD.md`, `UNINDEXED.md`, and `GAPS.md`.

File research downloads with `pnpm exec tsx src/cli.ts taxability file URL PATH` (add `--via browser` for blocked sites read in Aside) or `file-answer URL PATH --body-file FILE` for POST lookups.

### Backups

**Private backup/restore** (per tag):

```bash
BACKUP_TAG=policy scripts/backup-sources.sh artifacts/taxability/rules
BACKUP_TAG=policy scripts/backup-sources.sh --restore "$(mktemp -d)"
pnpm bench restore   # restores benchmarks and research without overwriting existing files
```

The [research layout](maintenance/taxability.md#research-layout) changed on December 24. `pnpm bench restore` normalizes old research input paths and benchmark manifest source paths in its temporary copy before merging. For a specific earlier snapshot restore the research and bench tags by ID into a separate empty directory. Run `python3 scripts/taxability/restore_layout.py PATH/TO/artifacts/taxability/research PATH/TO/artifacts/bench/sets/manifest.json` on that copy. Keep an untouched copy for replaying older scripts. Rebuild the inventory after installing the normalized data. The move lists under `runs/history/` document the two steps in order.

**Full backup + public evidence upload:** `pnpm rates backup` (and `pnpm bench backup`) snapshots all five private restic tags, then publishes source documents to the public [evidence archive](#evidence). Benchmarks and research stay private. Release publication stops if backup fails.

<details>
<summary>R2 credentials</summary>

Set `R2_ACCOUNT_ID`, `OPENTAXRATE_RESTIC_PASSWORD`, and `OPENTAXRATE_R2_ACCESS_KEY_ID` / `OPENTAXRATE_R2_SECRET_ACCESS_KEY` (fallback: `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`). Override the repo with `OPENTAXRATE_RESTIC_REPOSITORY`. `pnpm rates backup` also reads `KEYS_ENV` and `OPENTAXRATE_SECRETS_RUN`.

</details>

### Evidence

Public archive: <https://evidence.opentaxrate.com> (`evidence/worker.js`, deployed from `evidence/` via `wrangler deploy`, backed by public R2 bucket `opentaxrate-evidence`). Routes serve `/raw`, readable text with quote anchors (`/sha256/<hash>?view=text#q-<10-hex>`), URL history (`/url?u=`), and dated copies (`/<YYYYMMDD>/<url>`).

```bash
pnpm exec tsx scripts/evidence/check-evidence.mts                     # local copies, quotes, PDF text, manifest
pnpm exec tsx src/cli.ts evidence                                     # upload missing copies, text views, and marks
pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations  # verify live copies (13) and highlights (15)
```

- **Catalog size:** a Worker has 128 MB of memory, so `catalog.json` holds only each URL's captures. The rules citing a URL are in `cited/<hash>.json`, read for one page at a time. Upload before deploying a Worker that needs new files.
- **Text extraction:** stored in `artifacts/evidence/text/<sha256>.json`. Gzip responses highlight extracted text and serve raw bytes at `/raw`; `.xlsx` files extract one CSV line per row; PDFs check reading order first, then `pdftotext -layout` for table rows.
- **Scans:** machine transcripts are never evidence. Quotes read from scans must be human-verified and listed in `artifacts/taxability/rules/read-off-scans.json`.
- **Optional LLM helpers** (cached by SHA-256, require `OPENROUTER_API_KEY`, run automatically during `pnpm rates backup` when configured):

```bash
pnpm exec tsx scripts/evidence/crop-pages.mts --budget 3       # web page content crop (?view=text&full=1 bypasses)
pnpm exec tsx scripts/evidence/transcribe-scans.mts --budget 2 # two-model scan transcription (unreviewed)
pnpm exec tsx scripts/evidence/format-tables.mts --budget 2    # Markdown PDF tables (>= 99% word recall)
```

### Links

Check internal docs, built client links, and cited URLs (report written to `/tmp/otr-links/report.md`):

```bash
pnpm --dir client build
pnpm exec tsx --env-file-if-exists=.env scripts/evidence/check-links.mts --db "$RELEASE_DB"
```

Add `--internal-only` for fast local link checks or `--self-test` for offline tests. Add `--write-offline` to update `client/src/lib/offline-originals.json` (marks a URL offline only after two gone checks ≥ 3 days apart; never on 403/5xx/timeouts).

## Snapshots and releases

**Never refresh or ingest on production.** Build and benchmark locally, publish to GitHub Releases, then pull on production.

```bash
pnpm rates status                      # newest release vs. what production runs and serves
pnpm rates snapshot [--check]          # dump published tables to data/opentaxrate-DATE.dump
pnpm rates publish [TAG]               # backup, snapshot, and publish GitHub Release (default data-DATE)
pnpm rates pull TAG --prod             # load release TAG into production (never use install on prod)
pnpm rates pull TAG --local [--db D]   # load release TAG locally to inspect
pnpm rates load DUMP [--db D]          # replace published data from a local dump
pnpm rates install DUMP|URL            # initialize a new, empty database (replaces all tables)
pnpm rates restore TAG|DUMP --db D     # restore into a separate database D
```

### Release checks

1. **Snapshot:** `pnpm rates snapshot --check` verifies schema invariants and ensures private account, billing, request, and cache tables (`EMPTY_TABLES`) are empty in the dump.
2. **Publish:** verify `/v1/coverage`, benchmarks, and `gh auth status`. `publish` backs up private restic tags and public evidence before uploading the dump and SHA-256 checksum.
3. **Deploy before pulling:** production migrations must match the dump's migration count. If migrations changed, deploy code (`scripts/deploy.sh`) before `pnpm rates pull TAG --prod`.
4. **Atomic load:** `pull` updates only published tax tables inside a transaction, refreshes statistics, updates `DATA_RELEASE`, and restarts the API. `pull --prod` first checks for 8 GB of free disk, and afterwards removes older dumps from the server that GitHub holds byte for byte.

<details>
<summary>Rebuilding from scratch or bringing a release forward</summary>

- **Rebuild an empty database:** create a new local DB → `pnpm migrate` → restore `evidence/raw/` and `taxability/rules/` → `pnpm refresh` → `pnpm ingest --kind boundaries --year 2026 --no-fetch` + `--geojson` for each custom district → `pnpm ingest --kind taxability --no-fetch` → `pnpm taxability:audit` → compare hashes (`scripts/content-hashes.sql`) and benchmark.
- **Bring a release forward:** `MAINT_RUN=RUN pnpm rates maintain prepare TAG` → diff `sales_tax_data_releases` against your working DB to see which states moved → refresh those states from saved downloads (`OPENTAXRATE_DOWNLOAD_MAX_AGE_HOURS=1000000 pnpm refresh <STATES>`; note AK/CO live services carry forward unchanged unless refreshed online) → load boundaries, class rates, and taxability → `maintain check` + `scripts/content-hashes.sql` diff → benchmark & publish.
- **Legacy migration 0024/0025 upgrades:** back up with `pg_dump -Fc`, test on a clone with `pnpm migrate` (or `scripts/migrate-0024.sql` for 0020–0023 clones before 0025), and `pnpm taxability:audit`.

</details>

## Maintenance runs

Follow [docs/maintenance/cron.md](maintenance/cron.md) and `.agent-skills/maintenance/SKILL.md`. Record every published release in `client/src/lib/data-releases.json`, newest first.

| Command | Action |
| --- | --- |
| `pnpm rates maintain prepare [TAG]` | Restore and migrate the latest release into `opentaxrate_maint_<run>`. |
| `pnpm rates maintain update [STATE...]` | Refresh rates, polygons, reference/custom boundaries, and rules. |
| `pnpm rates maintain taxability` | Refetch cited and watched taxability pages. |
| `pnpm rates maintain taxability-check` | Validate, test, audit, and gate taxability rule changes. |
| `pnpm rates maintain check` | Run invariants and diff all rates against baseline. |
| `pnpm rates maintain bench` | Score fresh points and standing address/taxability sets. |
| `pnpm rates maintain publish TAG` | Back up and publish release past gates. |
| `pnpm rates maintain accept` | Save current bench scores as `artifacts/maintenance/accepted`. |
| `pnpm rates maintain drop` | Drop the local run database once production serves the release. |
