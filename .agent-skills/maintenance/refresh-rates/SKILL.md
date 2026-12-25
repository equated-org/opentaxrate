---
name: refresh-rates
description: Run the fortnightly data maintenance. Check every recurring tax publication for a new edition, update rates, boundaries and product rules in a run database, check them, and publish a release.
---

# Refresh rates

Follow `docs/maintenance/cron.md` step by step. It holds the commands, limits and gates.

| Step | What it does |
| --- | --- |
| 0 | Refresh the address benchmark (`docs/maintenance/bench-refresh.md`) |
| 1 | Check every due entry in `docs/maintenance/feeds.json` for a new edition (`docs/maintenance/sources.md`) |
| 2 | Prepare the run database, update it and check every rate change |
| 3 | Refetch cited pages, advance discovery by one unit (`.agent-skills/maintenance/autodiscover-product-rules/SKILL.md`, "Every run"), then run one `.agent-skills/maintenance/update-product-rules/SKILL.md` cycle on what changed and what discovery found |
| 4 | Run the gates, write `report.md` and `notes.md`, then stop for approval |
| 5 | Publish, verify public citations, accept, record the release, and deploy the site with its new accuracy figures |

**Before each quarter starts** (January, April, July, October 1), the next quarter must already be in production. Load it as soon as agencies post it, California included, and settle every rate that `maintain check` says ends with nothing after it.

If a gate fails, keep the draft in `artifacts/`, restore `policy-before` and report it.
