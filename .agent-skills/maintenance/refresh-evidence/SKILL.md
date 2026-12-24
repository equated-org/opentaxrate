---
name: refresh-evidence
description: Check that every cited source has an archived copy with its quote, and publish copies the public evidence archive lacks. Use for an evidence audit or sync.
---

# Refresh evidence

Keep scope limited to the evidence archive (`docs/data.md#evidence`).

## Step 1: Check local integrity
1. Run `NODE_OPTIONS=--max-old-space-size=16000 pnpm exec tsx scripts/evidence/check-evidence.mts` in the background. It takes 10 to 20 minutes and prints only at the end.
2. Run `pnpm taxability:audit` against the target database. If a quote fails, inspect the captured edition and exact row before editing; preserve the original capture.

## Step 2: Sync archive (only if authorized)
Run `pnpm exec tsx src/cli.ts evidence` with configured R2 credentials. (Skip this step for a read-only audit.) It publishes the citations of the rules in `artifacts/taxability/rules`. If those are ahead of the release, set `OPENTAXRATE_POLICY_DIR` to a copy of the released rules, here and in step 3.

## Step 3: Verify live copies and highlights
Open <https://evidence.opentaxrate.com/> first. If it answers 503 with "error code: 1102", the Worker is out of memory: check the size of `catalog.json` (`docs/data.md#evidence`) before running the long check.

Run `pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations`. Report missing copies (check 13) separately from missing highlights (check 15).
