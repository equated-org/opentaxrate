---
name: maintenance
description: Keep OpenTaxRate's data current. Use for the fortnightly run, or when unsure which maintenance skill a request needs.
---

# Maintenance

Pick the skill that matches the request. Paths in every skill start at the repository root.

| Skill | Use it to |
| --- | --- |
| [refresh-rates](refresh-rates/SKILL.md) | Do the fortnightly run: check publications, update rates and boundaries, release |
| [update-product-rules](update-product-rules/SKILL.md) | Improve what is taxed: score, fill gaps in tests, facts and law, repair, check |
| [autodiscover-product-rules](autodiscover-product-rules/SKILL.md) | Read the law for taxes we don't know about, and write independent test cases |
| [refresh-evidence](refresh-evidence/SKILL.md) | Check the source archive, or publish copies it lacks |
| [roll-out-release](roll-out-release/SKILL.md) | Put an approved release into production |

**Asked simply to "run maintenance", do the whole of `refresh-rates`.** That covers every recurring check and one unit of discovery in one state. To discover more, say how many states or name them, and repeat the discovery step for each.

Start every run in one shell with these set, and repeat them in any new shell:

```sh
export MAINT_RUN=<YYYYMMDD> KEYS_ENV=~/.config/opentaxrate/keys.env
export DATABASE_URL=postgres://opentaxrate:opentaxrate@localhost:5433/opentaxrate_maint_$MAINT_RUN   # the run's own database, once prepared
```

The database name turns dashes in `MAINT_RUN` into underscores. Run the test suites with `DATABASE_URL=postgres://opentaxrate:opentaxrate@localhost:5433/opentaxrate_test`, never the run's database.

One run at a time: they share `artifacts/taxability/rules`. Every `*.mts` script runs with `pnpm exec tsx`. Run anything that takes over ten minutes in the background and read its log.

The fortnightly run is `refresh-rates`. It calls `update-product-rules` for what changed, which calls `autodiscover-product-rules` for law nobody has read.

For US product research use `artifacts/taxability/research/inventory/README.md` as the directory. Follow `docs/maintenance/taxability.md#research-inventory` to refresh the links. Use `research/benchmarks/dev/` for development inputs and `research/runs/` for new work. Mixed suites and discovery folders can contain sealed subfolders. Independent labellers work from neutral assignments and publications only.

## Rules for all of them

- **Production needs a person's explicit approval,** every time.
- **Official sources only,** and file every page you rely on.
- **When the evidence can't settle an answer, refuse it.** Never guess.
- **Nobody opens held-out cases:** folders named `evals*`, `test` or `heldout` under `artifacts/`.
