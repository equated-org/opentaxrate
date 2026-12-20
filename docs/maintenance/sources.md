# Tax data sources

[← Maintenance](cron.md) · [State coverage](../state-coverage.html) · [Data maintenance](../data.md)

OpenTaxRate combines official tax rates, street ranges, geographic boundaries, and cited taxability rules. Every lookup response names its `source` and `match` method; `GET /v1/coverage` reports what a running instance has loaded; `https://opentaxrate.com/sources` lists every cited taxability page; `https://evidence.opentaxrate.com` serves the archived copies.

## Source roles

| Role | Publishers | Key limits to check |
| --- | --- | --- |
| Rates | State tax agencies, Streamlined Sales Tax (SST), designated services | Edition, tax type, effective interval, local exceptions |
| Tax boundaries & ranges | State/local agencies, SST boundary files | Missing streets/districts, conflicting placements, dated history |
| Reference geography | [Census TIGER/Line](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html) (state, county, place, cousub, ZIP, street names) | Administrative lines are not always tax lines; ZIPs do not set one rate |
| Geocoding | Configured geocoders | Precision, disagreement near lines, provider [terms](../configuration.md#geocoding) |
| Validation labels | Official state lookup services & published tables | Supported query dates, shared sources with ingestion |

## Where sources are declared in code

| Kind | Declared in | Loader |
| --- | --- | --- |
| Streamlined (24 states) rates & boundaries | `latestSstFiles` in `src/ingest/downloads.ts` | `loadSstState` |
| Missouri quarterly rates, boundaries & archive | `src/ingest/missouri.ts` | `loadSstState` |
| Municipal road-range overrides (e.g. VT E911) | `src/ingest/road-range-sources.json` | `loadRoadRanges`, `loadSstState` |
| Map-state rates & outlines | `src/ingest/states/*.ts` (`GEO_STATES`) | `loadGeoState` |
| Hand-kept rate tables (FL, HI, ID, MS, NY, PA, MT, SC, VA) | Adapter tables & `publications` in `src/ingest/states/` | `loadGeoState` |
| Product class rates (AZ, AL, IL, UT) | `CLASS_RATE_SOURCES` in `src/ingest/class-rates.ts` (+ `utah.ts`) | `loadClassRates` |
| Statewide US & Canadian rates | `src/rates/statewide.ts`, `src/rates/canada.ts` | Request-time (no ingest) |
| Census outlines, ZIP areas, street names | `src/ingest/downloads.ts` | `loadTigerShapes`, `zip-areas.ts`, `street-names.ts` |
| Supplemental tax polygons (CA, MN, WA, NE, SD, VT, IA, …) | `SUPPLEMENTAL_POLYGONS` in `src/supplemental-sources.ts` | `refreshSupplemental`, `indexVerifiedPolygons` |
| Range-state tax polygons (UT, MO) | `src/range-polygon-sources.ts` | `loadRangePolygons` |
| Known unacquired sources | `SOURCE_ACQUISITION_GAPS` in `src/supplemental-sources.ts` | None |
| Benchmark labellers | `artifacts/bench/oracles/`, `artifacts/bench/reference/` | [bench-refresh.md](bench-refresh.md) |

Every downloaded input is archived under `artifacts/evidence/raw/` ([data.md](../data.md#raw-sources-and-backups)).

## Watch list

Check these recurring feeds every 14 days during Step 1 of [cron.md](cron.md). Load announced future-dated changes as soon as published.

| Feed | Cadence | Where to check |
| --- | --- | --- |
| SST rate & boundary files (24 states) | Quarterly (~2 months ahead) | `streamlinedsalestax.org/ratesandboundry` (`latestSstFiles`) |
| SST Taxability Matrices & CoCs | Annual / revised | [SST OTM](https://sst.streamlinedsalestax.org/otm) & [form version API](https://sst.streamlinedsalestax.org/api/forms/VersionList/FormType/1) |
| Missouri DOR rates & boundaries | Quarterly | `dor.mo.gov` sales/use documents & `archived-reports` |
| Texas Comptroller EDI rates, boundaries & local hotel reports | Quarterly (hotel: annual) | `comptroller.texas.gov` (`Sales_Tax_Boundaries`); `data.texas.gov` local hotel reporting |
| Colorado & Alaska rate services | Continuous (dated) | `salestaxlookup.colorado.gov`, `alaska.atr.avalara.com` |
| Minnesota & Washington tax-area layers | Quarterly | ArcGIS `MN_SERVICES` (`locgnrl_sales_usetax_areas_<YYYYQn>`); `dor.wa.gov` boundary ZIPs |
| California CDTFA tax areas | Quarterly | `CA_SalesandUsetaxRates_2017toPresent` (`DateStamp`) |
| Monthly / semiannual adapters (AZ, NM, IL, AL, LA EBR, UT) | Monthly–semiannual | Each adapter's URLs (`src/ingest/states/`); check AZ `CLASS_CODES`, AL `CLASS_COUNTY_RULES`, IL grocery/medicine layouts, UT `<yy>q<n>simple.xlsx` |
| Hand-kept state tables (FL DR-15DSS, NY Pub 718, VA, HI, ID, MS, PA, MT, SC ST-500, DC) | Annual or on change | Each adapter's `publications` and agency rate notices |
| Canada GST/HST, PST, QST, RST | On budget change | CRA rate page & provincial budgets (`src/rates/canada.ts`) |
| Census TIGER/Line | Yearly (Jan 1 vintage) | `www2.census.gov/geo/tiger/TIGER<year>` |
| External product code lists | Unannounced | [Stripe](https://docs.stripe.com/tax/tax-codes), [TaxJar](https://developers.taxjar.com/api/reference/#categories), [Avalara](https://taxcode.avatax.avalara.com/) vs. `src/taxability/code-mapping.json` |

## City and product lists

Taxability pages and ~170+ local/product tax lists (lodging, meals, alcohol, rental, resort, and local grocery schedules) are tracked in `artifacts/taxability/rules/watch.json`, not duplicated in markdown. `pnpm rates maintain taxability` refetches every entry in `watch.json` plus every cited rule URL and reports diffs.

### Local tax register

Recurring local schedules and special cases to pay attention to when reviewing `watch.json` diffs:

- **Statewide local-tax tables to diff whole-list:** Wisconsin municipal room taxes (`WIRoomTaxContact.csv`), Indiana county innkeeper's taxes (DOR table), South Carolina unprepared food (Form ST-575), Massachusetts municipal meals & room taxes, Minnesota special local taxes (Fact Sheet 164S), Texas annual local hotel occupancy reports, Wisconsin premier resort areas (Pub 403), Illinois MPEA polygons (IDOR GIS), and NYC parking bulletins (TB-ST-679 / TB-ST-677).
- **Custom district polygons:** Illinois MPEA, Minneapolis downtown & Giants Ridge (MN), and Alabama county lodging districts (Baldwin, Elmore). Verify legal boundaries and dates before extending editions; check with `pnpm taxability:geo`.
- **States without a statewide local table:** Virginia local meals taxes, Arkansas advertising & promotion taxes, and Ohio county lodging taxes have no current statewide rate table. Unresearched localities map to catch-all unresearched keys (`VA:additional:*-meals-unresearched`, `AR:additional:promotion-unresearched`, `OH:additional:lodging-unresearched`) until researched individually.

## History sources

Past rates do not imply past outlines ([map-engine.html](../context/map-engine.html#history)).

| State | Past outlines | Past rates |
| --- | --- | --- |
| CO, AK | Rate service (bisected by date) | Rate service (from 2024) |
| MN, WA | Quarterly layers/ZIPs (from 2018) | Streamlined files |
| MO | Current only | Archived quarterly files (from 2023Q3) |
| TX | Current only | EDI files (from 2022Q3; non-city districts current only) |
| CA | Latest quarter loaded (historical 2017+ available in CDTFA service) | Same |
| Census | Latest TIGER year loaded | — |

## Adding a source

1. Verify it is an official publication (state or designated agent) and note its terms.
2. Pick its role: rates, rate outlines, supplemental polygons, taxability rules/watch list, or validation only.
3. Implement loading with edition dates and archive every downloaded input (or add recurring URLs to `artifacts/taxability/rules/watch.json`).
4. Add fixture tests, update the matching `docs/context/*.html` note and `docs/state-coverage.html`, and benchmark before and after.
5. Record unacquirable sources with reasons in `SOURCE_ACQUISITION_GAPS` (`src/supplemental-sources.ts`).
