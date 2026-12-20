# Tax-rule scope

[← README](../README.md) · [Data maintenance](data.md) · [API reference](context/api.html) · [State coverage](state-coverage.html)

## What OpenTaxRate answers today

- **General address rates** on a given date across the US and Canada, broken down by state, county, city, and district (`GET /v1/rate`).
- **Product taxability (beta)** via `code=` and optional `facts=`, using dated, cited rules from official statutes, regulations, matrices, and agency bulletins (`tax_rules`).
- **Product class rates** loaded from state rate tables (e.g., restaurant, grocery, lodging, vehicle rental, medicine classes in `tax_rates`).
- **Separate local and state taxes** (lodging, meals, parking, beverage, resort taxes) via `taxes.json` and `areas.json`, including fixed per-unit fees (`amounts`), price bands (`bands`), and seller-location checks (`site=seller`).
- **Explicit uncertainty:** when an address is too close to a boundary, a rule needs more sale facts (`conditional`), or no official rule is verified (`not_researched`), the API refuses or returns `rate: null` instead of guessing or falling back to the general rate.

## What remains outside lookup scope

Matching a per-item tax rate is not full transaction tax calculation or compliance. OpenTaxRate does **not** currently implement:

- **Sales-tax holidays** — annual time-window exemptions with per-item price limits and local opt-ins/outs (e.g., TX, MA, OH back-to-school holidays).
- **Order-level caps, bundles, and rounding** — single-article caps across line items (e.g., FL $5,000 county surtax cap, TN single-article cap), multi-line shipping/discount allocation, and invoice vs. line-item rounding.
- **Customer and certificate exemptions** — resale, nonprofit, government, agricultural, and direct-pay exemption certificate validation.
- **Seller nexus, marketplace rules, and interstate sourcing** — whether a specific seller must collect, economic nexus thresholds, or origin vs. destination sourcing across arbitrary ship-from/ship-to pairs (beyond `site=seller` for local seller-sited taxes).
- **Compliance operations** — registration, tax returns, remittance, and international VAT.

## Evidence and coverage limits

- **SST matrices cover 24 member states** and are research inputs, not a nationwide rules engine. Blank cells or absent entries are never treated as exempt.
- **Supplemental polygons** (`src/supplemental-sources.ts`) are validated against dated rate tables before indexing into `geo_areas`. Missing official exports are tracked explicitly in `SOURCE_ACQUISITION_GAPS`.
- **Observation dates are not legal effective dates.** All taxability rules and separate-tax rates carry explicit source URLs, verbatim quotes, and effective date intervals verified against the public archive (<https://evidence.opentaxrate.com>).
