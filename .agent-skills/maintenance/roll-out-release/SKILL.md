---
name: roll-out-release
description: Put a published, approved data release into production, with checks before and after. Use only after a person approves the rollout.
---

# Roll out a release

Only with a person's explicit approval.

**A rollout changes tax data and code, never customer data.** `pull --prod` replaces only `TAX_TABLES` in `scripts/rates`. API keys, users, sessions, credits and request history (`EMPTY_TABLES`) and the server's `deploy/.env` stay exactly as they are. Never edit, truncate, restore or reissue them, and never add one of those tables to `TAX_TABLES`. If a check below shows otherwise, stop and tell the owner.

Run Step 1 before touching production and again in Step 4 after restart. Compare before/after results in the run report.

## Step 1: Pre-flight checks
1. **Private tables:** In a read-only SQL transaction on production, record `count(*)` for every table in `EMPTY_TABLES` in `scripts/rates`. Save only table names and counts in the private run directory.
2. **Keys and settings:** Save this fingerprint too. It prints hashes only, never a key. It must be identical afterwards, except for keys, accounts or credits customers added meanwhile (compare `created_at`).

```bash
ssh opentaxrate 'cd /opt/opentaxrate && sha256sum deploy/.env && docker compose --env-file deploy/.env -f docker-compose.yml -f deploy/compose.public.yml exec -T db psql -X -qAt -v ON_ERROR_STOP=1 -U opentaxrate -d opentaxrate' <<'SQL'
begin read only;
select 'apikey', count(*), md5(string_agg(concat_ws('|', id, key, reference_id, enabled, expires_at, permissions), ',' order by id)) from apikey;
select 'user', count(*), md5(string_agg(concat_ws('|', id, email), ',' order by id)) from "user";
select 'credit_grants', count(*), md5(string_agg(g::text, ',' order by g::text)) from credit_grants g;
rollback;
SQL
```
3. **API compatibility:** Run `pnpm --dir client showcase --check` and verify this existing product lookup still returns HTTP 200 with legacy fields:

```bash
set -o pipefail
curl -fsS --max-time 30 -w '\n%{http_code}' 'https://api.opentaxrate.com/v1/rate?state=OH&street=90+W+Broad+St&city=Columbus&zip=43215&code=food.water' |
  jq -se 'length == 2 and .[1] == 200 and (.[0] |
    (.rate | type == "number") and (.parts | type == "array") and
    (.taxability["food.water"] | has("rate") and (.treatment | type == "string") and (.taxes | type == "array")))'
```

## Step 2: Deploy code (if migrations changed)
Check `pnpm rates status`. If the release has newer migrations than production, run `scripts/deploy.sh` first.

## Step 3: Pull release
Run `pnpm rates pull <TAG> --prod`. It stops if the server has under 8 GB free, because the old and new tables both exist until the load commits. Lookups wait for the few minutes the load takes. Afterwards it removes older dumps whose exact bytes GitHub holds; delete nothing else on the server without the owner's yes. Never use `install` on an existing production database, and never clear request history to refresh a cache.

## Step 4: Post-flight checks and cleanup
1. Re-run all three checks from Step 1. Investigate any missing table, changed fingerprint or unexplained drop in private-table counts before declaring success.
2. Check a few live answers against the release notes: one changed rate today, one on the next quarter's first day, and one California address in the next quarter.
3. Confirm opentaxrate.com shows the release and its accuracy figures. If not, run `scripts/deploy-site.sh`.
4. Once production serves the release, drop the local run database with `pnpm rates maintain drop`.
