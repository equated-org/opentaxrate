-- psql -X -f scripts/migrate-0024.sql on a local clone at 0020 through 0023.
-- Keep the SQL files and Drizzle ledger in the same transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '60s';
LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE;
WITH versions (stamp, digest) AS (
  VALUES
    (1794700998274, '8240389979332eb3885ffeba424b5a38b95c8550b13c407ec388d0c8755fd2df'),
    (1797483479010, 'ba01320ca3bea42795d9d9569ca92ddc9899b6826613d10ee090ca45b6581756'),
    (1797485254173, '4519b197e487c31d9902a5f2ae6c0bbe985d21a7af3f7f31e44f73f661c09f2c'),
    (1797489888405, '3c207780a487381ae652ca766dad23c05754912afa707a405df403937911af01')
), current_version AS (
  SELECT created_at, hash FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1
)
SELECT stamp <= 1794700998274 AS apply21,
       stamp <= 1797483479010 AS apply22,
       stamp <= 1797485254173 AS apply23
FROM current_version JOIN versions ON created_at = stamp AND hash = digest
-- No row makes gset stop without applying DDL on an unexpected database version.
\gset

\if :apply21
\ir ../migrations/0021_taxability_area_links.sql
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
VALUES ('ba01320ca3bea42795d9d9569ca92ddc9899b6826613d10ee090ca45b6581756', 1797483479010);
\endif

\if :apply22
\ir ../migrations/0022_shared_geography.sql
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
VALUES ('4519b197e487c31d9902a5f2ae6c0bbe985d21a7af3f7f31e44f73f661c09f2c', 1797485254173);
\endif

\if :apply23
\ir ../migrations/0023_tax_area_exclusions.sql
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
VALUES ('3c207780a487381ae652ca766dad23c05754912afa707a405df403937911af01', 1797489888405);
\endif

\ir ../migrations/0024_unified_boundaries.sql
INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
VALUES ('16da9259dac8d493994d30dc1da13567180af611571dfcddc047673a47a2eee3', 1797491640593);

COMMIT;
