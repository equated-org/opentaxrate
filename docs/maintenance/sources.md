# Tax data sources

[← Maintenance](cron.md)

OpenTaxRate combines published tax rates with address ranges and geographic boundaries to determine where they apply.

## Source overview

| Role | Published by / used for | Limits to check |
|---|---|---|
| Rates | State tax agencies, Streamlined Sales Tax, and designated services; general rates and effective dates | Edition, tax type, effective period, and local exceptions |
| Tax boundaries and address ranges | State/local tax agencies and designated publishers; matching an address or point to tax areas | Missing streets, districts, conflicting placements, and dated boundary coverage |
| Reference geography | [Census TIGER/Line](https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html); county, place, town, ZIP-area outlines and street names | Administrative boundaries are not necessarily tax boundaries; ZIP areas do not establish a single tax rate |
| Address placement | Configured geocoders; coordinates and address matching | Precision, conflicting placements, provider availability and [terms](../configuration.md#geocoding) |
| Validation labels | Official state services or published tables; expected benchmark answers | Query date, supported sale dates, and shared sources with ingestion |

A response's `source` names the data used; `match` describes the lookup method. See [state coverage](../state-coverage.html) for publisher links and gaps, and `GET /v1/coverage` for a running instance's loaded sources.[^evidence]

[^evidence]: `include=trace` adds lookup details. A settled total can have an uncertain jurisdiction breakdown; inspect `jurisdictions` and `alternatives`. Source archives retain fetch dates, URLs and SHA-256 hashes separately from database snapshots; see [data maintenance](../data.md#raw-sources-and-backups). Past rates do not imply past boundaries; see [history sources](#history-sources).

## Where sources are declared

| Kind | Declared in | Loaded by |
|---|---|---|
| Streamlined members' rate and boundary files | `latestSstFiles` in `src/ingest/downloads.ts` (streamlinedsalestax.org listing) | `loadSstState` |
| Missouri's quarterly rate and boundary files, with the archive | `src/ingest/missouri.ts` | `loadSstState` |
| Map states' rates and outlines | one adapter each in `src/ingest/states/` (`GEO_STATES`) | `loadGeoState` |
| Class rates: a part's restaurant or grocery rate (AZ business classes 011, 111 and 062; AL `GROC` rows; IL `grocerymache` files; UT's quarterly rate chart) | `CLASS_RATE_SOURCES` in `src/ingest/class-rates.ts`, each reader in its state's adapter (`src/ingest/states/utah.ts` for Utah) | `loadClassRates` |
| Hand-kept rate tables (FL, HI, ID, MS, NY, PA, MT, SC, VA) | the adapter's table and `publications` in `src/ingest/states/` | `loadGeoState` |
| Canada's provinces and territories: GST/HST, PST, QST, RST from April 1, 2013 | `FEDERAL` and `PROVINCIAL` in `src/rates/canada.ts`, sources in its header | none: read at request time, no ingestion |
| Census county, place and town outlines; ZIP areas; street names | `latestTigerFiles` and friends in `src/ingest/downloads.ts` | `loadTigerShapes`, `zip-areas.ts`, `street-names.ts` |
| Tax-area polygons checked against the rates (CA, MN, WA, NE, SD, VT, IA…) | `SUPPLEMENTAL_POLYGONS` in `src/ingest/supplemental-sources.ts`, plus `washingtonSources` and `minnesotaSources` | `refreshSupplemental`, `indexVerifiedPolygons` |
| Range states' own tax polygons (UT, MO) | `src/range-polygon-sources.ts` | `loadRangePolygons` |
| Sources found but not loaded, and why | `SOURCE_ACQUISITION_GAPS` in `src/ingest/supplemental-sources.ts` | none |
| Official answers used to check the data | the labellers in `artifacts/bench/oracles` and `artifacts/bench/reference` (see [bench-refresh.md](bench-refresh.md)) | the bench |

Every input a refresh reads is archived under `artifacts/evidence/raw/`
(see [data maintenance](../data.md#raw-sources-and-backups)).

## Watch list

What to check for a new edition, and when it usually appears.

| Source | New edition | Where to look |
|---|---|---|
| [Streamlined taxability matrices](https://sst.streamlinedsalestax.org/otm) and Certificates of Compliance | annual and revised editions | [published form index](https://sst.streamlinedsalestax.org/api/forms/VersionList/FormType/1), then [product replay](taxability.md#product-matrix-replay) |
| Streamlined rate and boundary files (24 states) | quarterly, about two months before the quarter | the listing at streamlinedsalestax.org/ratesandboundry; `latestSstFiles` picks the newest per state |
| Missouri DOR rates and boundaries | quarterly, before the quarter | dor.mo.gov sales/use documents; old quarters move to `archived-reports` |
| Texas Comptroller EDI rates, city rate sheet, SPD list, boundaries | quarterly | comptroller.texas.gov rate files; the `Sales_Tax_Boundaries` service names its quarter |
| Municipal food rules | on amendment | [Juneau](https://juneau.org/finance/sales-tax/food-and-utility-exemptions), [Fort Collins](https://www.fortcollins.gov/files/sharedassets/city/v/1/financial-services/sales-tax/rules-and-regulations-documents/food-and-drink.pdf), [Aurora](https://www.auroragov.org//Userfiles/DBFiles/server_1881137/202404/20207186/food_and_related_items.pdf) |
| Colorado and Alaska rate services | as jurisdictions change; dated | salestaxlookup.colorado.gov, alaska.atr.avalara.com (read whole each refresh) |
| Minnesota tax areas | quarterly layer `locgnrl_sales_usetax_areas_<YYYYQn>` | the services9.arcgis.com listing (`MN_SERVICES`) |
| Washington location codes | quarterly ZIPs | dor.wa.gov sales tax jurisdiction boundaries page |
| California tax areas | quarterly | CDTFA's `CA_SalesandUsetaxRates_2017toPresent` service (`DateStamp`) |
| Arizona, New Mexico, Illinois, Louisiana (East Baton Rouge) | monthly to semiannual | the adapter's URLs |
| Illinois grocery rate files (`grocerymache-current`, `-prior-070126`, `-prior-010126`) and their layout guide | each January and July, with the location files | IDOR's Sales Tax Rate - Machine Readable Files page, Grocery section; a new edition's name (`-prior-MMDDYY`) goes in `illinoisClasses` |
| Utah Tax Commission rate chart (`<yy>q<n>simple.xlsx`, the restaurant tax) | quarterly, with the quarter's Streamlined files | files.tax.utah.gov/tax/salestax/rate/; refresh files the loaded quarter's chart, and every archived quarter's is read |
| Florida DR-15DSS, New York Pub 718, Virginia's rates by locality | yearly or on change | the adapter's `publications` |
| Hawaii, Idaho, Mississippi, Pennsylvania, South Carolina ST-500 | on change | the adapter's source page, including [Cascade’s retail renewal and grocery exemption](https://cascadeid.us/localoptiontax/) |
| Florida county surtaxes | 2027 | [DR-15DSS 2027](https://floridarevenue.com/Forms_library/current/dr15dss_27.pdf), including four January increases |
| District of Columbia | on change | OTR [2013-05](https://otr.cfo.dc.gov/sites/default/files/dc/sites/otr/publication/attachments/SALESTAXRATE201305.pdf) and [2018-04](https://otr.cfo.dc.gov/sites/default/files/dc/sites/otr/page_content/attachments/Sales%20Tax%20Increase%20Notice%20%282018-04%29.pdf) give the 5.75% interval. Check OTR for changes after September 2027. |
| Montana resort districts | on change | [DOR directory](https://revenue.mt.gov/taxes/miscellaneous/local-resort-tax) for names, State Library Administrative Boundaries Framework layers 7 and 51 for outlines. Check local rates and early project payoffs with [West Yellowstone](https://www.townofwestyellowstone.com/resort-tax-information/) and [its code](https://ecode360.com/50312382), [Big Sky](https://resorttax.org/frequently-asked-questions/), [Red Lodge](https://www.cityofredlodge.net/1311/Resort-Tax) and [Ordinance 952](https://www.cityofredlodge.net/DocumentCenter/View/2864/Authorizing-Red-Lodge-Ordinance-952-), [Whitefish](https://www.cityofwhitefish.gov/336/Resort-Tax) and [Gardiner](https://www.gardinerresorttax.com/about). |
| Census TIGER | yearly (outlines as of January 1) | www2.census.gov/geo/tiger/TIGER<year> |
| Census place populations for Alabama (`SUB-EST2020_1.csv`, 2010 counts; `sub-est2024_1.csv`, 2020 bases), which set a police jurisdiction's reach | fixed: the reach was frozen at its January 1, 2021 extent (Act 2021-297) | www2.census.gov/programs-surveys/popest/datasets/, `POP_2010` and `POP_2020` in `src/ingest/states/alabama.ts` |
| Canada's GST/HST and provincial PST, QST and RST rates | on change, announced in federal and provincial budgets | the CRA's GST/HST rate page and each province's tax site, cited in `src/rates/canada.ts` |

A change announced for a future date belongs in the data as soon as it is
published: rows carry their own dates.

The taxability rules have their own watch list, `artifacts/taxability/rules/watch.json`
(each agency's notices and bulletin indexes), and their own step in the
14-day run in [taxability.md](taxability.md). Every page a rule cites is kept,
as fetched and under its SHA-256, in the public evidence archive at
<https://evidence.opentaxrate.com> (`evidence/worker.js`, uploaded by
`opentaxrate evidence`): `/url?u=<url>` lists every capture of a page, and
`/<YYYYMMDD>/<url>` opens the copy in force on that day, optionally with a
`#:~:text=` fragment at the quoted sentence. For Maine's prepared-food
bulletin (IB 27):
`https://evidence.opentaxrate.com/url?u=https%3A%2F%2Fwww.maine.gov%2FREVENUE%2Fsalesuse%2FIB27SalesPreparedFood20171101.pdf`
and
`https://evidence.opentaxrate.com/20261030/https://www.maine.gov/REVENUE/salesuse/IB27SalesPreparedFood20171101.pdf`.
The public [Sources page](https://opentaxrate.com/sources) lists the cited
pages by place, built from the rule files.

## History sources

Past editions can provide the lines and rates in force on a requested date, where loaded. Some states have past rates but only current outlines (see the [map engine](../context/map-engine.html#history)).

| State | Past outlines | Past rates |
|---|---|---|
| CO, AK | the rate service, by date (bisected to the day) | the rate service, from 2024 |
| MN | quarterly layers from 2018Q3 (some quarters missing) | Streamlined files |
| WA | quarterly ZIPs from 2018 | Streamlined files |
| MO | none (the boundary file keeps only current rows) | archived quarterly files from 2023Q3 |
| TX | none (only the current quarter is published) | EDI files from 2022Q3; districts outside cities only from the current quarter |
| CA | quarterly geometries from 2017 in CDTFA's history service (only the newest is loaded) | the same |
| Census | TIGER years (only the newest is loaded) | — |

Candidates not loaded yet: California's older quarters; past TIGER years;
the Census Boundary and Annexation Survey's change files (effective dates
of annexations, without shapes).

## Official answers for checking

The benchmark's labels come from each state's own service, asked by the
refresh's labellers ([bench-refresh.md](bench-refresh.md)); at a point: Texas's Comptroller GIS API (by quarter; needs `TX_CPA_CLIENT_ID` and
`TX_CPA_CLIENT_SECRET`), Colorado's and Alaska's services (by date),
Missouri's DOR lookup (by date), Nebraska's and South Dakota's rate layers
(by their records' dates), Wisconsin's lookup (by address and date),
Arizona's, Virginia's and South Carolina's (today only). Washington's
address API ignores dates.

Ingestion and validation can share an official source. See [benchmark methodology](../benchmarks.md#scoring-and-limits) for dependencies and scoring exceptions.

## Adding a source

1. It must be official: the state's, or its designated agent's, published
   file, layer or service. Note its license or terms.
2. Decide its role: rates, outlines that carry rates, outlines checked
   against rates (a supplemental tax area), or validation only.
3. Load it the way its kind is loaded (table above), with its edition's
   dates; a source that dates its outlines gives its history
   (`GeoStateData.shapes[].startsOn`). Archive what it reads.
4. Add tests with a fixture, update the subsystem note and
   [state coverage](../state-coverage.html), and benchmark before and after.
5. A source found but not loadable goes in `SOURCE_ACQUISITION_GAPS` with
   the reason.

### Product geography

The [2026 TIGER/Line archive](https://www2.census.gov/geo/tiger/TIGER2026/) supplies STATE and COUNTY nationally and PLACE and COUSUB for each state and DC. Keep full GEOIDs, including county digits for subdivisions. Census editions use January 1 of the vintage year as the reference date. Check local evidence before assigning a tax to any reference outline.

The [2025 Census national places file](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip)
provides one internal point per place, including census-designated places. The
[2026 Oregon TIGER/Line place file](https://www2.census.gov/geo/tiger/TIGER2026/PLACE/tl_2026_41_place.zip)
provides a reference outline for the [Ashland meals tax](https://ashlandoregon.gov/244/Business-Registration-Transient-Lodging-).
A Census outline alone cannot establish the legal tax boundary.

The [Chicago Public Library locations dataset](https://data.cityofchicago.org/resource/x8fc-8rcq.json)
provides address points for local development tests. These are hypothetical
sales at known coordinates. Library records supply no tax or eligibility labels.

### Independent regional benchmark inputs

[AddressNC](https://services.gis.nc.gov/secure/rest/services/AddressNC/NC1Map_Addresses/FeatureServer/0)
provides points, county names and county FIPS codes around Wake County.
The [enabling legislation](https://www.ncleg.gov/enactedlegislation/sessionlaws/html/1991-1992/sl1991-594.html)
and [county return](https://s3.us-west-1.amazonaws.com/wakegov.com.if-us-west-1/s3fs-public/documents/2025-06/PFB_Coupon_0.pdf)
supply the scope and increment for the ordinary restaurant example.
Store the raw address query snapshots in the private benchmark archive.

## Local levy register

Check every 14 days. The fetcher reads `artifacts/taxability/rules/watch.json`
and all citation URLs. Inspect replacement links on index pages even if
an earlier PDF remains unchanged. Preserve the dated bytes and the older
rule interval. Check location and effective date independently.

| Area | Official sources | Review on each run |
|---|---|---|
| Indiana | [DOR rate table](https://www.in.gov/dor/i-am-a/business-corp/food-and-beverage-tax/) and [business guide](https://www.in.gov/dor/files/dor-fab-business-guide.pdf) | Compare Carmel, Hamilton County and Marion County separately. Verify the sum where both city and county apply. |
| Ocean City | [Worcester County](https://worcestermd.gov/departments/treasurer/foodbev) | Check the resort area and excluded sales. |
| St. Cloud | [Local information](https://www.revenue.state.mn.us/guide/local-tax-information), [notices](https://www.revenue.state.mn.us/local-sales-tax-notices) and [Special Local Taxes](https://www.revenue.state.mn.us/sites/default/files/2026-11/164s-2027-1st-quarter.pdf) | Check the newest quarterly guide and verify food separately from liquor across county lines. |
| Kansas City, MO | [Finance FAQ](https://www.kcmo.gov/city-hall/departments/finance/tax-home/tax-faqs) | Verify city limits, preparation and delivery conditions. |
| Booneville | [Mississippi DOR](https://www.dor.ms.gov/business/sales-and-use-tax/tourism-and-economic-development-taxes) | Check legislative extensions before the July 1, 2029 repeal. If blocked, retain the last verified copy and review manually. |
| Charleston | [Hospitality tax](https://www.charleston-sc.gov/145/Hospitality-Tax) | Verify municipal limits and taxable receipts. |
| Fairfax County | [County guidance](https://www.fairfaxcounty.gov/taxes/business/foodandbeverage) | Recheck Clifton, Herndon and Vienna exclusions. Fairfax and Falls Church are independent cities. |
| Ashland and Chicago | [Ashland](https://ashlandoregon.gov/244/Business-Registration-Transient-Lodging-) and [Illinois MPEA](https://tax.illinois.gov/research/taxinformation/sales/mpea.html) | Check the meals scope and any new district map. City membership alone does not establish MPEA eligibility. |
| South Carolina | [Form ST-575](https://dor.sc.gov/sites/dor/files/forms/ST575.pdf) | A new revision changes each county's unprepared-food rate rule: end the old row the day before and add the new one. Compare every municipality's row with its county's. |
| New York City | [Parking bulletin TB-ST-679](https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/parking-nyc.htm), [TB-ST-677](https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/parking.htm) and [the city page](https://www.tax.ny.gov/bus/st/parking_nyc.htm) | Check the 6% city rate, the commuter district rate and Manhattan's additional 8% with its resident exemption. |
| Wisconsin resort areas | [Publication 403](https://www.revenue.wi.gov/DOR%20Publications/pb403.pdf) | Check the list of municipalities, each start date, the two rates and the industry list. Minocqua (a town) has no rule until its outline is bound. |
| Nebraska | [Occupation taxes](https://revenue.nebraska.gov/government/occupation-taxes) | Check local adoption and whether a passed-on charge enters the taxable base. Never substitute a flat statewide surcharge. |
