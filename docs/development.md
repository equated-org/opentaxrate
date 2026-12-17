# Development

Requires Node 22+ and pnpm. For file-based taxability tests, [restore the policy package](../evidence/taxability/README.md) first. Running the API from a database release needs only the loaded tables.

```bash
pnpm install
cp .env.example .env # first setup only
export DATABASE_URL=postgres://opentaxrate:opentaxrate@localhost:5433/opentaxrate
docker compose up -d db
pnpm migrate
pnpm refresh OH
pnpm test
pnpm dev
```

## Tests

A test that needs no database sits beside its module, one file per module and named for it: `src/taxability/index.test.ts`, `src/geocoding/providers/providers.test.ts`. A test that loads fixture rows lives in `test/`, grouped by engine (`map-engine`, `range-engine`, `address-rates`) or feature, and refuses to run unless the database name ends in `_test`:

```bash
docker compose exec db createdb -U opentaxrate opentaxrate_test
DATABASE_URL=postgres://opentaxrate:opentaxrate@localhost:5433/opentaxrate_test pnpm migrate
DATABASE_URL=postgres://opentaxrate:opentaxrate@localhost:5433/opentaxrate_test pnpm test
```
