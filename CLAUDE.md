# CLAUDE.md

OpenTaxRate looks up US and Canadian sales tax rates and product taxability from published tax-agency data.
The API and CLI live in `src/`; the SvelteKit web client lives in `client/`.

## Documentation

Read the relevant subsystem note or runbook before changing code.

| Document | Use it for |
| --- | --- |
| [README](README.md) | Quick start, API examples, and doc index |
| [Architecture](docs/architecture.html) | Lookup engines, data flow, tables, and rate stacking |
| [Subsystem notes](docs/context/index.html) | [API/CLI](docs/context/api.html), [engine](docs/context/engine.html), [ranges](docs/context/range-engine.html), [maps](docs/context/map-engine.html), [geocoding](docs/context/geocoding.html), [refresh](docs/context/refresh.html) |
| [State coverage](docs/state-coverage.html) | Supported sources, state behavior, and gaps |
| [Configuration](docs/configuration.md) | Environment settings, credentials, geocoder limits, and accounts |
| [Development](docs/development.md) | Local setup and unit/database test commands |
| [Data maintenance](docs/data.md) | Refresh, schema, artifact backups, evidence archive, and releases |
| [Benchmarks](docs/benchmarks.md) | Datasets, scoring rules, and `pnpm bench` commands |
| [Fortnightly maintenance](docs/maintenance/cron.md) | Scheduled runbook, [sources](docs/maintenance/sources.md), [taxability](docs/maintenance/taxability.md), [benchmark refresh](docs/maintenance/bench-refresh.md) |
| [Tax-rule scope](docs/tax-rules.md) | Supported product/separate-tax scope and explicit limits |
| [Web client](client/README.md) | Client setup, build, fixtures, and showcase checks |
| [Self-hosted geocoders](docs/self-hosted-geocoders.html) | Self-hosted Photon/Pelias/Nominatim setup |

## Skills

Canonical skills live in `.agent-skills/` (see `.agent-skills/README.md`) and are symlinked into `.claude/skills/` (Claude Code) and `.agents/skills/` (Codex and Antigravity). `AGENTS.md` symlinks to `CLAUDE.md`.

| Skill | Use it for |
| --- | --- |
| `maintenance` | Finding the right maintenance skill. It holds the five below |
| ↳ `refresh-rates` | The fortnightly run: publications, rates, boundaries, release |
| ↳ `update-product-rules` | One cycle of improving product rules: score, fill gaps in tests, facts and law, repair, check |
| ↳ `autodiscover-product-rules` | Reading the law for taxes we miss, and writing independent test cases |
| ↳ `refresh-evidence` | Auditing the source archive or publishing missing copies |
| ↳ `roll-out-release` | Putting an approved release into production |
| `benchmark` | Measuring accuracy before and after a change |
| `explain` | Writing three-part HTML explainers using the shared HTML design |

## Research inventory

For US product research start with `artifacts/taxability/research/inventory/README.md` and [the inventory runbook](docs/maintenance/taxability.md#research-inventory). Rebuild with `python3 scripts/taxability/inventory.py`. New tuning and control runs go under `artifacts/taxability/research/runs/`. The [research layout](docs/maintenance/taxability.md#research-layout) groups inputs by purpose. Only `cache/` is disposable. Keep sealed sets closed inside mixed suites and discovery runs. Give independent authors only the inputs permitted by their skill.

## Development rules

- Update the matching subsystem note in the same change as the code it describes. Keep internal plans, research, and logs outside the public repo; trust code over stale docs.
- Return an explicit refusal when published evidence cannot settle one rate. Preserve dated source evidence and the separation between ingestion and request-time lookup.
- Measure accuracy with `pnpm bench` and the `benchmark` skill: baseline, change, compare, and keep a change only if no set's wrong answers rise.
- Use Node.js 22+ and pnpm. Run `pnpm typecheck` and relevant `pnpm test` for backend changes; run `pnpm --dir client check`, relevant `pnpm --dir client test`, and `pnpm --dir client build` (when affected) for client changes. Report any check that could not run.
- Follow `.agent-skills/shared/html-design/STYLE.md` and `template.html` when writing HTML docs or plans.
- Keep secrets in ignored env files and preserve the server's `deploy/.env` during deploys.
- Follow `docs/data.md` for production data: refresh and benchmark locally, publish a GitHub Release, then `pull` into production (never refresh/ingest on production, and never use `install` on an existing production DB).
- Record every published data release in `client/src/lib/data-releases.json` (newest first) and any new/dropped source in `docs/maintenance/feeds.json` or `watch.json`.
- Do not add co-author trailers or generated-by credits to commits. Preserve human authorship.
