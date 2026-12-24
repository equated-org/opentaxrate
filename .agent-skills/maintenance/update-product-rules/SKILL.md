---
name: update-product-rules
description: Run one cycle of improving product tax rules. Score the test cases, fill gaps in the tests, sale facts and law, repair the rules, and check nothing got worse. Use to tune accuracy, reduce wrong or refused answers, or close gaps for a state, place or product.
---

# Update product rules

One cycle: **score → test → facts → law → repair → check.** Repeat until a stop condition below. Scope it to the whole country, one state or one product. Work locally; releases belong to `.agent-skills/maintenance/refresh-rates/SKILL.md`.

Look up the state in `artifacts/taxability/research/inventory/US/XX/README.md`. Follow the provision ID to the source and the mapping, and check local authority records and place reviews. Keep provisional findings separate from accepted rules.

Work in a new folder, `run=artifacts/taxability/research/runs/tune-<YYYYMMDD>` (add a suffix for repeated runs). Copy `artifacts/taxability/rules` to `$run/policy-before` and to `$run/rules`, and edit only the second copy (`OPENTAXRATE_POLICY_DIR`) until step 6.

## 1. Score

Score every dev case (`CASES` is each folder in `artifacts/taxability/research/runs/tune-20261224/cases/`, or a newer run's) on a complete, current database named in `DATABASE_URL`, never the partial main one: `pnpm bench cities CASES "$run/base" --files --rates "$run/rates.json"`. If a large share of one state is refused for the same reason, check the database before the rules.

Sort every miss by cause. The cause decides the step:

| Cause | Step |
| --- | --- |
| Test is wrong, or there is none | 2 |
| Deciding fact or product has no input | 3 |
| Rate, place or scope unknown | 4 |
| Our rule contradicts the law, or ignores a fact it was sent | 5 |
| Test leaves out a fact the law needs | None: asking is the right answer. If that was an oversight, fix the test |

## 2. Tests complete?

Count distinct sales and places, not rows. Every one of these needs a case:

- **State × product:** each public code in each state.
- **Each local tax or special area**, four ways (example: Chicago's MPEA food tax):

  | | Product it taxes | Another product |
  | --- | --- | --- |
  | **Inside** | dine-in meal: tax due | T-shirt: not due |
  | **Outside, nearby** | dine-in meal: not due | T-shirt: not due |

- **Each condition:** both sides, just below, at and above a threshold, and the deciding fact left out.
- **Each dated change:** the day before and the day of.

`pnpm exec tsx scripts/taxability/check-code-coverage.mts --report --out "$run/coverage" --cases CASES` lists pairs with no case (`evaluation.json`), products with no rule (`gaps.json`) and separate taxes missing an area, rate or rule (`separate.json`).

New cases come from "Label" and "Freeze" in `.agent-skills/maintenance/autodiscover-product-rules/SKILL.md`, written by a context that has seen no rules or scores.

## 3. Facts and codes complete?

Can a caller say everything the law turns on? Keep the inputs few and general:

1. Use an existing narrower code, then an existing fact (`src/taxability/facts.ts`).
2. Otherwise propose one that describes the product or sale (`heated`, `servings`), never a law or a place ("is MPEA food"). The address decides the place.
3. Rank proposals by states and cases settled. Leave the rare ones as a question to the caller.

New public codes and facts are the owner's decision, because released ones can't be removed. To add one, follow "Adding a code" in `docs/maintenance/taxability.md`.

## 4. Law complete?

Follow "Find" in `.agent-skills/maintenance/autodiscover-product-rules/SKILL.md` for the unknowns from step 1 and for places not yet read. Start with sources that cover many places at once. Every new tax or condition goes back through steps 2 and 3.

## 5. Repair

Record the dated provision ID, source, disposition and affected rule keys in the repair report. Use `$run/states/XX/report.json` for state findings and `$run/states/XX/separate.json` for proposed local taxes. Rebuild the research directory after writing reports with `python3 scripts/taxability/inventory.py`. A mapping alone never authorizes a rule.

Wrong answers first, then the largest groups of refusals. Give each state file one owner, and `taxes.json` and `areas.json` one owner. Rule format: `docs/maintenance/taxability.md`.

- The law decides, never the test's label. Fix the general rule, not the case.
- Cite an archived page with an exact quote for every change.
- Never fill a gap with 0%, the general rate or an assumed fact. Refuse and record what is missing.
- Before adding a separate tax, check that no local rule for that place already charges it. Never list a place as both inside and outside an area.
- A narrower code that asks a question can make its broader code ask too. Check the broad code's answer with no facts before and after.
- An absence from a list isn't an exemption unless the list is complete by its own words or by law.

## 6. Check

1. `pnpm exec tsx scripts/taxability/check-tax-decisions.mts`, then `pnpm exec tsx src/cli.ts taxability verify --since "$run/policy-before"`.
2. Move the rules into `artifacts/taxability/rules`, load them into that database (separate taxes only score after a load), and run `pnpm rates maintain taxability-check` in a maintenance run, or `pnpm bench taxability --list` compared with the baseline otherwise (`--gate` only prints the wrong IDs), `pnpm typecheck` and the tests in `src/taxability`.
3. Score the same dev cases and compare **case by case**. Undo any change that makes wrong answers rise or turns a right answer wrong.
4. List the products that used to answer with no facts and now ask, for the release notes.
5. At the end, run the held-out sets once with `pnpm bench eval` and `pnpm bench cities`, and report only totals. Never open their cases or per-case results.

**Stop** when everything left is a fair question, waits on the owner, or needs many small places read for a few cases each.

## Report

Right, wrong, refused and not researched, before and after; coverage from step 2; what was found that we didn't know; proposed inputs with the cases each settles; and what is still open and why.
