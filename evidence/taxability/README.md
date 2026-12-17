# Taxability and shared boundaries

Edit rules in `artifacts/taxability/rules/` or set `OPENTAXRATE_POLICY_DIR` to a restored copy.
See the [directory map](../../docs/data.md#artifact-directories) for sources and research.
`pnpm taxability:index` builds the website’s public index of codes, titles, URLs and counts.

## Restore and load locally

With [backup credentials](../../docs/data.md#backups) set, restore the latest
`policy` snapshot. To select a snapshot, append its ID after `"$target"`.

```sh
target=$(mktemp -d)
BACKUP_TAG=policy scripts/backup-sources.sh --restore "$target"
package=$(find "$target" -type d \( -path '*/artifacts/taxability/rules' -o -path '*/artifacts/taxability-rules' \) -print -quit)
mkdir -p artifacts/taxability
test -d "$package" && test ! -e artifacts/taxability/rules && cp -R "$package" artifacts/taxability/rules
pnpm migrate
pnpm ingest --kind boundaries --year 2026
pnpm ingest --kind taxability
pnpm taxability:geo
pnpm bench taxability
```

Add `--no-fetch` to each ingest for archived inputs. The geographic
benchmark also expects the private benchmark snapshot and archived pages.
Use `pnpm exec tsx src/cli.ts taxability verify --since DIR` to compare with
a separate accepted package. Restart a long-running API after replacing data.

## How location affects the price

General sales tax uses the existing rate tables. A product rule can exempt
or change a component. An independently imposed charge has its own tax key.
The key joins the product and effective dates to one or more outlines.
For example, an illustrative citywide mapping in `areas.json` would be

```json
[{"state":"IL","area":"chicago","kind":"place","ids":["census:place:1714000"],"taxes":["IL:additional:example"]}]
```

Census references use `census:<kind>:<full GEOID>`. Plain identifiers
select existing rate shapes by state and kind. The Chicago mapping uses two
Illinois outlines for the Cook and DuPage pieces. A match makes the levy
a candidate. It cannot establish eligibility for a smaller MPEA area.

For a custom district keep the dated GeoJSON inside the policy package and run
`pnpm ingest --kind boundaries --geojson artifacts/taxability/rules/district.geojson`.
Use a WGS84 FeatureCollection with Polygon or MultiPolygon features in
longitude, latitude order. Each feature needs properties `id` (starting
with `custom:`), `name`, `state`, `source` (publisher URL), `startsOn` and
`endsOn` (inclusive ISO dates). Reference the ID with kind `district`.
Use a distinct ID for each piece. Overlapping pieces charge the same tax once.

Send `site=seller` or CLI `--site seller` for on-site sales. When the
seller is unknown, a destination alone cannot settle a seller-based tax.
An uncertain edge or unavailable edition can also leave the rate unresolved.
The reference year describes an edition. Verify the effective dates and
legal boundaries separately, especially after annexations.

## Example of two independent charges

For an ordinary on-site restaurant meal in Carmel, Indiana, the package
uses two entries in `areas.json`.

```json
[
  {"state":"IN","area":"Hamilton County","kind":"county","ids":["census:county:18057"],"taxes":["IN:additional:hamilton-fab"]},
  {"state":"IN","area":"Carmel","kind":"place","ids":["census:place:1810342"],"taxes":["IN:additional:carmel-fab"]}
]
```

The [Indiana rate table](https://www.in.gov/dor/i-am-a/business-corp/food-and-beverage-tax/)
lists each charge separately. Boundary ingestion reads the Census shapefiles
and writes a dated PostGIS MultiPolygon for each region. Policy ingestion
expands each tax and region combination into a link. Each dated product
record from `us-IN.json` retains its conditions and citations in JSONB.
The linked records share a mapping version. Neither rule contains coordinates.

The seller point must be inside each applicable outline. Each levy applies
once. Only a confirmed seller location settles these on-site amounts.
A location inside a link marked `"excluded": true` is outside that levy.
Fairfax County uses this for Clifton, Herndon and Vienna.

Run `pnpm taxability:audit` against the imported database to compare every
authored field, citation and active link. A date argument selects the shape
audit day. The watch list, reviewer scan notes and evaluation fixtures stay
outside the serving database. Old mapping versions remain in the link table.
Only the version on the loaded rules participates in the lookup.
