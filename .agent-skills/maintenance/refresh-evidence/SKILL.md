---
name: refresh-evidence
description: Check that every cited source has an archived copy with its quote, and publish copies the public evidence archive lacks. Use for an evidence audit or sync.
---

# Refresh evidence

Keep scope limited to the evidence archive (`docs/data.md#evidence`).

## Step 1: Check local integrity
1. Run `pnpm exec tsx scripts/evidence/check-evidence.mts`.
2. Run `pnpm taxability:audit` against the target database. If a quote fails, inspect the captured edition and exact row before editing; preserve the original capture.

## Step 2: Sync archive (only if authorized)
Run `pnpm exec tsx src/cli.ts evidence` with configured R2 credentials. (Skip this step for a read-only audit.)

## Step 3: Verify live copies and highlights
Run `pnpm exec tsx scripts/evidence/check-evidence.mts --public-citations`. Report missing copies (check 13) separately from missing highlights (check 15).
