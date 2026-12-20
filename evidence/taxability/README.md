# Taxability policy and shared boundaries

Rules, area mappings, separate-tax rates, and custom districts live in `artifacts/taxability/rules/` (override with `OPENTAXRATE_POLICY_DIR`). See the [artifact directory map](../../docs/data.md#artifact-directories) for backups and research.

## Restore and load locally

With [R2 backup credentials](../../docs/data.md#backups) configured, restore the latest `policy` snapshot and load boundaries and rules:

```bash
target=$(mktemp -d)
BACKUP_TAG=policy scripts/backup-sources.sh --restore "$target"
package=$(find "$target" -type d \( -path '*/artifacts/taxability/rules' -o -path '*/artifacts/taxability-rules' \) -print -quit)
mkdir -p artifacts/taxability
test -d "$package" && test ! -e artifacts/taxability/rules && cp -R "$package" artifacts/taxability/rules

pnpm migrate
pnpm ingest --kind boundaries --year 2026
for f in artifacts/taxability/rules/*.geojson; do
  [ -f "$f" ] && pnpm ingest --kind boundaries --geojson "$f"
done
pnpm ingest --kind taxability
pnpm taxability:audit
pnpm bench taxability
```

Add `--no-fetch` to use only archived inputs. Run `pnpm taxability:index` to rebuild the website's public index of codes and sources. Restart a running API after reloading data.

## Separate taxes and area mappings

General sales tax uses standard rate tables (`geo_areas` with `purpose = 'rate'`). A separate local or state tax (e.g., restaurant, lodging, parking) uses its own key (`XX:additional:<tag>`) across three files:

1. **`areas.json`** — maps the tax key to dated outlines (Census references `census:<kind>:<GEOID>`, existing rate shapes, or custom `district` IDs). Add `"excluded": true` to carve out cities/towns outside a county levy:

```json
[
  {"state":"IN","area":"Hamilton County","kind":"county","ids":["census:county:18057"],"taxes":["IN:additional:hamilton-fab"]},
  {"state":"IN","area":"Carmel","kind":"place","ids":["census:place:1810342"],"taxes":["IN:additional:carmel-fab"]}
]
```

2. **`taxes.json`** — lists each tax's dated rates (or fixed `amount`/`per`), display name, optional `shared` rule keys, optional `sourcing`, and verbatim cited source ([separate-tax rates](../../docs/maintenance/taxability.md#separate-tax-rates)):

```json
[
  {"tax":"IL:additional:example","name":"Example local tax","rates":[{"rate":0.005,"from":"2026-01-01","source":{"url":"https://example.gov/notice","quote":"0.5% tax"}}]}
]
```

3. **`{us,ca}-*.json`** — product rules specifying which codes are `taxable`, `exempt`, or `conditional` under that tax key (or its `shared` key).

## Custom district GeoJSON

Keep custom district GeoJSON files in `artifacts/taxability/rules/` (with raw publisher inputs and manifests under `districts/`) and load them with `pnpm ingest --kind boundaries --geojson FILE`.

Requirements:
- WGS84 `FeatureCollection` of `Polygon` or `MultiPolygon` features (longitude, latitude order).
- Required properties per feature: `id` (prefixed `custom:`), `name`, `state`, `source` (publisher URL), `startsOn`, `endsOn` (inclusive ISO dates), and optional `uncertaintyMetres`.
- Reference in `areas.json` with `"kind": "district"`. Overlapping pieces charge the same tax once.

## Lookup and verification

- Pass `site=seller` (CLI `--site seller`) for on-site sales; seller-sited separate taxes stay unresolved without a confirmed seller location.
- Run `pnpm taxability:audit` to check every loaded rule, citation, hash, and active area link against the database and archive.
- Run `pnpm taxability:geo` to verify custom district outlines and edge fixtures.
