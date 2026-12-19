# Taxability rule maintenance

[← Maintenance](cron.md) · Rules: `artifacts/taxability/rules/` · Watch list: `artifacts/taxability/rules/watch.json` · [Data maintenance](../data.md#taxability-rules)

This is the taxability part of the 14-day maintenance run ([cron.md](cron.md),
step 1b). It keeps the rules behind the API's `code=` current: it downloads
every page a rule cites and every page on the watch list again, finds what
changed, looks for new guidance, and updates the rules. Run the checks below before publishing.
Keep edited rules and watch lists in the private policy backup. If a
gate fails, retain the draft separately and restore the accepted package.

On each run, review the [local tax register](sources.md#local-tax-register).
Check all changed pages, missing quotes, blocked downloads and replacement
editions. Record a blocked fetch as unresolved. Archive a readable copy
from the agency before applying a change. Recheck county and city overlap,
town exclusions and known sunset dates. Refresh the public catalog with
`pnpm taxability:index` after a verified change.

Read first: `CLAUDE.md`, [data maintenance](../data.md#taxability-rules),
`src/taxability/codes.ts` (what each code covers), `artifacts/taxability/rules/*.json`
(the rules) and `artifacts/taxability/rules/watch.json` (the pages watched for news).

Every page read while researching rules is filed in the archive, cited or
not ([cron.md](cron.md), Rules): the public archive shows what a rule was
weighed against, not only what it cites.

## Rules

- Official sources only: a tax agency's pages, its statutes, regulations,
  bulletins, notices and rulings. A commercial guide may point you to a page;
  it is never the citation.
- Every rule cites the page it was read from and quotes the sentence that
  settles it, word for word. A change you can't cite isn't made.
- When the evidence can't settle a treatment, the rule says `conditional`
  with the facts it turns on, or the rule isn't written; never guess, and
  never fall back to the general rate.
- Never open `artifacts/taxability/research/evals/` to write or change a rule: the
  cases are the test. You may run `pnpm bench taxability`; when a case scores
  wrong, read the page it cites (`--list` names the case), and decide from
  the page, not from the case.
- Work in the run's database and `artifacts/maintenance/<run>/`. Rule
  changes reach `main` only past `maintain taxability-check` (step 4).

## Product matrix replay

For each [published state matrix](https://sst.streamlinedsalestax.org/otm),
check the version, publication date, effective date and comments. Archive the
Library of Definitions CSV and the corresponding Certificate of Compliance.
Check question 302010 and any exceptions before extending a state rule to
local taxes. An X alone cannot establish a numeric rate.

Run `pnpm exec tsx scripts/taxability/check-taxability-matrices.mts` against the archive.
It verifies the product references and reproduces the marks in
`src/taxability/matrix-2026.ts`. Reference 32000 is state-specific free text.
Eight related categories already have codes whose definitions may differ.
The other references have their own entries in `matrix-products.ts`.
Each form's `from` is the later of its Published Date and Effective Date,
which the script checks against the archived form. A rule read only from a
state's matrix starts on that day, and `matrix.ts` offers the form's marks as
evidence from that day to the end of its year.
When updating the snapshot, retain historical evidence and review the
applicable dates in `matrix.ts`. Add cited examples under `artifacts/taxability/research/examples-2026-12`
and score them with `pnpm bench taxability --files --cases artifacts/taxability/research/examples-2026-12`.
The standard check runs the example tests before checking the private evals.
`pnpm exec tsx scripts/evidence/check-evidence.mts` checks the archived source and
quotation of each local example alongside the private case sources.

For medical and software exemptions, verify the exact product, prescription,
payer, delivery method and contract terms against the cited row and statute.
Review comments and narrower rows for exceptions. Tennessee's state exemption
alone cannot settle its local taxes. Use the [rule replay](../benchmarks.md#taxability)
to check all dates and choices after updating rules. Verify municipal cases
with the specific address part code and a control outside the jurisdiction.

Review equipment use separately from the purchaser. A resident and a facility
can buy the same equipment under different rules. For software, check the
buyer, delivery method, and whether maintenance includes support, updates or
both. Some forms report percentages instead of checkboxes. Preserve those
fields verbatim and cite an independent rule before settling the amount.

A public lookup can publish a dated product decision separately for each
jurisdiction. Save the actual response and request body with
`taxability file-answer URL PATH --method POST --body-file BODY`.
For each rule, check the category against the public product code, identify
the jurisdiction and the published effective date, and quote its exact
response record. The catalog keeps each request's captures separate and pins
a citation to the response containing its quote. The verifier and evidence
text view read gzip-compressed archives and preserve JSON records as text,
including any HTML embedded in the response. Review
mixed decisions and qualifying explanatory text against the local rules.
For the next review, submit the current dated query again; the ordinary
page-fetch check uses GET and cannot repeat a dated POST lookup.

## Separate-tax rates

A separate tax's rate is data, not a rule: `artifacts/taxability/rules/taxes.json`
lists each tax's dated rates, with the page that states each, and the
shared rule keys it follows. Ingest loads them as `tax_rates` rows of type
and class `additional` and the tax's `tax_definitions` row. A tax with a
rule but no rate on a date is not researched there, never 0 and never the
general rate. Two rates in force on one day, a rate for a tax `areas.json`
doesn't map, or a shared key that is itself a tax or another state's stop
the ingest.

A tax is owed at the seller's location unless its entry says otherwise: a
source whose own words place the sale where the buyer receives it
(Wisconsin's premier resort area tax: "a sale is sourced to the location
where the purchaser receives the product") gets `"sourcing": { "at":
"destination", "source": { "url", "quote" } }`, the quote that sentence.
Without `site=seller` the lookup settles a destination tax from the address
and asks whether the sale is made at a seller location inside a seller
tax's area. Leave the default where the source says nothing about it.

Use the publisher’s URL for the specific capture and copy the relevant
row into `source.quote`. For XLSX files use the archive’s comma-separated
cells, including empty cells. For a PDF table use the complete printed row
if reading order separates columns. Keep headings and reviewer notes outside
the quote. For a browser transcript, keep any fragment distinguishing its
capture. Ingest generates the archive link from the matching bytes.

Many taxes with one treatment share one rule key. For instance, if 500
California cities each charge a transient occupancy tax that applies to the
same lodging codes, write the rules once under `CA:additional:lodging`
(which is not itself mapped) and list it as each city's shared key:

```json
[
  { "tax": "CA:additional:01:66000:lodging", "shared": ["CA:additional:lodging"],
    "rates": [
      { "rate": 0.105, "from": "2010-01-01", "to": "2024-12-31",
        "source": { "url": "https://example.gov/city-a/tot", "quote": "The tax is 10.5% of the rent." } },
      { "rate": 0.11, "from": "2025-01-01", "source": { "url": "https://example.gov/city-a/tot-2025" } }
    ] },
  { "tax": "CA:additional:01:44000:lodging", "shared": ["CA:additional:lodging"],
    "rates": [{ "rate": 0.14, "from": "2008-01-01", "source": { "url": "https://example.gov/city-b/tot" } }] }
]
```

Each of the 500 entries names its own tax, mapped in `areas.json`, and its
own dated rates; the product rules exist once. A tax charged as a fixed amount, not a rate
(Georgia's $5 a room-night hotel fee), has rows of `amount` (dollars) and
`per` (`night`, `day`, `rental` or `item`) in place of `rate`, one or the
other on a day, never both: where its rule makes it taxable the answer
lists the amount in `amounts`, beside the rate and never in it. An amount
that holds only in some case no sale fact settles (a fee by property size)
isn't loaded: the tax stays mapped with no amount. A city whose treatment
differs for some codes writes its own rule for those codes under its own
key: a tax's own rule comes first, then its shared keys in order, for each
code, among the rules in force on the sale's day (an own rule that has
ended leaves the shared one; before the own key's earliest verified day
the tax is not researched). A tax reached through several keys is charged
once. A narrower code the tax's broader rule would reach but the source
exempts (Chicago's residential parking under its parking tax) gets its own
`exempt` rule on that code: the narrower rule wins for it, and the broader
code becomes conditional on the kind. A prose exception on the broader
rule doesn't do that. A package that maps separate taxes in `areas.json`
must have `taxes.json` (an empty list at least), and ingest refuses a
package that drops every rate of a tax still mapped. The keys, figures and
addresses above illustrate the shape only.

Each entry's `name` is what callers see for the tax (`taxes[].name`): what
the publisher calls it, from the entry's own quote, its rules' citations or
summaries, or its area, in sentence case with no rate, date or key words
("Acton local room occupancy excise"). A key that one place imposes names
that place; a key several places each impose writes `{place}`, which the
answer fills with the outline the seller was matched in ("{place} local option
meals excise" reads "Boston local option meals excise"): the outline's
`place` attribute, the Census NAME, a county keeping its full name ("Hood
County"). Where no source names the tax, describe what it taxes ("{place}
local tax on lodging") rather than invent a name. A mapped tax with no rates
gets an entry with a `note` and no `rates` to carry its name. Write names as a
reviewed mapping applied by a script, not by hand
(`artifacts/taxability/research/round1/tax-names/`); after a boundary
edition loaded before the `place` attribute, rerun
`pnpm ingest --kind boundaries --no-fetch` so `{place}` reads the short name.

`npx tsx scripts/taxability/convert-separate-rates.mts [RULES_DIR] [--check]` moves a
fixed rate written on separate-tax rules into `taxes.json` and makes those
rules `taxable`. It leaves alone a tax whose rate differs by product on
one day, rules with a base or a rate class, and every other rule, byte for
byte; running it again changes nothing. Its source quote is the first
citation with a percent sign, which can be a statute's limit rather than
the place's rate: check that each `source.quote` states that rate for that
place.

`npx tsx scripts/taxability/load-separate-taxes.mts FINDINGS.json [RULES_DIR] [--dry]`
loads reviewed separate taxes from a findings file (the research shape,
`{state, taxes, rules?}`). Each row of `taxes` is one tax at one place:
`place`, `geoid` (`place:4801000`, `county:48027`, `cousub:…`), `tag`,
`rate`, `from`, `to`, `url`, `quote`, and optionally `key` (reuse an
existing tax), `shared` (its shared rule keys) and `hold` (skipped). Rows
naming one key are one tax: its dated rates and its areas. A row with
`rate: null` maps a tax known to reach the place with no researched rate
(a county levy whose reach inside cities its source doesn't state, a list
row printed 0 or blank): the place stays not researched, and its `note`
(written to the taxes.json entry, which the service doesn't load) says why.
Where a state lets its localities levy a tax at rates their own ordinances
set and publishes no statewide table, one rate-null tax maps every
locality not yet researched, with a shared rule naming the codes the
enabling law reaches (Virginia meals, Arkansas advertising and promotion,
Ohio lodging): a sale there answers not researched for those codes
instead of silently charging nothing. Research a locality's own page to
give it a priced tax and drop it from the catch-all.
A row with `excluded: true` names a place inside the tax's area that the
tax doesn't reach (a city inside a county whose tax is on its
unincorporated area); the loader writes the exclusions as one
`excluded` row of areas.json per tax and kind. `rules` are
written as given, each replacing the row of its tax, code and `from` (the
shared keys' rules, a general rule whose open condition the new rates
settle). A row may give `amount` and `per` in place of `rate`. A tax's
areas and exclusions are the file's: an exclusion the file no longer lists
is removed (and printed). Everything else merges with what taxes.json has: a
new rate replaces the row with the same `from`, earlier and later rows
stay, an open-ended row ends the day before a later one starts, rows that
would still overlap stop the load, and shared keys or a note the file
leaves out stay. The merge is `src/taxability/separate-load.ts`. The loader
keeps taxes.json and areas.json in step, touches only what the file names,
checks the result with the rule reader on a copy before writing, and
changes nothing when run again.

The same loader reads the rates review's fixed amounts
(`flat-amounts.json`, a list of `{tax, place, geoid, amount, per, from,
to?, when?, applies_to, source{url, quote}, note?}`): `tax` is a key or a
name (one tax where every place has the same amounts, else one per place),
a row with `when` (the amount holds only in that case) or a whole-state
`geoid` is held, and each code in `applies_to` that none of the tax's keys
has a rule for gets a `taxable` rule under the tax's own key, citing the
row's source. Review files live
in `artifacts/taxability/research/<round>/rates/`.

## One jurisdiction's own rules

How a part picks its rule (the keys, most specific first) and how a class
rate is charged are in the [API note](../context/api.html#code); where class
rates come from is in the [refresh note](../context/refresh.html#class-rates).
Here, what to do:

- **A separate tax on a product** uses
  `XX:additional:<tag>` or a legacy `XX:additional:<part code>:<tag>`. For example,
  `IL:additional:x:0160001:restaurant` identifies Chicago's restaurant
  tax. Use a stable tag and a dated row for each exact product. Map the
  tax in [areas.json](../../evidence/taxability/README.md) to the reviewed
  outlines: every mapped tax is a separate tax. Its rule says `taxable`
  where the tax applies at its own rate, which comes from `taxes.json`
  (below), and `exempt` where it doesn't. A rule may still state a rate
  (`special_rate`, or a case's own rate) where the tax charges a product a
  rate apart from its own. Never a rate class: a separate tax is not a
  rate part. Use separate tags for taxes that can stack. A tax may span
  multiple rate parts. If a smaller area qualifies, encode
  that condition explicitly until a verified polygon is available: map
  the tax to the smallest loaded outline that holds every place it could
  reach (the county, less the excluded cities) and let the rule ask where
  the sale is, in the source's words (Alabama's police-jurisdiction and
  Baldwin lodging-district taxes). Never link an id no outline supplies;
  `pnpm taxability:audit` refuses it.
  Never infer membership from the postal city. Before the earliest
  verified date, or on a broader product with only a narrower rule,
  the additional tax remains unresearched. See the
  [response example](../context/api.html#additional-taxes).
- **One city's or county's own rule**: key it `"XX:local:<part code>"`,
  the part's `code` in a rate answer (`pnpm rate CO "200 E Colfax Ave"
  Denver 80203` shows Denver's city part as `01:ttr17`), never its name.
  Keep composite identifiers exactly as returned, including the adapter's
  `@` and `>` separators or internal spaces in combined identifiers.
  Say in the summary which place it is, and in the notes that the other
  parts keep the broader rules; ingest warns on a part code the
  database's rates don't have. Date it from the day the source verifies:
  before an `earliest_verified` one-part rule, that part is not researched
  for the code, not answered by the state's rule.
- **A state rule that covers only state-administered taxes**: key it
  `"XX:administered"` (Colorado's software rules, candy and soft drinks).
  The self-collected parts it skips are listed by part code in
  `src/taxability/self-collected.ts`, from DR 1002's table of home-rule
  cities the state doesn't collect for (66 in the 12/26/24 edition; the
  publication is now a Looker Studio report): check the list against it
  each January and July. Every other Colorado state rule still answers for
  self-collected parts with no rule of their own (1,836 part and code pairs
  on 2026-11-03), though its notes say home-rule cities weren't researched.
- **A class of sale a state's table rates per jurisdiction** (a city's
  restaurant rate, a county's food rate): load the rates (a reader in
  `src/ingest/class-rates.ts`) rather than write a rule per city, and write
  one rule per state with `"rateClass"` in place of `"rate"`. Cite the page
  saying the class applies to the code, and say in the notes where the
  rates come from. Loaded today: Arizona's restaurants and bars class
  (dine-in, catering, a restaurant's cold food, drinks served) and its
  cities' food rates; Alabama's food rates; Illinois's grocery rates from
  2026 (conditional in the Metro East district, where IDOR gives a rate
  for a retailer liable for its tax and one for a retailer who isn't);
  Utah's county restaurant tax (restaurant food and drinks served).
- **Utah's rate chart, every quarter**: the restaurant tax comes from the
  Tax Commission's chart for the quarter
  (`files.tax.utah.gov/tax/salestax/rate/<yy>q<n>simple.xlsx`). Refresh
  files the loaded quarter's chart and keeps every archived quarter's
  rates; a quarter with no chart filed has its local parts not researched
  for those codes, so check it is in the archive when the quarter's
  Streamlined files arrive ([sources](sources.md)).

Check these product and location distinctions when maintaining the rules.

- **Virginia** applies a reduced rate to disposable diapers and menstrual
  products, including period underwear. Reusable cloth diapers keep the
  general rate. The state portion ended on January 1, 2023. See Virginia
  Tax Bulletins [19-8](https://www.tax.virginia.gov/laws-rules-decisions/tax-bulletins/19-8)
  and [22-12](https://www.tax.virginia.gov/laws-rules-decisions/tax-bulletins/22-12).
- **Illinois** applies its 1% state rate to qualifying medicines and medical
  appliances. Keep local parts unresolved until the additional taxes
  described by [IDOR Publication 113](https://tax.illinois.gov/content/dam/soi/en/web/tax/research/publications/pubs/documents/pub-113.pdf)
  are verified for the address. Grocery rates cannot settle those parts.
- **Montana** uses `MT:state` for the state exemption. A verified resort
  treatment needs its own local rule. Check the town or district schedule
  when the state directory and the collector disagree.
- **Idaho** keys the grocery exemption for Cascade to `01:13150` from
  January 1, 2027 through December 31, 2031. Check [the city’s renewal
  notice](https://cascadeid.us/localoptiontax/) before extending that period.

Known local treatments not yet written as rules (research these next, by
population):

- **Colorado home-rule cities**: Lakewood's grocery treatment (its code is
  on Municode, which refuses scripts); candy and soft drinks in Colorado
  Springs, Thornton, Greeley, Pueblo, Centennial, Broomfield; bakery items
  in most cities; Longmont and Loveland groceries (no official page found;
  Loveland's regulation answers 403); Castle Rock (crgov.com answers 403).
- **Colorado software**: home-rule cities that tax SaaS and downloaded
  software have one-part rules (Denver, Aurora, Boulder, Colorado Springs,
  Fort Collins, Arvada, Westminster, Broomfield; Pueblo and Lakewood in
  part). Not settled: Thornton, Centennial and Greeley (Greeley's page
  names downloaded software as taxable, but only in script-loaded text the
  extractor doesn't read), Lakewood's SaaS and prewritten software,
  Pueblo's SaaS, Aurora's modifications. The state's change (HB 26-1223: software
  taxable however delivered from 2027-01-01, unless custom or under a
  negotiated license) is modeled for the state and state-administered
  local taxes (the CO rules); a self-collected home-rule city's part isn't
  answered by them (CO:administered).
- **Arizona**: hot food and sandwiches stay at the retail rate (which
  classification a grocery's hot food falls under at the city level wasn't
  settled), and food for home consumption stays conditional: counties and
  the cities with no 062 row have no food rate in the table to settle it.
  Rentals are answered at the retail rate, though four cities' rental
  class (214) differs from it (Benson, Colorado City, Casa Grande, St.
  Johns): the monthly CSV gives no county rental rows, so a rental class
  would leave every county part unresearched (the PDF's Table 1 has them).
  In the Maricopa county regions with the stadium car rental surcharge
  (A.R.S. 5-839), a rental of less than a year at $76.93 or more carries
  the 3.25%; a cheaper one, a temporary replacement car (a flat $2.50) and
  peer-to-peer car sharing (not read) stay open. Cold food a restaurant
  sells to go is settled by the state rule's facts (eating facilities, a
  drink in a cup) for the local parts too, at their restaurants and bars
  rates; a seller with no eating facilities stays open for the local
  parts, because county parts have no food-for-home-consumption rate in
  ADOR's table (their exemption isn't a row).
- **Alabama**: Elmore County's rate inside its cities has no food rate (its
  GROC codes don't follow its county rule), so groceries there are not
  researched; likewise vending food. A part with a general rate but no
  AMUSE row (Marion County, Prattville, Cullman) leaves parking at a place
  of amusement open. Car rentals stay open where a locality has a rental
  tax but no AUTO row, charges the TRANV passenger-vehicle rental tax
  (Mobile, Montgomery, Pike Road, Jefferson County), or files its rental
  tax under a county code the county rules don't place (Calhoun, Chambers,
  Russell). Local lodgings taxes are not loaded: county lodgings codes
  split counties by city limits and districts (Baldwin County's lodgings
  district) that the sales tax county rules don't describe, and RMFEE is a
  fee per room night, not a rate.
- **Illinois**: a business district's address has no grocery rate in
  IDOR's files (they list locations), so groceries there are not
  researched. In the Metro East district, a rule whose case is "the
  location's grocery rate" (cold deli food, premade sandwiches) lists no
  outcomes, as that rate is itself two cases. Chicago now has conditional
  restaurant and MPEA rules for dine-in, cold restaurant takeout, hot
  prepared food, soft drinks and on-premises alcohol. Soft drinks also
  have a packaging condition. Verify the [three seller districts](../../evidence/taxability/README.md)
  separately from city membership. Check the receipts threshold and watercraft
  rule against IDOR guidance at each refresh. No sale fact names the
  watercraft, so the exempt off-site case settles only for a store.
- **Minnesota** has separate dine-in and cold restaurant takeout rules
  for Detroit Lakes, Mankato, Marshall, North Mankato and Proctor.
  Minneapolis downtown, citywide live entertainment and Giants Ridge
  food rules cover dine-in, cold restaurant takeout, hot prepared food and
  soft drinks. Seller type and live entertainment are general sale facts.
  The published taxing-area map marks the Oak Grove and east-bank property
  exclusions. A restaurant within the verified dated area is subject to the
  downtown tax. Review the [Minnesota sources](sources.md)
  before extending district dates. Liquor requires separate review.
  St. Cloud lacks a city part. Check DOR fact sheet 164S for remaining
  cities and products. Duluth's existing city rule handles the seller's
  annual threshold. Hot food and catering remain open there.
- **Dine-in restaurant meals** have separate 1% rules in Wake County,
  NC (`00:183`), Aberdeen, SD (`01:00100`) and Medina, ND (`01:51860`).
  Check Wake County's return for the adopted rate and the state law for
  scope. The county's transit part is separate. Medina's notice gives
  January 1, 2026 as the effective date. The Wake and Aberdeen rules
  start on the earliest day verified here. Verify takeout, lodging and
  special venues separately before extending the product list.
- **Other special taxes** include Little Rock's prepared food tax on
  dine-in and cold restaurant meals, Philadelphia's on-premises liquor
  tax and Milwaukee County's conditional exposition tax on those meals,
  soft drinks and candy. Check other products and applicable dates
  separately.
- **Utah**: the restaurant tax before 2026-10-01 (only the 2026 Q4 chart
  is archived), and on the other prepared-food codes (cold deli food,
  platters, bakery items sold by a restaurant).
- **Virginia**: local meals taxes, run by each locality, aren't in the rate
  data.
- **South Carolina** has one unprepared-food rule per county part from
  Form ST-575 (Rev. 2/5/26), and one for Myrtle Beach's tourism
  development part. The text extract reads the form's table column by
  column, so each rule quotes the row's codes cell and gives the row in
  its notes. Earlier revisions weren't read.
- **New York** taxes parking statewide; New York City's parts charge 6⅜%
  locally and Manhattan adds 8% unless the purchaser is a certified
  exempt resident (a `buyer` choice). Municipal facilities are an exception.
- **Wisconsin** premier resort area taxes are conditional on the seller's
  industry (a `seller` choice), for goods.general only. Minocqua has no
  rule yet (a town, with no rate part), nor do the other products a listed
  seller sells.
- **Texas hotel taxes** are separate taxes: the 6% state hotel occupancy
  tax (`TX:additional:state-hotel`, every county) and each city's hotel and
  venue hotel tax (shared rule `TX:additional:lodging`) from the
  Comptroller's Local Hotel Occupancy Tax Reporting 2025 dataset, dated
  from the fiscal year's start (2024-09-01). Replace them with the next
  year's report when it appears. County levies are mapped with no rate
  (the report doesn't say whether they reach inside cities), as are cities
  printed 0, blank or misspelled, Laredo's 0.3% venue row and Reno (two
  places of that name). A stay of 30 days or more stays open: the permanent
  resident rule is read only on an undated page.

## 1. Fetch

```bash
pnpm rates maintain taxability     # artifacts/maintenance/<run>/taxability/sources.txt and sources.json
```

Every cited page and every watched page is downloaded again and filed in
`artifacts/evidence/raw/` (a changed page keeps its older copy in `previous/`).
A dated Wayback Machine snapshot never changes, so it is read from the
archive instead; a dropped connection is retried twice before a page
counts as failed.
`sources.txt` lists:

- **CHANGED / NEW**: pages whose text changed, with the lines that are new;
- **QUOTE GONE**: cited sentences no longer on their page, with the rules
  that rest on them;
- **BLOCKED / FAILED**: pages that couldn't be fetched this time (the archived
  copy is kept; nysenate.gov, revenuquebec.ca and princeedwardisland.ca block
  automated fetches).

A page that fails with a certificate error (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`)
usually comes from a server that leaves an intermediate out of its chain.
Download the intermediate its certificate names (`openssl s_client -connect
HOST:443 -servername HOST | openssl x509 -noout -ext authorityInfoAccess`),
check it chains to a trusted root (`openssl verify`), and add it to
`src/taxability/rules/intermediates.pem` with a line saying which site needs it.
Never turn certificate checks off.

A page whose site refuses every automated fetch (403, a challenge page) may
be read in a browser instead, never through a third-party copy and never
past a CAPTCHA. Save the browser's account verbatim as Markdown, first line
`Read in the Aside browser on YYYY-MM-DD from <URL>`, with the sections that
state the tax quoted word for word, and file it with `npx tsx src/cli.ts
taxability file URL PATH --via browser`. The manifest line gets
`"via": "browser"` and the copy is kept as `<name>.md` beside any fetched
copy. The archive shows it as Markdown under a link to the original page (the
file's first line says how it was read); its quotes are marked and
linked as any page's, and citations name the original URL as usual. Copies
filed before the flag (under the page's `.html` name) are typed and labelled
by their first line anyway; `npx tsx src/cli.ts taxability mark-browser`
adds the manifest mark to them without touching the files, and can be run
again at any time. Fetch the page itself whenever the site allows it: a
fetched copy stays the page's archived copy (what citations pin) even when
a browser transcription is filed after it.

A cited page that is gone for good (404, no DNS) keeps its archived copy as
the evidence. Run the link check ([data maintenance](../data.md#links)) with
`--write-offline` so the site says the original is no longer online, and
look for the page's new address before the next rule edit.

A watched CSV or page whose text changes every day without news (a "days
since" column) gets `ignoreColumns` in `watch.json`, as Manitoba's
bulletins list has.

## 2. Discover

1. For each changed watch-list page, read its new lines: a new notice,
   bulletin, ruling or law change. Open each that could touch one of the
   codes (food, catering, software, services, construction, delivery, goods, clothing, alcohol, rental, work on goods)
   in a researched place.
2. For each QUOTE GONE, open the page and find what replaced the sentence:
   a reworded page, a moved section, or a changed rule.
3. Search the web, once per researched place, for changes announced in the
   last two months or taking effect in the next two quarters ("<state>
   sales tax change effective <year> software", "<province> PST budget
   <year> services"). Follow each hit to the agency's own page.
4. A useful official page that isn't watched (a new notices index, a new
   bulletin series) goes into `watch.json` with a line on why.
5. Some watched pages belong to one legislative session: Newfoundland and
   Labrador's bills (`ga51session1`) and Québec's session index, whose
   session page (`projets-loi-44-1.html` after the 2026 election) should be
   added once it exists. When a new session opens, point the entry at it.

If nothing changed and nothing was announced, record "no taxability
changes" in the report with what you checked, and stop here.

## 3. Update the rules

For each change that affects a rule:

- **A new treatment from a date**: end the old rule the day before (`to`)
  and add a rule from that date, `fromIs: "effective"`, citing the notice.
  A change announced for a future date goes in now: rules carry their dates.
- **A reworded page, same treatment**: update the citation's quote (and URL,
  if the page moved).
- **A new exception or condition**: add it to `conditions`, or make the rule
  `conditional` if the code no longer settles the outcome.
- **Something you couldn't settle**: write it in the rule's `notes` and the
  report; don't change the treatment.

### Record how the engine can decide each case

Every reviewed rule must have an internal representation. A settled rule
uses its treatment, rate or class and taxable share. Its listed exceptions
remain exceptions. A `follows` rule points to its dated target. For a
`conditional` rule, keep the full `when`, outcome and source quotations,
and add a `resolve` object to **every** condition. Read every branch of the
rule together, including exclusions. Use one method for the whole rule,
with one exception: a `facts` rule may end with cases of one other method
(one `research`, `calculation` or `jurisdiction` blocker, or a `choice`
among two or more), which stand for the rest of the sale when the facts
sent fit none of the facts branches. Write the facts branches first.
Arizona's stadium car rental surcharge (3.25% or $2.50, whichever is more)
is a facts branch on `item.unitPrice` of $76.93 or more and a `research`
case for the rest; Arkansas's drink rule settles spirits, and beer or wine
where the seller kind settles it, and leaves the rest to a `choice` on the
seller, rather than declining with nothing to ask. A `choice` rest lists
every case, the facts branches' included, so that a caller whose facts
are missing can still pick the whole alternative that fits.

| Method | What belongs in the file | What to check |
| --- | --- | --- |
| `facts` | A nonempty `match` array of typed sale facts | Each object requires all its fields. Any object can satisfy that branch. Branches with different answers must be mutually exclusive; branches with the same answer may overlap. |
| `choice` | A shared `topic` and distinct `when` labels | A person who knows the sale can identify the entire applicable alternative. Retain all qualifiers. Never ask the caller to decide the law. |
| `jurisdiction` | `reason` of `local_rule` or `rate_class` | Identify the missing local evidence or rate table entry. |
| `calculation` | `reason` of `allocation` or `basket` | Document which amounts, shares or totals a calculation will require. |
| `research` | `reason` of `missing_rate` or `statutory_scope` | Use the rule notes to identify the unresolved authority or qualification. |

For example, these predicates belong on the respective Connecticut
`software.saas` conditions starting 2019-10-01.

```json
[
  { "kind": "facts", "match": [{ "businessBuyer": true, "use": "business" }] },
  { "kind": "facts", "match": [{ "use": "personal" }] }
]
```

Business use alone leaves the buyer question open. Mixed use matches
neither branch. Never infer a negative answer from an omitted field.

Facts are general: a field describes the sale, never a named city, state,
tax or law (`src/taxability/facts.ts`). A threshold in one place's law is a
number field and a range in that place's rule. A boolean or enum field
matches by its value; an enum field also takes `{"in": [...]}` (any of two
or more values) or `{"not": [...]}` (any value but these: "any other
seller", which stays right when the field gains a value). A number field matches by a range object with `lt`,
`lte`, `gt` or `gte`, or one lower and one upper bound:

```json
{ "kind": "facts", "match": [{ "consumption": "off_premises", "sellerPreparedFoodShare": { "gt": 50 } }] }
```

An authored fallback can test `{ "absent": true }` on an existing field.
It applies only when the caller omits that field. A supplied value decides
the applicable value-based cases. Use this to preserve an independently
researched fallback while giving a supplied measurement precedence. The
caller omits the field and the fact catalog remains unchanged.

Two branches may share a number field only when no number is in both
ranges. Where a law's test has no general fact, leave it out, say so in
`notes`, and make sure no case that the test could change settles: a seller
type that matches no case keeps the tax open.

An exception on a settled rule may carry `resolve` with `kind` `facts`. When
a caller's facts satisfy every field of one alternative, that tax takes the
exception's treatment and rate. With a field missing or failing, the rule's
usual treatment stands, and nothing is asked. Exceptions that facts decide
must be mutually exclusive, and a `special_rate` one needs its rate.
For a compound choice, repeat e.g. `{"kind":"choice","topic":"construction"}`
on each alternative. The engine returns opaque question and option IDs.
A selection asserts the whole description. Leave it unanswered if none
fits or several might fit. Review each label against the source before
enabling a choice. A missing rate must stay open.

Check that each predicate establishes every requirement in the quoted
source. For example, a shipping-only charge and separate itemization are
distinct facts. Exercise each missing requirement separately. Keep rates
on portions of a price out of single-selection prompts, including when
the caller starts with a broader product code.

Check the [public outcomes](../context/api.html#facts) for a code lookup.
Keep every qualifier in `when`. Check that each advertised fact set selects
the displayed rate, including alternatives in `anyOf`. For independent taxes
check each tax separately. A missing local rate must never become a final
rate when the caller selects a state case.

When adding a fact or topic, update the prompt or label in
`src/taxability/outcomes.ts` and the strict schema in
`src/taxability/decisions.ts` and add tests for each alternative, omissions,
and contradictory or out-of-scope inputs in `src/taxability/index.test.ts`.
Check the old and new dates and each affected tax group. Keep the source
copy and its quote with the rule. Generated broad-code choices come from
the compiler. Narrow the product first. A rate table can also supply
conditional class cases at lookup time. Neither requires another authored row.

Run `pnpm exec tsx scripts/taxability/check-tax-decisions.mts` before ingest. It checks
every reviewed row, exercises fact alternatives and scoped choices, and
checks all compiled conditional segments. Report the counts by method and
any change in blockers. Full classification includes unresolved cases.
It measures representation coverage separately from rates answered and
accuracy on agency examples.

### Check local coverage

Use the [jurisdiction and product coverage skill](../../.agent-skills/jurisdiction-coverage/SKILL.md) to close gaps locally or explicitly request an inventory only. Scheduled maintenance checks what changed. A coverage audit also looks for absent authorities, untested products and local exceptions, even when no watched page changed. Reuse the current run's dated reports and archive. For each affected group, repair rules, rates and areas, build independent cases in a separate context and rerun coverage and benchmarks. Route changes through steps 3 and 4. Keep unresolved items open with the specific evidence still needed.

Reconcile each publisher’s schedule with the active tax and product keys,
including independently administered taxes, exceptions and effective dates.
For each new or changed district, save publisher evidence for seller points
on both sides of each component and exclusion. Include an uncertain edge,
qualifying and nonqualifying sellers, missing facts and an exact total where
supported. Run `pnpm taxability:geo` and inspect
`artifacts/taxability/research/geography/district-coverage.json` for gaps.
Refresh district files at the top level of the policy folder so the local
maintenance ingest picks them up. Keep raw publisher responses in a subfolder.

To find gaps by tax, run `pnpm exec tsx --env-file-if-exists=.env scripts/taxability/tax-gaps.mts [OUT.json] [--date YYYY-MM-DD]`.
It checks the loaded database for missing rates, areas and rules, grouped by state and tax kind.

For the public codes as a whole, `DATABASE_URL=… npx tsx
scripts/taxability/check-code-coverage.mts [RULES_DIR] [--report]` says, for every public
code and every covered place, what a plain request gets at the state level and
for a generic local part, with the place's real parts and class rates:
settled or conditional from a rule filed for the code, inherited from a
broader code (including an `.other` residual) or a split sibling, or not
researched. A broader product can count its kinds' research when every
kind is covered. Separate taxes are counted apart, including explicit
rates in conditional rules. The separate-tax report counts a mapped tax
whose applicable rules all establish exemption under `noCharge`. Such
an area needs no positive rate schedule. Each tax with a missing required
rate is checked to refuse. The report also checks each inclusion and exclusion against the dated outlines used by the seller-area lookup. A tax with an unavailable mapped outline has incomplete geographic coverage for each applicable code, even if its rate and product treatment are known. It also lists the jurisdictions that may set their own base
(self-collected, locally administered or unreached local parts) and the dev
city cases on each pair. The publication gate requires coverage at every
local part, code-specific research for each identified own-base jurisdiction,
and researched applicable separate taxes. Unresolved research or jurisdiction
conditions, missing archived citations, and "No special treatment found"
entries without the three documented search sources leave coverage incomplete.
When a statute determines a product's base for every local part, or a complete
official opt-in register establishes all departures, record the product codes,
verified dates, legal basis and quoted archived citations in
`local-base-research.json`. A mandate limited to particular publisher part
types can specify `partTypes`; only those parts receive credit. The coverage check verifies the quotes and credits
each part only when its directly researched rule is complete and cites the
attested evidence. The own-base report counts these pairs separately from
research of individual ordinances. Revisit expiring register reviews before
crediting a later period.
It writes the gap lists, including local profiles and separate taxes, to
`artifacts/taxability/research/coverage/`. Without `--report` it exits 1 while
any public code has incomplete research or evidence.

## 4. Check, then apply or propose

```bash
pnpm rates maintain taxability-check    # loads the rules into this run's database, then the gates
```

The check loads the rule files into this run's database and files any newly
cited page in the archive. It runs `scripts/taxability/check-tax-decisions.mts --loaded`
to compare every stored condition with the reviewed file and replay the
decisions. It checks every rule changed since the run’s `policy-before` snapshot
(`npx tsx src/cli.ts taxability verify --since "$dir/policy-before"`: each citation quotes its page, the page is
archived, the quote is on it; a removed rule fails, for a person to
approve: `--approved FILE` names the removals a person approved, a JSON list
of `{ "rule": "<tax> <code> <from>", "approved": who and when, "why" }`, and
only a removal not on it fails; a baseline filed under an older schema, such
as one with a sale fact removed since, is compared as filed), runs the regression suite including `src/taxability/index.test.ts`, and scores the benchmark against
the accepted run's: the wrong count can't rise, and no case may be newly
wrong (`taxability score --gate` lists the wrong ids with a fingerprint of
the case set; the accepted run's line is `taxability-wrong:`). If the cases
themselves changed since the accepted run, it stops: a person reviews the
new scores and re-accepts. It ends with `taxability changes pass`, or stops
naming what failed.

- On success run `pnpm taxability:index` and include the public catalog with the release log. The private policy package is part of the Restic backup.
- On failure keep the draft for review, restore the run’s `policy-before` directory as `artifacts/taxability/rules`, and reload the accepted rules before releasing. Record the failed checks and source pages.


A watch-list change alone (a new page to watch, a new session's bills page)
needs no gate beyond the files loading.

Write what changed and where it went in
`artifacts/maintenance/<run>/taxability.md`, for the run's report. `pnpm
rates maintain bench` then scores the loaded rules beside the address sets
and marks a rise in wrong answers, or any taxability case newly wrong, as
`REGRESSION`, as for rates; so rules that failed `taxability-check` but stayed
loaded can't be published. A bench that stops partway leaves no `bench.txt`,
and publish needs one.

## Adding a code

A code held for coverage review remains callable and retains its research and catalog mappings; the public product list, picker and reverse catalog lookup omit it until reviewed.

A new code (clothing and alcohol; rental and service.goods, November 2026) is researched for every
place at once, outside the scheduled run:

- Define it in `src/taxability/codes.ts` with what it includes and excludes,
  name it in `client/src/lib/codes.ts`, and point any broader definition
  that excluded it (goods.general, food.grocery) at it.
- A subcode inherits its parent's rule wherever no rule names it. Descendants of an unrevised split inherit the split parent’s sibling fallback as well. A kind cut
  out of sibling codes that covered it before (a salad from cold prepared
  food, a costume from everyday clothing) goes in `SPLIT_FROM` with those
  siblings, so it answers as they do and the broad code's answer doesn't
  change; a kind added to the parent's scope that no code covered goes there
  with an empty list. Diff the compiled table for the existing codes before
  and after (every chain and code): nothing but the new codes should change.
- A code split because a rule's `choice` asked exactly that distinction
  (raw animal food or not in assembled uncooked food, December 2026) takes
  that question's branches as rules on the new codes, each keeping the
  citation whose quote states its branch and every other exception of the
  rule; where both kinds now have rules, the parent's rule goes, so the
  broad code answers from its kinds (settled where they agree, else asking
  which kind). A branch no quote states stays a question.
- A code for a charge stated separately on its parent's bill, not a kind
  of what the parent sells (`food.catering.service`), goes in `CHARGES`:
  the parent answers without it, so a place that treats the charge apart
  doesn't turn the parent into a question, and the charge answers by its
  own rule, else the parent's.
- After the freeze, a kind cut out of an `.other` code (a physician's
  services from `service.professional.other`) goes in `SPLIT_FROM` with that
  `.other` code, whose definition and rules stay as they were: callers who
  send `.other` keep its old meaning, and a place whose rule tells the kind
  apart keeps asking there. Only the new code settles it.
- Inheriting is right only where the parent's rule is right for the kind. A
  settled parent rule whose prose exception is the new kind (Minnesota's
  "clothing exempt, except fur") gives the kind the parent's main treatment
  until the rule is split onto the kind's own code: split those first.
- Research drafts may come from parallel agents, a few places each; each
  draft names its pages, downloaded. Nothing in a draft is trusted: every
  page read (cited or not, but not a block page) is filed with `npx tsx
  src/cli.ts taxability file URL PATH` (`--via browser` for a page read in a
  browser, see [Fetch](#1-fetch)), every quote is checked against its
  copy (`taxability verify --since DIR`), and every treatment is read
  against its quote before the rule is appended.
- A price limit is a condition naming the amount. Where only the part of
  the price above it is taxed (Massachusetts's $175, Rhode Island's $250),
  write one `facts` case on `item.unitPrice` with `"bands": [{ "above": 175 }]`:
  the engine taxes that slice of the price and the answer's rate is on the
  whole charge. A band has `above` (exclusive) and `upTo` (inclusive), and a
  band with neither is the whole price, so `[{}, {}]` charges a part's rate
  twice (a local tax equal to the local sales tax). Bands go on a taxable
  or special_rate case, never beside `base`, and a band with a limit needs
  `unitPrice` in every alternative of the case.
- Model a separate charge with a reviewed additional key and area binding when the evidence establishes both. A tax charged instead of the
  sales tax is the rule's treatment: exempt, with the other tax named,
  except where the place's existing rules already model it as the rate
  (Vermont's, New Hampshire's and Rhode Island's meals taxes, which reach
  drinks served too).
- A settled rule's conditions are its rare exceptions. Where an exception is
  a common kind of the code (shoe repair and tailoring under repair, a car
  wash under cleaning, a lump-sum invoice), the rule is conditional, with
  the general case its own condition.
- A draft whose conditions list only one outcome (dry cleaning exempt, the
  rest unread) isn't a rule: the code stays not researched there.
- Where no official text settles a place, write no rule and list the gap in
  the commit message.

## The frozen contract

Codes and sale facts are frozen from the December 2026 release: a caller's
code or fact never disappears or changes meaning. Add a narrower code under
a broad one instead of redefining the broad one, and a new fact or value
instead of renaming one; a code whose meaning must change becomes a new code.
`src/contract.json` records every public code (with a hash of its
definition), every fact with its type, unit, bounds and values, and the API's
parameters, response fields and enum values; `src/contract.test.ts` fails on
a removal, rename or changed definition unless `contract.json`'s `deprecated`
lists the key as `"<release>: what a caller gets now"` (kept accepted, as an
alias or a no-op). Run `pnpm contract` after adding codes or facts to record
them, and note the change in the release's entry in
`client/src/lib/data-releases.json`.

The contract file does not list the raw Streamlined codes (`sst.NNNNN`), so
the test can't catch one dropped: a row promoted to a named code keeps its
raw code as an alias (`RAW_ALIASES` in `matrix-products.ts`; `sst.51300`
answers as `hygiene.oral`), and `src/taxability/index.test.ts` checks that
every Streamlined row's raw code still parses. A raw code is never removed.

Where two sibling codes both fit a sale, the one naming the narrower
circumstance wins (dine-in, bakery and platter over hot; vegetable juice is
`food.grocery`, not `food.juice`). That precedence is written on
`/docs/taxability#precedence` and in unreleased siblings' definitions, never
by rewording a released one.

## Code mapping

`src/taxability/code-mapping.json` relates every public code to the
Streamlined reference numbers and to Stripe Tax, TaxJar and Avalara codes,
for callers switching from one of them. It is the one source for the
`/docs/code-mapping` page, for `mappings` on `GET /v1/products/{code}`
and `?from=catalog:code` on `GET /v1/products`, and for `fromCatalog` in
`code-mapping.ts` (any catalog code to ours, with facts). `/v1/rate` never
takes a vendor's code.
Each entry names the catalog's code and short name and a `fit`: `exact`,
`broader` (theirs covers more), `narrower` (theirs is one kind of ours),
`none` (searched, nothing fits; the note says why) or `unverified` (the
catalog's page couldn't be read; the note says why, and a code it keeps is
carried over, not re-read). Where their code says more than ours, `facts`
names the [sale facts](../../src/taxability/facts.ts) that say the rest
(`{"use": "business"}`; `null` for an amount the caller sends). Each
catalog's page and read date are in `catalogs`; an entry may give its own.

`narrower` means every item their code covers is inside our code's
definition. If any part of theirs falls outside ours (store-baked bread under
a grocery code, vegetable juice under a fruit-juice code), the entry is
`broader` with a note saying what spills over, even when most of it fits.

`"safe": true` is written by hand after review: their code reads as our code
alone, with only the facts recorded. Only an `exact` or `narrower` entry can
carry it, only when that vendor code appears under no other code of ours in
the catalog, and never with a `null` fact. Nothing infers it from `fit`;
leave it off when in doubt (an Avalara hot platter is both
`food.prepared.hot` and `food.prepared.platter`, so it isn't safe). When an
edit maps a vendor code to a second code of ours, remove `safe` from the
first; the test fails until you do.

- When a code is added, split or renamed, update its entries in the same
  change: every catalog, an explicit `none` where nothing fits.
  `src/taxability/code-mapping.test.ts` fails on a public code without an
  entry in each catalog, on an entry for a code that no longer exists, on a
  fact the API doesn't take, on a `safe` entry that breaks the rule above,
  and when the client's code list disagrees.
- On the fortnightly run, read the vendors' lists again (the
  [watch list](sources.md#watch-list)): a code withdrawn, renamed or newly
  closer to one of ours changes its entry and the catalog's `read` date. A
  list that can't be read leaves its entries as they were and marks the
  catalog's note; never fill an entry from memory or another vendor's list.
- Copy a code and its short name from the vendor's own list; not its
  description.
