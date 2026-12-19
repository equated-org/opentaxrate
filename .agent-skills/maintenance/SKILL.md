---
name: maintenance
description: Run OpenTaxRate fortnightly tax data maintenance or audit and synchronize the public evidence archive for taxability citations.
---

# OpenTaxRate maintenance

Work from the repository root. For fortnightly updates follow [the scheduled runbook](../../docs/maintenance/cron.md), including its publication gates and [taxability review](../../docs/maintenance/taxability.md).

When a state schedule changes local coverage, a new district appears, or a source leaves a product's treatment unresolved, use [jurisdiction-coverage](../jurisdiction-coverage/SKILL.md) for the affected places, products and dates. Reuse this run’s captures and reports to fix affected gaps locally, add independent cases and verify the repairs. Bring verified changes and new watch sources back through the normal maintenance checks. A full inventory is a separate task.

For private backups and restores, use the [directory map and commands](../../docs/data.md#artifact-directories). `pnpm rates backup` also publishes evidence.

For an evidence-only task, keep the scope to the archive. Run `pnpm exec tsx scripts/evidence/check-evidence.mts` for local integrity. When publication is authorized, use `pnpm exec tsx src/cli.ts evidence` with the configured archive credentials. This synchronizes the whole archive. Fortnightly publication already does this during backup.

Include dated separate rates in `taxes.json` alongside product rules. Verify the loaded archive links and hashes with `pnpm taxability:audit` against the run database. If a quote fails, check the captured edition, table layout and exact row before editing the citation. Preserve the original capture.

After every upload, follow [Verify public citations](../../docs/maintenance/cron.md#verify-public-citations). For a read-only audit run the same public check without uploading. Report missing copies separately from missing highlights.
