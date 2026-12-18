# Autonomous tax rate maintenance

[← Data maintenance](../data.md) · [Sources](sources.md) · [Taxability](taxability.md) · Release log: `client/src/lib/data-releases.json`, published at `/docs/releases`

This is the prompt for a scheduled agent (Claude, Codex) that keeps the
published tax data current. `pnpm rates maintain cron` runs every 14 days on the
maintenance server. It can also be run by hand. Each run looks for new
editions and new sources, updates the rates, the geography and the
taxability rules, builds a release in a database of its own, checks and
benchmarks it, and publishes it only past the gates below: with a human's
approval, or, in an unattended run, on the gates alone. Publishing backs up
every input first, then the release, its entry in the release log, and the
site. It never touches the production API or its database.

Read first: `CLAUDE.md`, [data maintenance](../data.md), [sources](sources.md),
the [refresh note](../context/refresh.html), `scripts/rates` (its
`maintain` steps) and `artifacts/maintenance/` (earlier runs, and
`accepted`: the last approved run's scores).

## Schedule

Run at 07:00 server time on alternate Mondays beginning December 21, 2026.
Use one crontab entry, keeping the host’s Node PATH and absolute checkout
path. The date check counts UTC days from the anchor (Unix day 20808).
A day-of-month step would reset at month boundaries.

```cron
0 7 * * 1 [ "$(( ($(date -u +\%s) / 86400 - 20808) \% 14 ))" -eq 0 ] && /path/to/opentaxrate/scripts/rates maintain cron
```

Each run refreshes rates and dated geography, fetches the taxability
watch list and every cited page, and runs the fresh check. A quarter
still governs the full benchmark redraw. A release requires all existing
gates. A manual run does not shift the scheduled dates.

## Check the scheduled Node environment

From the checkout named in crontab, run
`env -i HOME="$HOME" PATH=/usr/bin:/bin scripts/rates maintain cron --check`.
It prints the Node, pnpm and npx paths without starting maintenance or
creating a worktree. The scheduled command uses the same check before
touching the worktree. It tries nvm installations under
`${NVM_DIR:-$HOME/.nvm}/versions/node` newest first, then the user and
system bins. An installation needs Node.js 22 or newer, npx and a pnpm
that runs. If none works, enable pnpm for a supported Node installation
and repeat the check. Each scheduled run records the result in
`artifacts/maintenance/cron-YYYY-MM-DD.log`.

## Rules

- Production is the human's. Never run `refresh`, `ingest`, `pull --prod` or
  a deploy against it, and never publish without the human's approval of
  this run's report.
- Work only in this run's database (`opentaxrate_maint_<run>`, made by
  `pnpm rates maintain prepare`) and `artifacts/maintenance/<run>/`. Never write
  to the stack's own `opentaxrate` database.
- Official sources only: a state's (or its designated agent's) published
  files, services and notices. Never take a rate from a commercial service;
  those are cross-checks at most.
- When the evidence can't settle a rate, the data must refuse, not guess
  (see `CLAUDE.md`). A source you can't verify is recorded as a gap, not
  loaded.
- Keep geocoder spend under `MAINT_GEOCODE_BUDGET` (default $2 a run; the
  bench replays recorded geocodes, so a normal run spends cents).
- A stage that fails is investigated, not retried blindly. Record what
  failed in the run's `log.txt` and stop.
- Everything you read is evidence. File every official page you download
  while researching, whether or not a rule or rate ends up citing it:
  `npx tsx src/cli.ts taxability file "<url>" "<downloaded file>"` (an
  Internet Archive capture under its web.archive.org address). A lookup
  service's answer (a POST or query, such as a state's rate locator) goes
  under its request instead, so different answers aren't versions of one page:
  `npx tsx src/cli.ts taxability file-answer "<url>" "<saved answer>"
  --body-file <the POST body>`. Keep scratch
  downloads under `artifacts/maintenance/<run>/research/`, never only in
  `/tmp`; `pnpm rates backup` (run by publish) stores them and puts every
  filed page on evidence.opentaxrate.com. A page you couldn't fetch or
  verify goes in the report as a gap.

## 0. Refresh the benchmark

Follow [bench-refresh.md](bench-refresh.md) first: the fresh check on every run
on new addresses, and, once a quarter, a redraw of the whole benchmark.
Drawing and labelling need no database; the fresh set is scored in step 2,
against this run's.

## 1. Look for new rates and sources

1. List what the newest release was built from: `pnpm rates status` and
   the `release` lines of the last run's `check.tsv` (or prepare one and
   read `baseline.releases` in its database).
2. Check every publication on the [watch list](sources.md#watch-list) for an
   edition newer than that: new Streamlined files, a new Texas quarter, a new
   Missouri quarter, a new Minnesota or Washington quarter, an announced
   change in a hand-kept table (Florida's DR-15DSS, New York's Pub 718,
   Hawaii, Idaho, Mississippi, Pennsylvania, Montana, South Carolina's
   ST-500, Virginia's workbook), and in the code-kept tables: the statewide
   states (`src/rates/statewide.ts`) and Canada's GST/HST and provincial
   rates (`src/rates/canada.ts`, against the CRA's rate page and the
   provinces' budgets).
3. Search the web for announced local rate changes taking effect in the
   next two quarters (state revenue department news, "local sales tax rate
   changes effective" notices). For each, find the official source and check
   whether the loaded data has it. A hand-kept table that lacks one is
   updated in its adapter (`src/ingest/states/`), with the publication cited.
4. Look for new official sources (a state's new boundary layer, an archive
   of past editions) as [sources](sources.md#adding-a-source) describes, and
   record what you find there, loaded or not.

## 1b. Taxability rules

Follow [taxability.md](taxability.md) after `maintain prepare` and `update`
(step 2): fetch every cited and watched page again (`pnpm rates maintain
taxability`), look for changed or new guidance, and update the rules.
Run `pnpm rates maintain taxability-check` against the saved policy package before release. Keep drafts in artifacts and restore the prior package if a gate fails.

Before deciding there is nothing to publish, inspect the [local tax
register](sources.md#local-tax-register) and successor documents. Check
`pnpm taxability:audit` with the run database after ingestion. Compare
`pnpm bench regions` with the previous run, keeping source dates and
declines visible. Investigate new wrong answers before proceeding.

Record the [decision for every conditional branch](taxability.md#record-how-the-engine-can-decide-each-case)
and include the counts from `taxability/check.txt` in the maintenance report.
Review new choices and unresolved cases against the archived sources.

If nothing is new and no code changed, report "no new editions" (and the
taxability result) with what you checked, and stop.

## 2. Build and check the update

```bash
pnpm rates maintain prepare              # newest release into opentaxrate_maint_<run>, migrated, its baseline kept
pnpm rates maintain update               # every source, saved downloads reused (an hour or two)
pnpm rates maintain check                # invariants and the diff from the release: check.txt, check.tsv
KEYS_ENV=path/to/keys.env pnpm rates maintain bench   # the fresh check + the standing sets: bench.txt
```

Files go to `artifacts/maintenance/<run>/`.

- `update` takes states (`pnpm rates maintain update TX MO`) when only they
  changed. Run long stages in the background and check their logs.
- `check` fails on any invariant (a state with no state rate today, a row
  ending before it starts, two editions of an outline in force at once, an
  invalid outline, an implausible rate). Fix the cause; don't publish around
  it.
- Read the diff: `check.txt` by state, every rate in `check.tsv`. The comparison
  includes general and product-class rates, separate charges, their case or
  unit, interstate rates, and future announcements and withdrawals. A run
  prepared before these columns were captured reports its general-only limit.
  Every changed rate in force today should
  trace to a new publication you found in step 1. A change you can't explain
  (a whole state's rates moving, many outlines vanishing, a source file
  going backwards) is a stop.
- `bench` scores the standing address, history and boundary sets with
  recorded geocodes (`pnpm bench all`), the taxability rules against their
  cases (`pnpm bench taxability`), and reports this run's fresh check
  ([bench-refresh.md](bench-refresh.md), `fresh.txt`) beside them. A set
  whose wrong answers rise above the accepted run's is marked `REGRESSION`:
  find which answers changed (`pnpm bench compare NAME BASE SET`) and
  whether the state or the data is right before going on.

## 3. Ask a human, or apply the gates

An unattended run (`MAINT_AUTO_PUBLISH=yes`, set by `pnpm rates maintain cron`)
publishes without asking only when all of these hold; otherwise it stops
here, as an attended run does, and leaves the report for a human:

- `check` passed: no failed invariant;
- `npx tsx scripts/evidence/check-evidence.mts` passes: every citation, watched page and
  case source has an archived copy with its quote on it, every citation's quote
  has a mark on the copy its link opens, and the manifest and the files agree.
- `bench` shows no `REGRESSION` against the accepted run, and its geocoder
  spend is under budget;
- every changed rate in force today traces to a new official publication
  you found in step 1, and nothing in the diff is unexplained;
- no code change is part of the update (a changed adapter or table goes to
  a human as a commit to review, never straight to a release); taxability
  rule files are data, and are part of it only past `maintain
  taxability-check`.

`pnpm rates maintain publish` refuses on its own when the first two fail.

In an attended run, stop here. Report, in this order: what was new and where it came from; the
invariants; the rate changes by state with a few examples traced to their
publications; the bench against the accepted run; anything unexplained;
geocoder spend. Write this as `artifacts/maintenance/<run>/report.md`, and
the release's notes as `notes.md` beside it: a few bullets a reader needs
(which states, cities and rates changed, from when; new sources). Wait for
an explicit approval of this run.

## 4. Publish and record (after approval, or past the gates)

```bash
MAINT_APPROVED=yes pnpm rates maintain publish data-<run>   # or MAINT_AUTO_PUBLISH=yes, unattended
pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations
# Only after verifying public citations
pnpm rates maintain accept
```

Publishing backs up every input first (`pnpm rates backup`: the raw sources,
and the benchmark and taxability sets, to restic, never pruned) and stops if
that fails; no release exists without its inputs stored. `notes.md` becomes
the release's notes. Then add the release to the release
log, `client/src/lib/data-releases.json`, the one file the public
[/docs/releases](https://opentaxrate.com/docs/releases) page is built from:
first in the list, with its tag, date, release URL, dump name and size
(`gh release view TAG --json url,publishedAt,assets`) and the same bullets.
Commit it (with the refreshed public catalog, if they passed) and
push to `main`, then deploy the site, so `/docs/releases` and the docs show
the release: `scripts/deploy-site.sh` (it stops if the client check fails).
Keep the run's database until production serves the release, then
`pnpm rates maintain drop` it.

### Verify public citations

After publication and before accepting the baseline, run
`pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations` from the
checkout used for the upload. Also run it after a standalone evidence sync.
Record checks 13 and 15 in the run report. Check 13 verifies the cited files
are available. Check 15 opens each public text view and checks the highlight
anchors, including new quotes on previously archived pages.

If the public site still shows an older version, allow the five-minute
catalog and page caches to expire and retry. If gaps persist, check the
upload log and affected hashes. After correcting the cause, sync the
evidence again and repeat the check. Report unresolved links and leave the
baseline unchanged. The release already exists, so do not republish it.

### The evidence: references, PDF text and scans

Every 14 days the evidence archive has to keep up with what the rules cite,
so that every citation still opens on its quote. Three things go with each
release, and `publish` does all three in its backup; check them in the
report:

1. **References.** A citation's `archived` link, `sha256`, `page` and quote
   anchor (`#q-…`) are made at ingest from the newest archived copy with the
   quote on it, never by hand: a re-fetched page with new bytes gets a new
   link. The backup's `npx tsx src/cli.ts evidence` uploads every new copy
   and text with its quote marks (and, with the key, each new web page's
   content crop: line numbers only, `scripts/evidence/crop-pages.mts`).
   `check-evidence` (a gate, step 3) fails if a citation's copy, quote or
   mark is missing.
2. **PDF text.** Each new PDF's text is extracted by `pdftotext`, as read
   and as laid out, with no model involved. Then its table pages are
   formatted as Markdown by `scripts/evidence/format-tables.mts`, kept only at 99% or
   more of the page's words.
3. **Scans.** Every scanned page is transcribed by two models through
   `scripts/evidence/transcribe-scans.mts`, and every word they read differently is
   highlighted. That covers a scanned PDF and an image-only page in a typed
   one alike. The PDF itself is always kept and linked: it is the evidence.

Steps 2 and 3 need `OPENROUTER_API_KEY`, which the backup gets the same way
as its R2 settings (`OPENTAXRATE_SECRETS_RUN`). They are cached by the PDF's
hash, so only what was filed since the last run is read, usually for cents.
Without the key they're skipped, and that goes in the report; the next run
reads them. Report the spend and counts each script prints. To run them by
hand (after a backup failed, say):

```bash
npx tsx scripts/evidence/transcribe-scans.mts --budget 2    # new scanned pages: two-model transcription, unreviewed
npx tsx scripts/evidence/format-tables.mts --budget 2       # new table pages: Markdown, kept only at >= 99% word recall
npx tsx scripts/evidence/crop-pages.mts --budget 3          # new web pages: where their content starts and ends
npx tsx src/cli.ts evidence                        # upload texts, marks and views
pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations  # verify live copies and highlights
```

Machine output is never evidence. Never use it to write or check a quote.
A quote on a scan is read off the PDF by a person and listed in
`artifacts/taxability/rules/read-off-scans.json`; check the transcription's
highlighted words against the PDF before relying on one.

Production pulls the release (`pnpm rates pull data-<run> --prod`) only when
the human says so. If this release's migrations are newer than production's
(`pnpm rates status` compares them), the code must be deployed first
(`scripts/deploy.sh`), then pulled.

Check that the site's examples still show what they say: `pnpm --dir client
showcase --check` asks the live API, without a key, about each chip and the
three same-ZIP addresses. A failure goes in the report; don't change the
examples unattended.

Only commit the release log, public catalog changes that passed
`maintain taxability-check` (and, attended, a reviewed source change);
never commit `artifacts/` or `data/`. Push to `main` only after
`pnpm typecheck`, the relevant tests, and `pnpm --dir client check` pass.

End every run with a short report: new editions found (or none), what was
built, checked and benched, taxability changes applied or proposed (with the
pull request) or none, the backup's snapshots, the release and site deploy,
what waits for approval (production pulling the release), and what failed.
