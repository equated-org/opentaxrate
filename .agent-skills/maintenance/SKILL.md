---
name: maintenance
description: Run OpenTaxRate monthly tax data maintenance or audit and synchronize the public evidence archive for taxability citations.
---

# OpenTaxRate maintenance

Work from the repository root. For monthly updates follow [the scheduled runbook](../../docs/maintenance/cron.md), including its publication gates and [taxability review](../../docs/maintenance/taxability.md).

For an evidence-only task, keep the scope to the archive. Run `pnpm exec tsx scripts/check-evidence.mts` for local integrity. When publication is authorized, use `pnpm exec tsx src/cli.ts evidence` with the configured archive credentials. This synchronizes the whole archive. Monthly publication already does this during backup.

After every upload, follow [Verify public citations](../../docs/maintenance/cron.md#verify-public-citations). For a read-only audit run the same public check without uploading. Report missing copies separately from missing highlights.
