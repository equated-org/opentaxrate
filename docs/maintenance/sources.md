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
| Municipal road-side address ranges for correcting stale street boundaries (Vermont E911) | `src/ingest/road-range-sources.json` (VCGI [current public road data](https://vcgi.vermont.gov/data-release/new-e911-address-point-data-available-old-esites-layer-be-retired-september-8), VT [local-option tax](https://tax.vermont.gov/business/local-option-tax)) | `loadRoadRanges`, `loadSstState` |
| Map states' rates and outlines | one adapter each in `src/ingest/states/` (`GEO_STATES`) | `loadGeoState` |
| Class rates: a part's restaurant or grocery rate (AZ business classes 011, 111 and 062; AL `ST GROC`, `ST VEND`, `ST AMUSE` and `RT AUTO` rows; IL `grocerymache` files; UT's quarterly rate chart) | `CLASS_RATE_SOURCES` in `src/ingest/class-rates.ts`, each reader in its state's adapter (`src/ingest/states/utah.ts` for Utah) | `loadClassRates` |
| Hand-kept rate tables (FL, HI, ID, MS, NY, PA, MT, SC, VA) | the adapter's table and `publications` in `src/ingest/states/` | `loadGeoState` |
| Canada's provinces and territories: GST/HST, PST, QST, RST from April 1, 2013 | `FEDERAL` and `PROVINCIAL` in `src/rates/canada.ts`, sources in its header | none: read at request time, no ingestion |
| Census county, place and town outlines; ZIP areas; street names | `latestTigerFiles` and friends in `src/ingest/downloads.ts` | `loadTigerShapes`, `zip-areas.ts`, `street-names.ts` |
| Tax-area polygons checked against the rates (CA, MN, WA, NE, SD, VT, IA…) | `SUPPLEMENTAL_POLYGONS` in `src/supplemental-sources.ts`, plus `washingtonSources` and `minnesotaSources` | `refreshSupplemental`, `indexVerifiedPolygons` |
| Range states' own tax polygons (UT, MO) | `src/range-polygon-sources.ts` | `loadRangePolygons` |
| Sources found but not loaded, and why | `SOURCE_ACQUISITION_GAPS` in `src/supplemental-sources.ts` | none |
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
| Texas local hotel occupancy tax reports (the cities' hotel tax rates in `taxes.json`) | yearly, about six months after the fiscal year | data.texas.gov "Local Hotel Occupancy Tax Reporting <year>"; reload with `scripts/taxability/load-separate-taxes.mts` ([taxability](taxability.md#separate-tax-rates)) |
| Municipal food rules | on amendment | [Juneau](https://juneau.org/finance/sales-tax/food-and-utility-exemptions), [Fort Collins](https://www.fortcollins.gov/files/sharedassets/city/v/1/financial-services/sales-tax/rules-and-regulations-documents/food-and-drink.pdf), [Aurora](https://www.auroragov.org//Userfiles/DBFiles/server_1881137/202404/20207186/food_and_related_items.pdf) |
| Colorado and Alaska rate services | as jurisdictions change; dated | salestaxlookup.colorado.gov, alaska.atr.avalara.com (read whole each refresh) |
| Minnesota tax areas | quarterly layer `locgnrl_sales_usetax_areas_<YYYYQn>` | the services9.arcgis.com listing (`MN_SERVICES`) |
| Washington location codes | quarterly ZIPs | dor.wa.gov sales tax jurisdiction boundaries page |
| California tax areas | quarterly | CDTFA's `CA_SalesandUsetaxRates_2017toPresent` service (`DateStamp`) |
| Arizona, New Mexico, Illinois, Louisiana (East Baton Rouge) | monthly to semiannual | the adapter's URLs |
| Illinois grocery rate files (`grocerymache-current`, `-prior-070126`, `-prior-010126`) and their layout guide | each January and July, with the location files | IDOR's Sales Tax Rate - Machine Readable Files page, Grocery section; a new edition's name (`-prior-MMDDYY`) goes in `illinoisClasses` |
| Illinois Drug & Medical rates (the same `ordmache` and `ordmacha` files as the general rates, fields "Receipts Drug & Medical High-Rate / Low-Rate" of their layout guides) | each January and July, with the location files | read by `illinoisClasses` as the `medicine` class; a changed layout guide moves the field offsets there |
| Arizona TPT rate table business codes read as class rates (`CLASS_CODES` in `src/ingest/states/arizona.ts`): 011 and 111 (restaurant), 062 (grocery), 025, 044 and 144 (lodging), 014, 214 and 114 (vehicle rental) | monthly, with the general rates | the same `TPT_RATETABLE_ALL_<date>.csv`; a new business code for one of these sales (ADOR adds codes such as 244, extended stays) is read only once it is added to `CLASS_CODES` |
| Alabama `taxrates.csv` lodgings (`LL GENER`) and rental (`RT AUTO`) rows, read as the `lodging` and `vehicle_rental` classes | with the general rates; the release names the edition (`taxrates.csv sha256:<12 hex>`) and the class rates read the same one | a new county lodgings or rental code, or a city-limits split, needs a line in `CLASS_COUNTY_RULES` from ALDOR's [code explanations](https://www.revenue.alabama.gov/sales-use/city-and-county-tax-rates/); until then the county is refused |
| Utah Tax Commission rate chart (`<yy>q<n>simple.xlsx`, the restaurant tax) | quarterly, with the quarter's Streamlined files | files.tax.utah.gov/tax/salestax/rate/; refresh files the loaded quarter's chart, and every archived quarter's is read |
| Florida DR-15DSS, New York Pub 718, Virginia's rates by locality | yearly or on change | the adapter's `publications` |
| Hawaii, Idaho, Mississippi, Pennsylvania, South Carolina ST-500 | on change | the adapter's source page, including [Cascade’s retail renewal and grocery exemption](https://cascadeid.us/localoptiontax/) |
| Florida county surtaxes | 2027 | [DR-15DSS 2027](https://floridarevenue.com/Forms_library/current/dr15dss_27.pdf), including four January increases |
| District of Columbia | on change | OTR [2013-05](https://otr.cfo.dc.gov/sites/default/files/dc/sites/otr/publication/attachments/SALESTAXRATE201305.pdf) and [2018-04](https://otr.cfo.dc.gov/sites/default/files/dc/sites/otr/page_content/attachments/Sales%20Tax%20Increase%20Notice%20%282018-04%29.pdf) give the 5.75% interval. Check OTR for changes after September 2027. |
| Montana resort districts | on change | [DOR directory](https://revenue.mt.gov/taxes/miscellaneous/local-resort-tax) for names, State Library Administrative Boundaries Framework layers 7 and 51 for outlines. Check local rates and early project payoffs with [West Yellowstone](https://www.townofwestyellowstone.com/resort-tax-information/) and [its code](https://ecode360.com/50312382), [Big Sky](https://resorttax.org/frequently-asked-questions/), [Red Lodge](https://www.cityofredlodge.net/1311/Resort-Tax) and [Ordinance 952](https://www.cityofredlodge.net/DocumentCenter/View/2864/Authorizing-Red-Lodge-Ordinance-952-), [Whitefish](https://www.cityofwhitefish.gov/336/Resort-Tax) and [Gardiner](https://www.gardinerresorttax.com/about). |
| Census TIGER | yearly (outlines as of January 1) | www2.census.gov/geo/tiger/TIGER<year> |
| Census place populations for Alabama (`SUB-EST2020_1.csv`, 2010 counts; `sub-est2024_1.csv`, 2020 bases), which set a police jurisdiction's reach | fixed: the reach was frozen at its January 1, 2021 extent (Act 2021-297) | www2.census.gov/programs-surveys/popest/datasets/, `POP_2010` and `POP_2020` in `src/ingest/states/alabama.ts` |
| Canada's GST/HST and provincial PST, QST and RST rates | on change, announced in federal and provincial budgets | the CRA's GST/HST rate page and each province's tax site, cited in `src/rates/canada.ts` |
| Product code lists for [code mapping](taxability.md#code-mapping): [Stripe Tax product tax codes](https://docs.stripe.com/tax/tax-codes), [TaxJar categories](https://developers.taxjar.com/api/reference/#categories), [Avalara tax code search](https://taxcode.avatax.avalara.com/) | on change, unannounced | each fortnightly run: compare the codes named in `src/taxability/code-mapping.json` with the current list |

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

## City and product lists

Added 2026-12-18. These 171 official pages list local taxes by place and product: lodging, meals, alcohol, rental and resort taxes, local grocery rates, and each state's own lists of what cities exempt. They are in `artifacts/taxability/rules/watch.json`, so the fortnightly fetch reports when one changes, and each has a saved copy in the archive.

They were found while collecting published statements for the address and product benchmark ([benchmarks](../benchmarks.md#cities-and-products)). The collection holds 103,535 statements, each with its quoted sentence, and a ledger per state of which places charge what. 223 official pages refused automated reading (a 403 or a challenge page) and are listed in each state's ledger under `blocked`; they were left unread.

| Place | Lists watched |
|---|---|
| AK | [ARSSTC member jurisdictions](https://arsstc.org/business-sellers/member-jurisdictions/), [ARSSTC rate sheets](https://arsstc.org/business-sellers/tax-rates/), [Alaska Taxable 2024, Table 1B](https://www.commerce.alaska.gov/web/Portals/4/pub/OSA/2024%20Alaska%20Taxable%20Report.pdf), [Juneau sales tax definitions](https://juneau.org/wp-content/uploads/gravity_forms/22-7ff2ee940870648f1475ee0f927da631/2025/07/10_Definitions.pdf), [ARSSTC notifications](https://arsstc.org/notifications-library/), [ARSSTC seasonal tax table](https://arsstc.org/wp-content/uploads/2026/04/1-ARSSTC-Seasonal-Sales-Tax-Communities-4.27.26.pdf) |
| AL | [Alabama Department of Revenue • Current local tax rates](https://www.revenue.alabama.gov/wp-content/uploads/2024/03/taxrates_current.csv), [Alabama city and county rate and code explanations](https://www.revenue.alabama.gov/sales-use/city-and-county-tax-rates/), [ALDOR • County and municipal sales and use tax exemptions](https://www.revenue.alabama.gov/sales-use/county-and-municipal-sales-and-use-tax-exemptions/) |
| AR | [State sales and use tax rates](https://www.dfa.arkansas.gov/office/taxes/excise-tax-administration/sales-use-tax/sales-use-tax-rates/state-sales-use-tax-rates/), [26 CAR § 30-1405](https://codeofarrules.arkansas.gov/Rules/Rule?chapterID=33&levelType=section&partID=971&sectionID=63104&subChapterID=241&subPartID=9372&titleID=26), [October–December 2026 local rates](https://dfa.arkansas.gov/wp-content/uploads/cityCountyTaxTable_Oct_Dec_2026.pdf) |
| AZ | [TPT by business code](https://azdor.gov/sites/default/files/document/TPT_RATETABLE_ALL_12012026.csv), [December TPT schedules](https://azdor.gov/sites/default/files/document/TPT_RATETABLE_12012026.pdf), [Model City Tax Code](https://azdor.gov/model-city-tax-code/articles-and-sections/retail-sales-food-home-consumption) |
| BC | [Designated Accommodation Area Tax Regulation](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/93_2013), [Accommodation](https://www2.gov.bc.ca/gov/content/taxes/sales-taxes/pst/publications/accommodation), [PST 206](https://www2.gov.bc.ca/assets/gov/taxes/sales-taxes/publications/pst-206-grocery-drug-stores.pdf), [Order in Council 408/2026](https://www.bclaws.gov.bc.ca/civix/document/id/oic/oic_cur/0408_2026) |
| CA | [California City and County Sales and Use Tax Rates - Cities, Counties and Tax Rates - California Department of Tax and F](https://cdtfa.ca.gov/taxes-and-fees/rates.aspx), [CDTFA-95 (S1F) REV. 39 (10-26)](https://cdtfa.ca.gov/formspubs/cdtfa95.pdf), [Detailed Description of the Sales & Use Tax Rate](https://cdtfa.ca.gov/taxes-and-fees/sut-rates-description.htm), [Sugary Drinks Tax / Treasurer & Tax Collector](https://sftreasurer.org/business/taxes-fees/sugary-drinks-tax), [Sugar-Sweetened Beverage Tax / Albany, CA](https://www.albanyca.gov/Departments/Finance/Sugar-Sweetened-Beverage-Tax), [Sugar-Sweetened Beverage Tax Oversight Committee / City of Santa Cruz, CA](https://www.santacruzca.gov/Government/City-Departments/City-Manager/Sugar-Sweetened-Beverage-Tax), [Sugar-Sweetened Beverage Tax](https://berkeleyca.gov/sites/default/files/2022-03/SSB-Remittance-Form.pdf), [Oakland FY2024-25 Q3 revenue report](https://www.oaklandca.gov/files/assets/city/v/1/finance/documents/financial-reporting/revenue-amp-expenditure-reports/fy-2024-25-q3-re-report.pdf), [California State Controller – City transient occupancy tax](https://bythenumbers.sco.ca.gov/resource/w8wj-pebu.csv?$limit=5000), [California State Controller – County transient occupancy tax](https://bythenumbers.sco.ca.gov/resource/ea39-8ab5.csv?$limit=5000) |
| CO | [Colorado DR 1002 January 2026](https://spl.cde.state.co.us/artemis/revserials/rev914internet/rev914202601internet.pdf), [Colorado July–December 2026](https://tax.colorado.gov/sites/default/files/2026-10/Colorado_Jurisdiction_Codes_Rates_July-Dec2026.xlsx) |
| CT | [Room Occupancy Tax Information](https://portal.ct.gov/drs/taxes/room-occupancy/tax-information), [PS 2002(2)](https://portal.ct.gov/-/media/DRS/Publications/pubsps/2002/PS2002-2.pdf), [Tourism surcharge](https://portal.ct.gov/DRS/Taxes/Tourism-Surcharge/Tax-Information) |
| FL | [Florida DR-15DSS 2026](https://floridarevenue.com/Forms_library/current/dr15dss_26.pdf), [Florida DR-15TDT October 2026](https://floridarevenue.com/Forms_library/current/dr15tdt.pdf), [Miami-Dade FY 2026-27 Appendix N](https://www.miamidade.gov/resources/budget/fy-26-27/adopted/appendix-n.pdf) |
| GA | [Georgia sales exempt from certain local taxes](https://dor.georgia.gov/document/document/effective-october-1-2026-december-31-2026-miscellaneous-rate-chart-only/download), [Georgia sales and use tax rate chart](https://dor.georgia.gov/document/document/httpsdorgeorgiagovdocumentdocumentgeneral-rate-chart-effective-october-1-2026/download), [Georgia DCA hotel/motel excise rates, August 2025](https://dca.georgia.gov/document/document/hotel-motel-tax-revenue-report/download), [Georgia energy sold to manufacturers](https://dor.georgia.gov/document/document/effective-october-1-2026-through-december-31-2026-energy-sold-manufacturers/download) |
| HI | [Hawaii DOTAX county surcharge](https://tax.hawaii.gov/geninfo/countysurcharge/) |
| IA | [Iowa Department of Revenue local option sales tax rates](https://geoservices.iowa.gov/arcgis/rest/services/revenue/SalesTaxRates/FeatureServer/1/query?where=1%3D1&outFields=*&returnGeometry=false&f=json&resultRecordCount=2000&orderByFields=objectid), [Iowa Department of Revenue local option sales tax rates](https://geoservices.iowa.gov/arcgis/rest/services/revenue/SalesTaxRates/FeatureServer/1/query?where=1%3D1&outFields=*&returnGeometry=false&f=json&resultRecordCount=2000&orderByFields=objectid&resultOffset=1000), [Iowa Department of Revenue hotel and motel rates](https://geoservices.iowa.gov/arcgis/rest/services/revenue/SalesTaxRates/FeatureServer/3/query?where=1%3D1&outFields=*&returnGeometry=false&f=json&resultRecordCount=2000&orderByFields=objectid), [Iowa Department of Revenue hotel and motel rates](https://geoservices.iowa.gov/arcgis/rest/services/revenue/SalesTaxRates/FeatureServer/3/query?where=1%3D1&outFields=*&returnGeometry=false&f=json&resultRecordCount=2000&orderByFields=objectid&resultOffset=1000) |
| ID | [Idaho auditorium districts](https://tax.idaho.gov/taxes/taxes-on-sales/aud/) |
| IL | [Illinois grocery tax locations and rates](https://tax.illinois.gov/content/dam/soi/en/web/tax/research/taxrates/documents/salestaxrates/grocerymache-current.txt), [Illinois sales tax locations and rates](https://tax.illinois.gov/content/dam/soi/en/web/tax/research/taxrates/documents/salestaxrates/ordmache-current.txt), [Local Governments’ Guide to Tax Allocations](https://tax.illinois.gov/localgovernments/localtaxallocation/taxes-distributed-to-local-governments/home-rule-sales-taxes.html), [Local Governments' Guide to Tax Allocations: Non-Home Rule Municipal Sales Tax](https://tax.illinois.gov/localgovernments/localtaxallocation/taxes-distributed-to-local-governments/local-governments-guide-to-tax-allocations-non-home-rule.html), [City of Chicago :: Tax List](https://chicago.gov/city/en/depts/fin/supp_info/revenue/tax_list.html), [Local & State Taxes / Naperville, IL](https://www.naperville.il.us/government/city-finances/taxes-and-financial-forms/), [Urbana Tax Rate Information / Urbana, IL](https://www.urbanail.gov/hr-and-finance-department/page/urbana-tax-rate-information), [Taxes & Fees / Normal, IL - Official Website](https://www.normalil.gov/129/Taxes-Fees), [Home Rule and Non-home Rule Sales Taxes](https://tax.illinois.gov/research/taxinformation/sales/homerule.html), [Municipal Sales Tax / Peoria, IL](https://www.peoriagov.org/270/Municipal-Sales-Tax), [Rockford Local Sales Tax FAQs](https://www.rockfordil.gov/DocumentCenter/View/5539/Local-Sales-Tax-FAQs-PDF), [Excise Tax Rates and Fees](https://tax.illinois.gov/research/taxrates/excise.html), [FY 2026-34, Northern Illinois Transit Authority (NITA) Occupation and Use Tax Rate Change, Effective August 1, 2026](https://tax.illinois.gov/research/publications/bulletins/fy-2026-34.html), [IDOR Publication 113](https://tax.illinois.gov/content/dam/soi/en/web/tax/research/publications/pubs/documents/pub-113.pdf), [Chicago Restaurant Tax](https://chicago.gov/city/en/depts/fin/supp_info/revenue/tax_list/restaurant_tax.html) |
| IN | [County Innkeeper’s Tax](https://www.in.gov/dor/resources/tax-rates-and-reports/rates-fees-and-penalties/county-innkeepers-tax/), [sib47.pdf](https://www.in.gov/dor/files/sib47.pdf) |
| KS | [Transient Guest Tax Rates and Effective Dates](https://www.ksrevenue.gov/pdf/tgratesfilers.pdf), [Kansas Publication 1700, October 2026](https://ksrevenue.gov/pdf/pub17001026.xlsx) |
| LA | [NOEHA Hotel Occupancy](https://revenue.louisiana.gov/businesses/general-sales-and-use-taxes/new-orleans-exhibition-hall-authority-hotel-occupancy-additional-paid-occupancy-tax/), [Active sales tax exemptions](https://dam.ldr.la.gov/miscellaneous/Chart%20of%20Active%20Sales%20and%20Use%20Tax%20Exemptions%2024%203ES%20and%2025%20RS.pdf), [East Baton Rouge Sales and Use Tax Rates effective April 1, 2026](https://www.brla.gov/DocumentCenter/View/23164/Sales-and-Use-Tax-Rates-Effective-April-1-2026-PDF), [East Baton Rouge optional exemption rates](https://www.brla.gov/DocumentCenter/View/20953/Optional-Exemptions-Effective-January-1-2025-PDF) |
| MA | [Convention Center Financing Surcharges](https://www.mass.gov/info-details/convention-center-financing-surcharges), [Massachusetts DOR municipal meals tax rates](https://dls-gw.dor.state.ma.us/reports/rdPage.aspx?rdReport=LocalOptions.Local_Options_Tax&rdReportFormat=CSV&rdExportTableID=tblLocalOptionsTax), [Massachusetts DOR room tax and community impact fees](https://dls-gw.dor.state.ma.us/reports/rdPage.aspx?rdReport=LocalOptions.Room_Tax_Impact_Fee&rdReportFormat=CSV&rdExportTableID=tblRoom_Tax_Impact_Fee), [Massachusetts DOR Room Occupancy Excise Tax (archived)](https://web.archive.org/web/20261006114700/https://www.mass.gov/info-details/room-occupancy-excise-tax) |
| MB | [RST 029](https://www.gov.mb.ca/finance/taxation/pubs/bulletins/029.pdf), [Winnipeg Accommodation Tax Information Circular](https://assessment.winnipeg.ca/Asmttax/pdfs/Accommodation/AT_InformationCircular.pdf) |
| MD | [Maryland DLS County Tax Rates FY 2027](https://mgaleg.maryland.gov/meeting_material/2026/mms%20-%20134354301302557168%20-%2000d%20County%20Tax%20Rates.pdf), [FinalGuidetoLocalGovernmentTaxingAuthority.pdf](https://dls.maryland.gov/pubs/prod/InterGovMatters/LocFinTaxRte/FinalGuidetoLocalGovernmentTaxingAuthority.pdf) |
| ME | [Sales and Use Tax Rates & Due Dates](https://www.maine.gov/revenue/taxes/sales-use-service-provider-tax/rates-due-dates) |
| MI | [Michigan Form 406 – Convention facility tax](https://www.michigan.gov/-/media/Project/Websites/taxes/Forms/Misc/Convention-Facility-Development/406.pdf?rev=b391ab56f9ab49ffb2907ba33f262caa), [Michigan Form 410 – Airport parking tax](https://www.michigan.gov/taxes/-/media/Project/Websites/taxes/Forms/Misc/Airport-Parking/410.pdf?rev=e1b930a2b2cb45698870d57ded60d0e3&hash=C8BCEAD61F441418DD0DB14FC6059F11), [Michigan Compiled Laws 141.1323](https://legislature.mi.gov/Laws/MCL?objectName=mcl-141-1323) |
| MN | [Minnesota Revenue Fact Sheet 164S, Special Local Taxes, Q4 2026](https://www.revenue.state.mn.us/sites/default/files/2026-07/164s-2026-4th-quarter_0.pdf), [Duluth tourism tax rates](https://duluthmn.gov/finance/taxes/tourism-taxes/tax-rates/), [Bloomington liquor, lodging and admissions reporting instructions, 2026](https://www.bloomingtonmn.gov/sites/default/files/2026-01/City%20of%20Bloomington%202026%20Local%20Sales%20Tax%20Reporting%20Information%20and%20Instructions_01-26.pdf), [Burnsville lodging tax reporting instructions](https://www.burnsvillemn.gov/DocumentCenter/View/12373), [Roseville City Code, Chapter 312, Local Lodging Tax](https://cityofroseville.com/DocumentCenter/View/28561/Title-3-Business-Regulations_210226) |
| MO | [Branson/Lakes Area Tourism Community Enhancement District](https://dor.mo.gov/taxation/business/tax-types/sales-use/tourism-community-enhancement.html) |
| MS | [Mississippi DOR • Notice 72-14-2 • Jackson taxable sales](https://www.dor.ms.gov/sites/default/files/notices-technical-bulletins/JacksonOnePercentSpecialSalesTax_000.pdf), [Mississippi DOR • Notice 72-26-07 • Tupelo water procurement](https://www.dor.ms.gov/sites/default/files/notices-technical-bulletins/72-26-07%20Tupelo%20Water%20Procurement%20updated%20HB4112%202026%20Reg%20Session.pdf) |
| MT | [Local Resort Tax](https://revenue.mt.gov/taxes/miscellaneous/local-resort-tax), [About / Gardiner Resort Area District](https://www.gardinerresorttax.com/about), [Business Licenses & Resort Tax / Town of Virginia City](https://www.townofvc.com/public-information/business-resort-tax), [Resort Tax / Columbia Falls, MT](https://www.cityofcolumbiafalls.org/1222/Resort-Tax), [HEBGEN BASIN RURAL RESORT AREA](https://hebgenbasinresorttax.org/wp-content/uploads/2025/09/Second-Reading-HBRRTD-Ordinance-25-01-Final-13.pdf), [Craig Resort Area Ordinance 2021-1](https://www.lccountymt.gov/files/assets/county/v/1/government/commission-bocc/documents/ordinances/ordinance_2021-1_craig_amended_ordinance.pdf), [Register Step 1 - Big Mountain Resort Area District](https://bigmountainrad.org/register-step-1/), [Resort Tax Information - Town of West Yellowstone](https://www.townofwestyellowstone.com/resort-tax-information/) |
| NB | [Moncton Tourism Accommodation Levy](https://www.moncton.ca/en/business-and-development/tourism-accommodation-levy), [Fredericton By-law R-13](https://www.fredericton.ca/media/file/lawnor-13-tourismlevy-revisedpdf), [Saint John Accommodation Levy Remittance Form](https://saintjohn.ca/en/city-hall/permits-licenses-and-service-requests/payments-and-finance/accommodation-levy/submit-monthly-levy-remittance) |
| NC | [NCDOR Current sales and use tax rates](https://www.ncdor.gov/taxes-forms/sales-and-use-tax/sales-and-use-tax-rates/current-sales-and-use-tax-rates) |
| ND | [North Dakota Local Taxes by Location, October 2026](https://www.tax.nd.gov/sites/default/files/documents/guidelines/business/sales-use/local-taxes-by-location.pdf) |
| NE | [Nebraska Local Sales and Use Tax Rates, July 2026](https://revenue.nebraska.gov/sites/default/files/doc/tax-forms/2026/salestax/slstax_rates_07-01-2026.pdf), [Nebraska Tax Rate Chronologies, Table 4, County Lodging Tax](https://revenue.nebraska.gov/sites/revenue.nebraska.gov/files/doc/research/chronology/4-607table4.pdf), [Lincoln occupation taxes](https://www.lincoln.ne.gov/City/Departments/Finance/City-Treasurer/Occupation-Taxes), [Kearney hotel occupation tax](https://cityofkearney.org/516/Hotel-Occupation-Tax), [Kearney restaurant and drinking place occupation tax](https://www.cityofkearney.org/1649/Restaurant-Occupation-Tax), [Grand Island food and beverage occupation tax instructions](https://5il.co/2v7yn), [Grand Island ordinance 9588](https://5il.co/2v7yp) |
| NJ | [Municipal Occupancy Tax List](https://www.nj.gov/treasury/taxation/pdf/munitaxlist.pdf), [S&U-13](https://www.nj.gov/treasury/taxation/pdf/pubs/sales/su13.pdf), [UEZ locations](https://www.nj.gov/dca/uez/about/locations/), [Meadowlands Regional Hotel Use Assessment](https://www.nj.gov/treasury/taxation/meadowlands-regional-hotel.shtml), [ANJ-23](https://www.nj.gov/treasury/taxation/pdf/pubs/sales/anj23.pdf), [Cape May County tourism businesses](https://www.nj.gov/treasury/taxation/ratechange/su-capemay.shtml) |
| NL | [St. John’s accommodation tax](https://www.stjohns.ca/business-development/business-taxes-assessments/accommodation-tax/), [CRA GI-065, point-of-sale rebate on books](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-065/point-sale-rebate-on-books.html) |
| NM | [Lodgers Tax Facts](https://www.nmdfa.state.nm.us/wp-content/uploads/2026/05/Lodgers-Tax-Facts.pdf), [NMSA Chapter 7](https://nmonesource.com/nmos/nmsa/en/4340/1/document.do) |
| NS | [Municipal marketing levy legislation](https://news.novascotia.ca/en/2022/10/14/legislation-supports-increased-municipal-revenue-more-events-enhanced-tourism) |
| NV | [Nevada Taxpayer Information Packet V2026.2](https://tax.nv.gov/wp-content/uploads/2024/05/Taxpayer-Information-Packet-TPI-1.pdf), [COMPONENTS OF SALES AND USE TAX RATES](https://tax.nv.gov/wp-content/uploads/2024/12/Components-of-Sales-Tax.pdf), [Lodging Tax – State of Nevada](https://tax.nv.gov/tax-types/lodging-tax), [RSCVA Transient Lodging Tax Regulations](https://www.leg.state.nv.us/Division/Research/Documents/RTTL_NRS244A.920_2025.pdf), [Live Entertainment Tax – State of Nevada](https://tax.nv.gov/tax-types/live-entertainment-tax/), [Clark County transient lodging guide](https://www.clarkcountynv.gov/assets/documents/business/doing_business_with_clark_county/genl-info-guide-for-tles-july-2021.pdf), [Room Tax Ordinances, Forms, Payment Portal / Nye County, NV Official Website](https://www.nyecountynv.gov/1117/Room-Tax-Ordinances-Forms-Payment-Portal) |
| NY | [Publication 718-C](https://www.tax.ny.gov/pdf/publications/sales/pub718c.pdf), [Publication 718-R](https://www.tax.ny.gov/forms/publications/st/pub718r.htm), [NYC miscellaneous personal services](https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/nyc_personal_services.htm), [2022 tax changes](https://www.tax.ny.gov/legal/2022/sales-misc-changes.htm) |
| OH | [section-5739.021](https://codes.ohio.gov/ohio-revised-code/section-5739.021), [section-5739.023](https://codes.ohio.gov/ohio-revised-code/section-5739.023), [section-5739.026](https://codes.ohio.gov/ohio-revised-code/section-5739.026), [Ohio Department of Taxation – Sales and Use Tax Rate Map, October 2026](https://dam.assets.ohio.gov/image/upload/tax.ohio.gov/tax_analysis/tax_data_series/sales_and_use/Salestaxmap.pdf), [Hamilton County lodging tax](https://www.hamiltoncountyohio.gov/government/departments/budget_and_strategic_initiatives/hotel_lodging_tax/), [Hotel-Motel-Occupancy-Tax](https://www.lucascountyoh.gov/737/Hotel-Motel-Occupancy-Tax) |
| OK | [Quarterly rates and codes](https://oklahoma.gov/content/dam/ok/en/tax/documents/resources/publications/businesses/sales-and-use-tax/rate-charts-copos/2026/copo4Q26.pdf) |
| ON | [Toronto MAT rates and exemptions](https://www.toronto.ca/services-payments/property-taxes-utilities/municipal-accommodation-tax/rates-and-exemptions/) |
| OR | [Oregon DOR transient lodging](https://www.oregon.gov/dor/programs/businesses/Pages/Lodging.aspx), [Oregon DOR city and county tax rate table](https://www.oregon.gov/dor/programs/businesses/_api/web/GetList('/dor/programs/businesses/Lists/transient_lodging_tax_2122')/items), [Yachats Ordinance No. 305](https://www.yachatsoregon.org/Archive/ViewFile/Item/190) |
| PA | [Pennsylvania REV-717 (02-26)](https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforbusinesses/sut/documents/rev-717.pdf) |
| PE | [Charlottetown Tourism Accommodation Levy Bylaw](https://www.charlottetown.ca/common/pages/DisplayFile.aspx?itemId=18125374) |
| QC | [Act respecting the Québec sales tax](https://www.legisquebec.gouv.qc.ca/en/document/cs/T-0.1) |
| RI | [280-RICR-20-70-4](https://rules.sos.ri.gov/Regulations/part/280-20-70-4), [ADV 2025-16](https://tax.ri.gov/sites/g/files/xkgbur541/files/2025-08/ADV_2025_16_taxation_of_short-term_rentals.pdf) |
| SC | [SCDOR Local Sales Taxes](https://dor.sc.gov/sales-use-tax-index/local-sales-taxes), [Charleston County Accommodations Fee Information](https://www.charlestoncounty.org/departments/revenue-collections/files/ATAX%20Information.pdf), [Charleston County local accommodations tax application](https://www.charlestoncounty.gov/departments/revenue-collections/local-accommodations-tax-application.php) |
| SD | [South Dakota Municipal Tax Guide, July 2026](https://dor.sd.gov/media/54mb5a2w/2026-07_municipal-tax-guide.pdf), [Prepared Food](https://dor.sd.gov/media/rpogdnlm/prepared-food.pdf), [Tourism Tax](https://dor.sd.gov/media/2hljdrss/tourism-tax.pdf), [SDCL 32-5B-20](https://sdlegislature.gov/api/Statutes/32-5B-20.html?all=true) |
| SK | [PST-2](https://sets.saskatchewan.ca/rptp/wcm/connect/94a41317-34b9-46bf-9758-c27b18ee4b31/PST.002+Grocery+Convenience+and+Drug+Stores.pdf?MOD=AJPERES), [IN 2023-04](https://sets.saskatchewan.ca/rptp/wcm/connect/982c7d32-722d-45f1-8195-cfe002836037/IN+2023-04+Freight+and+Delivery+Services.pdf?MOD=AJPERES) |
| TN | [Local Occupancy Tax Rates](https://www.tn.gov/revenue/taxes/local-occupancy-tax/due-date-and-tax-rate/local-occupancy-tax-rates.html) |
| TX | [Local hotel occupancy reporting](https://comptroller.texas.gov/transparency/local/hotel-reporting/), [Local hotel occupancy reports FY2025](https://data.texas.gov/api/v3/views/er34-v24h/export.csv), [Residential gas and electricity](https://comptroller.texas.gov/taxes/sales/utility/cities.php), [Telecommunications services](https://comptroller.texas.gov/taxes/publications/96-339.php), [Short-term motor vehicle rentals](https://comptroller.texas.gov/taxes/motor-vehicle/venue.php) |
| UT | [Utah October 2026 Other Sales Tax Rates and Fees](https://files.tax.utah.gov/tax/salestax/rate/26q4other.pdf), [Utah October 2026 Rates Applied to Certain Transactions](https://files.tax.utah.gov/tax/salestax/rate/26q4simple.pdf) |
| VA | [Virginia Retail Sales and Use Tax](https://www.tax.virginia.gov/retail-sales-and-use-tax), [Virginia Locality Transient Occupancy Rate Chart](https://www.tax.virginia.gov/sites/default/files/inline-files/transient-occupancy-tax-rate-chart_18.xlsx) |
| VT | [Gross Receipts Tax](https://www.burlingtonvt.gov/210/Gross-Receipts-Tax), [Rutland City Ordinance §2403](https://www.rutlandcity.org/wp-content/uploads/2019/01/Rutland_City_Ordinance_15.pdf) |
| WI | [Wisconsin Publication 201 (10/26)](https://www.revenue.wi.gov/DOR%20Publications/pb201.pdf), [Milwaukee County municipalities](https://county.milwaukee.gov/EN/Municipalities), [Wisconsin DOR – Local Exposition Taxes](https://www.revenue.wi.gov/Pages/FAQS/pcs-expo.aspx), [Municipal Contact and Room Tax Rate Information](https://ww2.revenue.wi.gov/VaultPublic/rest/rt/WIRoomTaxContact.csv), [Wisconsin Municipal Room Taxes](https://www.revenue.wi.gov/Pages/SLF/room-tax.aspx) |
| WV | [West Virginia Municipal Sales and Use Tax](https://tax.wv.gov/Business/SalesAndUseTax/MunicipalSalesAndUseTax/Pages/MunicipalSalesAndUseTax.aspx), [WV Tax Division — Hotel Occupancy Tax](https://tax.wv.gov/Business/HotelOccupancyTax/Pages/HotelOccupancyTax.aspx) |
| WY | [Wyoming DOR October 2026 Sales, Use and Lodging Tax Rates](https://drive.google.com/uc?export=download&id=1rANAjDSulvnNa-bbluT-Vv3vdxhlowrz) |

## Local tax register

Check every 14 days. The fetcher reads `artifacts/taxability/rules/watch.json`
and all citation URLs. Inspect replacement links on index pages even if
an earlier PDF remains unchanged. Preserve the dated bytes and the older
rule interval. Check location and effective date independently.

| Area | Official sources | Review on each run |
|---|---|---|
| Indiana | [DOR rate table](https://www.in.gov/dor/i-am-a/business-corp/food-and-beverage-tax/), [business guide](https://www.in.gov/dor/files/dor-fab-business-guide.pdf) and [Sales Tax Bulletin 29](https://www.in.gov/dor/files/reference/sib29.pdf) | Check preparation, utensils and package servings. Compare Carmel, Hamilton County and Marion County separately. Verify the sum where both city and county apply. |
| Ocean City | [Worcester County](https://worcestermd.gov/departments/treasurer/foodbev) | Check the resort area and excluded sales. |
| St. Cloud | [Local information](https://www.revenue.state.mn.us/guide/local-tax-information), [notices](https://www.revenue.state.mn.us/local-sales-tax-notices) and [Special Local Taxes](https://www.revenue.state.mn.us/sites/default/files/2026-11/164s-2027-1st-quarter.pdf) | Check the newest quarterly guide and verify food separately from liquor across county lines. |
| Kansas City, MO | [Finance FAQ](https://www.kcmo.gov/city-hall/departments/finance/tax-home/tax-faqs) | Verify city limits, preparation and delivery conditions. |
| Booneville | [Mississippi DOR](https://www.dor.ms.gov/business/sales-and-use-tax/tourism-and-economic-development-taxes) | Check legislative extensions before the July 1, 2029 repeal. If blocked, retain the last verified copy and review manually. |
| Charleston | [Hospitality tax](https://www.charleston-sc.gov/145/Hospitality-Tax) | Verify municipal limits and taxable receipts. |
| Fairfax County | [County guidance](https://www.fairfaxcounty.gov/taxes/business/foodandbeverage) | Recheck Clifton, Herndon and Vienna exclusions. Fairfax and Falls Church are independent cities. |
| Ashland and Chicago | [Ashland](https://ashlandoregon.gov/244/Business-Registration-Transient-Lodging-) and [Illinois MPEA](https://tax.illinois.gov/research/taxinformation/sales/mpea.html) | Check the meals scope and seller sourcing. |
| Minneapolis downtown | [Revenue 164M](https://www.revenue.state.mn.us/sites/default/files/2025-02/fs164m.pdf), [House map](https://www.house.mn.gov/comm/docs/imdGTXYEAkKJdrVIO3BEAg.pdf), [2009 law, art. 4 §13](https://www.revisor.mn.gov/laws/2009/0/88/), [City revenue presentation, Oct. 2025](https://lims.minneapolismn.gov/download/Agenda/8127/5645/LROMunicipalRevenuePresentation251022.pdf) | Verify enacted changes before adding proposed areas. Review the Oak Grove block, east bank exclusion, wine-license zoning and citywide entertainment separately. |
| Giants Ridge | [Biwabik Ordinance 850](https://www.cityofbiwabik.com/vertical/sites/%7B7B8CE12E-F192-48FD-9F8B-F0F6ED66A00E%7D/uploads/850_-_To_impose_Resort_Tax.pdf), [§298.22 subd. 7](https://www.revisor.mn.gov/statutes/cite/298.22), [DNR survey sections](https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_dnr/plan_mndnr_public_land_survey/MapServer/14) | Check section numbers, updated municipal limits and seller scope. Verify points on both sides of each boundary. |
| Illinois MPEA polygons | [IDOR GIS layer](https://aglomaps.revenue.illinois.gov/arcgis/rest/services/MPEA/MapServer/0) | Compare all three components with the saved response and the legal descriptions. Verify dates before extending the 2026 edition. Check inside, outside and edge points with `pnpm taxability:geo`. |
| South Carolina | [Form ST-575](https://dor.sc.gov/sites/dor/files/forms/ST575.pdf) | A new revision changes each county's unprepared-food rate rule: end the old row the day before and add the new one. Compare every municipality's row with its county's. |
| New York City | [Parking bulletin TB-ST-679](https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/parking-nyc.htm), [TB-ST-677](https://www.tax.ny.gov/pubs_and_bulls/tg_bulletins/st/parking.htm) and [the city page](https://www.tax.ny.gov/bus/st/parking_nyc.htm) | Check the 6% city rate, the commuter district rate and Manhattan's additional 8% with its resident exemption. |
| Wisconsin resort areas | [Publication 403](https://www.revenue.wi.gov/DOR%20Publications/pb403.pdf) | Check the list of municipalities, each start date, the two rates and the industry list. Minocqua (a town) is mapped to its county subdivision from July 1, 2026. |
| Nebraska | [Occupation taxes](https://revenue.nebraska.gov/government/occupation-taxes) | Check local adoption and whether a passed-on charge enters the taxable base. Never substitute a flat statewide surcharge. |
| Wisconsin room taxes | [DOR room tax contact list](https://ww2.revenue.wi.gov/VaultPublic/rest/rt/WIRoomTaxContact.csv) and [Wis. Stat. § 66.0615](https://docs.legis.wisconsin.gov/statutes/statutes/66/vi/0615) | Added 2026-12-19: every municipality in the list is mapped at its listed rate. Compare the whole list on each run; a new row is a new tax, a changed rate starts a new dated row. |
| Indiana innkeeper's taxes | [DOR County Innkeeper's Tax table](https://www.in.gov/dor/resources/tax-rates-and-reports/rates-fees-and-penalties/county-innkeepers-tax/) | Added 2026-12-19: every county in the table is mapped. Check new counties, rate changes with future effective dates, and the footnotes (room minimums, exemptions); Elkhart (30-room minimum) and Wells (no present rate) stay not researched. |
| Virginia meals taxes | [Va. Code § 58.1-3833](https://law.lis.virginia.gov/vacode/title58.1/chapter38/section58.1-3833/) and [§ 58.1-3840](https://law.lis.virginia.gov/vacodefull/title58.1/chapter38/) | No statewide table exists. A county, city or town not researched answers "not researched" for meals (`VA:additional:county-meals-unresearched`, `VA:additional:town-meals-unresearched`); research a locality's own ordinance or tax page to replace its row. Priced from their own pages on 2026-12-19: [New Kent](https://www.newkent-va.us/206/Consumer-Tax), [Suffolk](https://www.suffolkva.us/183/Business-Tax-License), [Falls Church](https://www.fallschurchva.gov/FormCenter/Commissioner-of-the-Revenue-4/Falls-Church-City-Monthly-Meals-Tax-Repo-221), [Franklin](https://www.franklinva.gov/210/Commissioner-of-the-Revenue), [Poquoson](https://www.poquoson-va.gov/DocumentCenter/View/4507/City-of-Poquoson-Adopted-Annual-Financial-Plan-FY-2027), [Portsmouth](https://www.portsmouthva.gov/food-beverage-tax), [Manassas Park](https://files-backend.assets.thrillshare.com/documents/asset/uploaded_file/6147/Cmp/1dd9d6eb-dbd6-4722-98dc-b0650993ceaf/Meals-Tax-Application-Food-Vendor.pdf?disposition=inline), [Ashland](https://ashlandva.gov/184/Taxes) and [Haymarket](https://www.townofhaymarket.org/1377/Meals-Tax); a town with its own meals tax is outside its county's (§ 58.1-3833). James City, Hampton, Fairfax city and Williamsburg refuse automated requests and wait for a browser read. |
| Arkansas advertising and promotion taxes | [Act 190 of 2023](https://www.arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2023R%2FPublic%2F&file=190.pdf&ddBienniumSession=2023%2F2023R) | No statewide table exists. A city without a researched A&P tax answers "not researched" for prepared food and lodging (`AR:additional:promotion-unresearched`). |
| Ohio lodging taxes | [Ohio Rev. Code 5739.09](https://codes.ohio.gov/ohio-revised-code/section-5739.09) and [Department of Taxation table S-4, 2018](https://dam.assets.ohio.gov/image/upload/tax.ohio.gov/tax_analysis/tax_data_series/sales_and_use/s4/s4cy18.pdf) | The Department's last lodging table is from 2018 and too old to state a present rate. A county not researched answers "not researched" for lodging (`OH:additional:lodging-unresearched`). |
| Pennsylvania county hotel taxes | [Lehigh rules, Part II](https://www.lehighcounty.org/Portals/0/PDF/Fiscal/hotelRules.pdf), [Wayne rules, Part II](https://www.waynecountypa.gov/DocumentCenter/View/930/Rules-and-Regulations-PDF), [Susquehanna Treasurer](https://www.susqco.com/departments/treasurer-s-office/hotel-room-rental-tax-application) | Check the rate on transient stays against the county return and any new ordinance. |
| Bedford County, PA hotel tax | [Treasurer's page](https://www.bedfordcountypa.org/departments/treasurer/index.php) and [commissioners' minutes, Oct. 14, 2025](https://www.bedfordcountypa.org/CM%20Minutes%2010.14.25.pdf) | Added 2026-12-19: 5% from the day the Treasurer's page was read; the minutes report the increase from January 1, 2026 without stating the rate, so that stretch stays not researched until a county notice gives both. |
| Pittsburgh parking | [City of Pittsburgh taxes](https://www.pittsburghpa.gov/City-Government/Finance-Budget/Taxes) and [2026 parking return](https://www.pittsburghpa.gov/files/assets/city/v/1/finance/documents/tax-forms/2026-pt-tax-form.pdf) | Check each year’s return. Line 7 uses gross receipts including tax. The 2026 multiplier of 0.27273 corresponds to 37.5% of the pretax fee. If the city page blocks downloads, use Aside and file the transcript with `--via browser`. |
