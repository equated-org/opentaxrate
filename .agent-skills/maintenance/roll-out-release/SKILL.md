---
name: roll-out-release
description: Put a published, approved data release into production, with checks before and after. Use only after a person approves the rollout.
---

# Roll out a release

Only with a person's explicit approval.

Run Step 1 before touching production and again in Step 4 after restart. Compare before/after results in the run report.

## Step 1: Pre-flight checks
1. **Private tables:** In a read-only SQL transaction on production, record `count(*)` for every table in `EMPTY_TABLES` in `scripts/rates`. Save only table names and counts in the private run directory.
2. **API compatibility:** Run `pnpm --dir client showcase --check` and verify this existing product lookup still returns HTTP 200 with legacy fields:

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
Run `pnpm rates pull <TAG> --prod`. Never use `install` on an existing production database, and never clear request history to refresh a cache.

## Step 4: Post-flight checks and cleanup
1. Re-run both checks from Step 1. Investigate any missing table or unexplained drop in private-table counts before declaring success.
2. Once production serves the release, drop the local run database with `pnpm rates maintain drop`.
