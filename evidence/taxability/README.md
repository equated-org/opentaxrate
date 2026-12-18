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
pnpm ingest --kind boundaries --geojson artifacts/taxability/rules/il-mpea-2026-12-17.geojson
pnpm ingest --kind boundaries --geojson artifacts/taxability/rules/mn-districts-2026-12-17.geojson
pnpm ingest --kind boundaries --geojson artifacts/taxability/rules/al-county-lodging-2026.geojson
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

Its own dated rates go in `taxes.json`, with the page stating each, and
its rules say `taxable` where it applies
([separate-tax rates](../../docs/maintenance/taxability.md#separate-tax-rates)):

```json
[{"tax":"IL:additional:example","rates":[{"rate":0.005,"from":"2026-01-01","source":{"url":"https://example.gov/notice"}}]}]
```

Census references use `census:<kind>:<full GEOID>`. Plain identifiers
select existing rate shapes by state and kind. The Chicago mapping uses two
Illinois outlines for the Cook and DuPage pieces for restaurant and soft
drink taxes. The separate `IL:additional:mpea` key uses the three polygons
from the [IDOR layer](https://aglomaps.revenue.illinois.gov/arcgis/rest/services/MPEA/MapServer/0).
The December 17 capture covers November 3 through December 31, 2026 in
this package. These are review limits. The service labels mention Q1 and
Q2 and do not establish legal effective dates. Compare the current
[IDOR descriptions](https://tax.illinois.gov/research/taxinformation/sales/mpea.html)
and seller checks before extending coverage. Keep previous editions.

The Minnesota file includes the existing Minneapolis downtown district,
two exclusions and Giants Ridge clipped to Biwabik. See the saved inputs
and manifest in `districts/mn-2026-12-17/` under the policy directory.
The mapped dates run from each rule’s first reviewed November date through
December 2026. Recheck the map before extending them. The optional
`uncertaintyMetres` allowance is 60 m for the generalized downtown perimeter
and 20 m for each exclusion and Giants Ridge. These are conservative
implementation choices. Add the geocoder margin before testing each edge.

The Alabama county lodging file intersects the archived 2026 Census county and municipal outlines where the Department of Revenue defines a county lodging rate by a municipality’s corporate limits. The inputs, digests and derivation are recorded in `districts/al-county-lodging-2026/manifest.json`. The Baldwin County district has known municipal inclusions and a further inclusion whose boundary remains unresolved. Locations outside the known inclusions can therefore require more geographic research.

The Elmore County lodging file uses eight county and municipal intersections from the same dated Census inputs. The manifest in `districts/al-elmore-lodging-2026/` records the inputs and digests. The published municipal police jurisdiction and cooperative district boundaries still require evidence. Their possible inclusion and exclusion links preserve the unresolved areas.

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

The seller point must be inside each applicable outline. Each separate tax applies
once. Only a confirmed seller location settles these on-site amounts.
A location inside a link marked `"excluded": true` is outside that tax.
Fairfax County uses this for Clifton, Herndon and Vienna.

Run `pnpm taxability:audit` against the imported database to compare every
authored field, citation and active link. A date argument selects the shape
audit day. The watch list, reviewer scan notes and evaluation fixtures stay
outside the serving database. Old mapping versions remain in the link table.
Only the version on the loaded rules participates in the lookup.
