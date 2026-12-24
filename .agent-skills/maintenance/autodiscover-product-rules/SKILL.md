---
name: autodiscover-product-rules
description: Find taxes, products and conditions we don't cover by reading the law itself, then turn them into independent test cases. Use for a new state, city, product code or tax, to check whether a place is complete, or to add test cases our rules have never influenced.
---

# Autodiscover product rules

Answer two questions: **what does the law tax that we don't know about**, and **do we get it right?** Start from the law and work towards products. The product list never decides where to look.

Plan the work yourself. Write throwaway scripts in the run folder when they help, and don't add them to the repo. Use `freeze.mts` to validate cases and `python3 scripts/taxability/inventory.py` to rebuild the research directory.

## Rules

1. **Official sources only.** Statutes, regulations, rulings, returns, ordinances and agency pages. Vendors and search results can point to a page but never support a finding. Stop at a CAPTCHA or block and record it. Pace requests to shared code hosts.
2. **File every page you rely on:** `pnpm exec tsx src/cli.ts taxability file "<url>" <path>` (`--via browser` for pages read in a browser). Quote it word for word.
3. **"No tax here" needs proof.** Only a source that is complete, by its own words or by law, shows an absence. Otherwise record it as unresolved.
4. **Finding, labelling and repairing are separate contexts.**
   - Finding and labelling never open rules, scores, gap reports, earlier labels or `artifacts/maintenance/`, and never call our API or benchmarks.
   - A labeller also never sees the finder's conclusions, only neutral sales and the publications.
   - Repair may read everything except held-out cases. Nothing goes back from it.
5. **Nobody opens held-out cases:** any folder named `evals*`, `test` or `heldout`.
6. **Finding isn't publishing.** New codes, new sale facts and releases are the owner's decision.

## Every run

A maintenance run reads one more unit of law even when nothing changed:

1. Pick a state with no dated record (`date` is null in `artifacts/taxability/research/inventory/US/XX/manifest.json`); when every state has one, the oldest.
2. For a state with no record, run `rec.py seed XX` first. Give a fresh finder that state's `next_unit`, or its list of governments and documents when there is no record. Do "Find" for it and set the new `next_unit`.
3. Label and freeze cases for what it found (a small unit may freeze with no dev cases: say so), score them, and hand every miss to `.agent-skills/maintenance/update-product-rules/SKILL.md`.
4. Report the state, what was new and what is still open. Reading nothing new is a result; skipping the step is not.

## 1. Find

Let `R=artifacts/taxability/research`. The coordinator looks up `$R/inventory/US/XX/manifest.json` for a state and assigns a neutral jurisdiction, scope and date. Give a fresh finder only the roster, official publications and neutral source pointers. Keep the generated provision, review, tuning and mapping views away from independent authors.

Append US findings under `$R/discovery/us-xx/YYYY-MM-DD/` using a lowercase postal code. Record counties, cities and districts by stable ID within the state. To continue a state, the new day's folder starts as a copy of its latest one and works from `next_unit`; the tool below does this. Put experimental scripts and cases in `$R/runs/<name>-<date>/`. Files are append-only JSON lines; the newest row for an `id` wins.

Write rows only through `$R/discovery/_tools/rec.py` (`export DISCOVERY_DAY=<today>`). It downloads and files pages, checks quotes and required fields, paces shared code hosts, and builds `record.json`. The fields and the finder's full brief are in `$R/discovery/_tools/BRIEF.md`; give that file to the finder.

| File | One row is |
| --- | --- |
| `authorities.jsonl` | a government that may tax and, for each kind of tax, whether it does: `confirmed`, `none`, `unresolved` or `unchecked` |
| `sources.jsonl` | a document: URL, hash, edition, and `listed`, `reading`, `read`, `blocked` or `superseded` |
| `provisions.jsonl` | one clause with one outcome: citation, quote, subject in the law's words, treatment, rate, conditions, dates, what it leaves open |
| `searches.jsonl` | an index or search walked, including those that found nothing |
| `mappings.jsonl` | what a provision means for us: existing code or fact, missing code, fact, tax or area, or out of scope (`docs/tax-rules.md`) |
| `record.json` | scope, counts, open questions, `next_unit` |

- **List before reading.** List the governments (start from the Census roster in `artifacts/taxability/research/discovery/autodiscover/roster/roster.csv`, then the state's own registers) and the documents. Those lists are what "complete" is measured against.
- **Look past the sales tax chapter:** definitions, exemptions, lodging, meals, rental, alcohol, admissions, parking, fees, district acts, recent session laws, rulings, and return instructions.
- **Record first, map later.** Write down every distinction, including those that fit no code. After the source review, a separate mapper records each provision ID and its dispositions. Never force the nearest code.
- Rebuild the directory with `python3 scripts/taxability/inventory.py` after each completed batch. Follow `docs/maintenance/taxability.md#research-inventory` for the handoff. Never generate policy automatically from mappings.
- **Check for misses.** A fresh context that hasn't seen the record searches from different starting points. A new kind of tax means the list was incomplete, so go back.

Call a place complete only for a named date and scope, when nothing is `unchecked`, `unresolved`, `reading` or `blocked`, and the fresh search found no new kind of tax. Otherwise report the open counts.

## 2. Label

Turn provisions into neutral sales with no expected answer. Then give a fresh context those sales, the publications and [writer.md](writer.md). It doesn't need this file.

One case in five or more is held out by place or product, so a single small town can be held out whole. Cover several places.

Cover every kind of case listed in step 2 of `.agent-skills/maintenance/update-product-rules/SKILL.md`: inside and outside each area, products it does and doesn't reach, both sides of each condition, thresholds, missing facts and dates.

## 3. Freeze and score

```sh
pnpm exec tsx .agent-skills/maintenance/autodiscover-product-rules/freeze.mts "$run"      # checks every case, then writes $run/frozen/{dev,heldout}
DATABASE_URL=<the run's or a full local database> pnpm bench cities "$run/frozen/dev" "$run/score"
```

`freeze.mts` refuses the whole set if any case fails. Fix the case or go back to the source; never weaken the check. It also lists local taxes with no case outside their boundary or for a product they don't reach. Check by eye any rate it says isn't visible in the quotes.

Add `--final-rate` to the `bench` command when every case has a full expected rate.

Follow `.agent-skills/benchmark/SKILL.md` for comparisons. Check a sample of right answers against the source as well as every wrong one. Repairs go through `.agent-skills/maintenance/update-product-rules/SKILL.md`.

## Report

Say what was found that we didn't know, what is still open and why, and the score by outcome. Count distinct sales and places beside the number of cases: the same sale at 100 addresses is one piece of evidence.
