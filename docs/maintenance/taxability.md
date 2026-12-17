# Taxability rule maintenance

[← Maintenance](cron.md) · Rules: `src/taxability/rules/` · Watch list: `src/taxability/rules/watch.json` · [Data maintenance](../data.md#taxability-rules)

This is the taxability part of the monthly maintenance run ([cron.md](cron.md),
step 1b). It keeps the rules behind the API's `code=` current: it downloads
every page a rule cites and every page on the watch list again, finds what
changed, looks for new guidance, and updates the rules. A change that
passes mechanical gates (`pnpm rates maintain taxability-check`: every
changed rule's quote is on its archived page, the files load, the tests
pass, no benchmark case newly wrong) goes to `main` and into the
month's release; anything short of them goes to a pull request for a
human, and the release keeps `main`'s rules.

Read first: `CLAUDE.md`, [data maintenance](../data.md#taxability-rules),
`src/taxability/codes.ts` (what each code covers), `src/taxability/rules/*.json`
(the rules) and `src/taxability/rules/watch.json` (the pages watched for news).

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
- Never open `artifacts/taxability/evals/` to write or change a rule: the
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

Run `pnpm exec tsx scripts/check-taxability-matrices.mts` against the archive.
It verifies the product references and reproduces the marks in
`src/taxability/matrix-2026.ts`. Reference 32000 is state-specific free text.
Eight related categories already have codes whose definitions may differ.
The other references have their own entries in `matrix-products.ts`.
When updating the snapshot, retain historical evidence and review the
applicable dates in `matrix.ts`. Add cited examples under `artifacts/taxability/examples-2026-12`
and score them with `pnpm bench taxability --files --cases artifacts/taxability/examples-2026-12`.
The standard check runs the example tests before checking the private evals.
`pnpm exec tsx scripts/check-evidence.mts` checks the archived source and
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

## One jurisdiction's own rules

How a part picks its rule (the keys, most specific first) and how a class
rate is charged are in the [API note](../context/api.html#code); where class
rates come from is in the [refresh note](../context/refresh.html#class-rates).
Here, what to do:

- **One city's or county's own rule**: key it `"XX:local:<part code>"`,
  the part's `code` in a rate answer (`pnpm rate CO "200 E Colfax Ave"
  Denver 80203` shows Denver's city part as `01:ttr17`), never its name.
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
- **Alabama**: Elmore County's rate inside its cities has no food rate (its
  GROC codes don't follow its county rule), so groceries there are not
  researched.
- **Illinois**: a business district's address has no grocery rate in
  IDOR's files (they list locations), so groceries there are not
  researched. In the Metro East district, a rule whose case is "the
  location's grocery rate" (cold deli food, premade sandwiches) lists no
  outcomes, as that rate is itself two cases. Chicago's 3% soft drink tax, 0.5% restaurant tax and the 1%
  MPEA food and beverage tax aren't in the rate data.
- **Minnesota**: Minneapolis's 3% Downtown restaurant tax (an area smaller
  than the city, not a part) isn't in the rate data, nor are St. Cloud's
  (no city part in the answer), Mankato's and other cities' food and
  beverage taxes (DOR fact sheet 164S). Duluth's 2.25% food and beverage
  tax has rules on Duluth's city part for food served or sold by bars and
  restaurants (conditional on the seller's $100,000 in yearly sales); its
  hot food and catering aren't settled.
- **Utah**: the restaurant tax before 2026-10-01 (only the 2026 Q4 chart
  is archived), and on the other prepared-food codes (cold deli food,
  platters, bakery items sold by a restaurant).
- **Virginia**: local meals taxes, run by each locality, aren't in the rate
  data.

## 1. Fetch

```bash
pnpm rates maintain taxability     # artifacts/maintenance/<run>/taxability/sources.txt and sources.json
```

Every cited page and every watched page is downloaded again and filed in
`artifacts/sources/` (a changed page keeps its older copy in `previous/`).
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
rule together, including exclusions. Use one method for the whole rule.

| Method | What belongs in the file | What to check |
| --- | --- | --- |
| `facts` | A nonempty `match` array of typed sale facts | Each object requires all its fields. Any object can satisfy that branch. Branches must be mutually exclusive. |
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
and contradictory or out-of-scope inputs in `test/tax-decisions.test.ts`.
Check the old and new dates and each affected tax group. Keep the source
copy and its quote with the rule. Generated broad-code choices come from
the compiler. Narrow the product first. A rate table can also supply
conditional class cases at lookup time. Neither requires another authored row.

Run `pnpm exec tsx scripts/check-tax-decisions.mts` before ingest. It checks
every reviewed row, exercises fact alternatives and scoped choices, and
checks all compiled conditional segments. Report the counts by method and
any change in blockers. Full classification includes unresolved cases.
It measures representation coverage separately from rates answered and
accuracy on agency examples.

## 4. Check, then apply or propose

```bash
pnpm rates maintain taxability-check    # loads the rules into this run's database, then the gates
```

The check loads the rule files into this run's database and files any newly
cited page in the archive. It runs `scripts/check-tax-decisions.mts --loaded`
to compare every stored condition with the reviewed file and replay the
decisions. It checks every rule changed since `origin/main`
(`npx tsx src/cli.ts taxability verify`: each citation quotes its page, the page is
archived, the quote is on it; a removed rule fails, for a person to
approve), runs the regression suite including `test/tax-decisions.test.ts`, and scores the benchmark against
the accepted run's: the wrong count can't rise, and no case may be newly
wrong (`taxability score --gate` lists the wrong ids with a fingerprint of
the case set; the accepted run's line is `taxability-wrong:`). If the cases
themselves changed since the accepted run, it stops: a person reviews the
new scores and re-accepts. It ends with `taxability changes pass`, or stops
naming what failed.

- **It passes** (unattended, `MAINT_AUTO_PUBLISH=yes`; attended, with the
  human's approval): commit the rule and watch-list changes, with a message
  listing each change (place, code, old and new treatment, from when, the
  page), to go to `main` with the release log in step 4 of
  [cron.md](cron.md). The release this run publishes carries them.
- **It fails, or something can't be settled**: put the changes on a branch,
  `taxability-<run>`, push it and open a pull request (`gh pr create`) whose
  body lists each change and the page and sentence it rests on, then what
  failed or what you couldn't settle. Put `main`'s rule files back
  (`git checkout origin/main -- src/taxability/rules`) and load them
  (`DATABASE_URL=<run database> pnpm ingest --kind taxability`), so the
  release carries what `main` has.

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

A new code (clothing and alcohol; rental and service.goods, November 2026) is researched for every
place at once, outside the monthly run:

- Define it in `src/taxability/codes.ts` with what it includes and excludes,
  name it in `client/src/lib/codes.ts`, and point any broader definition
  that excluded it (goods.general, food.grocery) at it.
- Research drafts may come from parallel agents, a few places each; each
  draft names its pages, downloaded. Nothing in a draft is trusted: every
  page read (cited or not, but not a block page) is filed with `npx tsx
  src/cli.ts taxability file URL PATH`, every quote is checked against its
  copy (`taxability verify --since main`), and every treatment is read
  against its quote before the rule is appended.
- A price limit is a condition naming the amount. Where only the part of
  the price above it is taxed (Massachusetts's $175, Rhode Island's $250),
  the cases say so ("the first $175 ... exempt", "the part above $175 ...
  taxable"), for the caller to split the line.
- A tax beside the sales tax (a liquor gross receipts or excise tax) is
  named in the summary and not modelled. A tax charged instead of the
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
