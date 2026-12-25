<h1 align="center">
  <a href="https://opentaxrate.com">OpenTaxRate</a>
</h1>

<p align="center">Sales tax rates by street address, from the tax agencies’ own data.</p>

<p align="center">
  <a href="https://opentaxrate.com"><strong>Website · Try a lookup</strong></a> ·
  <a href="#quick-start">Self-host</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License: MIT"></a>
  <a href="docs/state-coverage.html"><img src="https://img.shields.io/badge/coverage-US%20%2B%20Canada-2ea44f?style=flat-square" alt="Coverage: US + Canada"></a>
</p>

OpenTaxRate looks up sales tax by street address and date across the US and Canada.
It returns the combined rate, a breakdown by jurisdiction, and the sources behind it.

- **Address-level accuracy** — Street ranges and tax boundaries distinguish addresses in the same ZIP code.
- **Verifiable sources** — Rates come from tax agencies and are checked against official answers.
- **Explicit uncertainty** — If an address needs confirmation, the API returns `422` instead of guessing.
- **Open source** — Self-host with PostgreSQL and PostGIS under the [MIT license](LICENSE).

## Examples

Both examples use **90 W Broad St, Columbus, Ohio**. Responses are shortened.

### Look up the sales tax rate

```http
GET /v1/rate?address=90+W+Broad+St+Columbus+OH+43215&date=2026-12-04
```

```json
{ "rate": 0.08, "stateRate": 0.0575, "localRate": 0.0225 }
```

The combined **8%** includes 5.75% state tax and 2.25% local tax. Omit `date` for today's rate. A future date uses the rates published so far, and `ratesAsOf` says when we last loaded them.

### Taxability

Add one or more product codes to see how the rate changes with what you sell.

```http
GET /v1/rate?address=90+W+Broad+St+Columbus+OH+43215&date=2026-12-04&code=goods.general,food.grocery,food.prepared.dine_in
```

```json
{
  "rate": 0.08,
  "taxability": {
    "goods.general":         { "rate": 0.08 },
    "food.grocery":          { "rate": 0 },
    "food.prepared.dine_in": { "rate": 0.08 }
  }
}
```

Use each item's `rate` directly. Here, the tax on $100 is **$0 for groceries** and **$8 for a dine-in meal**.

If the rules need more details or the item hasn’t been researched, its `rate` is `null`.

Add `&detail=summary` for general rates and a compact breakdown by product and tax.
Use `&detail=rules` to keep rule summaries and conditions without citations.
Omit `detail` or use `detail=full` for the complete response with evidence.
In every mode, read the sale rate from `taxability[code].rate` and check `amounts` for separate fixed charges.

When an item's `rate` is `null` its `treatment` says why. `conditional`: send a narrower code from its `outcomes`, or the sale's facts as JSON, for example `&facts={"item":{"unitPrice":200}}`. `not_researched`: no rule has been researched there, so never charge the general rate in its place.
Taxes that apply where the seller is, such as a local meals tax, are settled only with `&site=seller`; without it such a tax is a question about where the sale is made.
Already using Stripe, TaxJar, Avalara or Streamlined codes? `GET /v1/products?from=stripe:txcd_10103001` returns the matching codes; `/v1/rate` accepts only OpenTaxRate codes.
The [API reference](https://opentaxrate.com/docs) has an example of each.

## Quick start

```bash
git clone https://github.com/equated-org/opentaxrate.git && cd opentaxrate
cp .env.example .env
docker compose up -d
docker compose run --rm refresh OH
```

Try the Ohio lookup locally.

```bash
curl 'http://localhost:8080/v1/rate?address=90+W+Broad+St+Columbus+OH+43215&date=2026-12-04'
```

The refresh above loads Ohio rates. For item rates, [install a data release](docs/data.md#snapshots-and-releases) or [load the taxability rules](evidence/taxability/README.md).

## Documentation

### Look up a rate

Use the [API or CLI](docs/context/api.html) to query an address. For a specific item, choose a code from `GET /v1/products` and [check which sale facts matter](docs/context/api.html#facts). See [taxability limits](docs/tax-rules.md).

### Check coverage and accuracy

See [which locations and dates are covered](docs/state-coverage.html), trace rates to their [government sources](docs/maintenance/sources.md), and review [benchmarks against official answers](docs/benchmarks.md).

### Run your own instance

[Configure the service](docs/configuration.md), [keep the data up to date](docs/data.md), and see what changed in each [data release](https://opentaxrate.com/docs/releases).

### Contribute to OpenTaxRate

[Set up a development environment](docs/development.md), learn [how the lookup engine works](docs/architecture.html), or [run the web client](client/README.md).
