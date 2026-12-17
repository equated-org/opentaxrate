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
