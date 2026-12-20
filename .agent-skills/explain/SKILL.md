---
name: explain
description: Write a three-part HTML explainer (why, what, how) tracing real code and one end-to-end example using the shared HTML design.
---

# Explain

Write a clear technical explainer answering three questions in order: **why** it exists, **what** it is (and isn't), and **how** it works down to real function calls.

Read `.agent-skills/shared/html-design/STYLE.md` and start from `.agent-skills/shared/html-design/template.html` (paths relative to the repository root).

## Step 1: Research the real system

1. Pin the subject, audience, core question, and commit/version.
2. Trace the real code from entry points (routes, CLI, hooks, tools) down to storage. Read functions directly; note module ownership and process/network/file boundaries.
3. Pick one real running example and follow it end to end with real IDs, paths, and timings (query live data read-only where safe).
4. If the term is overloaded (memory, cache, sync, account), map the distinct meanings and axes first.
5. For comparisons with alternatives, read their current docs/source directly and note versions/dates.

## Step 2: Write the three-part structure

1. **Header:** eyebrow (explainer, subject, version, date), title, and a 2–3 sentence lede.
2. **Why it exists:** the problem in prose + takeaway bullets with real numbers.
3. **What it is:** define the parts, add an axis map if overloaded (matrix in a drawer), and trace a few real questions.
4. **How it works:**
   - If the user described a mental model, open with a two-column table confirming what's right and correcting what isn't.
   - Architecture figure (processes as dashed boundaries, components as rectangles, states as circles, numbered arrows) with a numbered process list above and signatures/triggers in drawers below.
   - Write path and read path as numbered steps + a real-data trace figure (call tree and trace table in drawers).
5. **Follow-up questions:** direct answer first, then evidence.
6. **Comparison (if relevant):** side-by-side figure highlighting differences; full table in a drawer.
7. **Using it well**, **Sources** (drawer), and **Appendix** (assumed terms with short snippets).

## Step 3: Build and verify

Follow the build steps in `.agent-skills/shared/html-design/STYLE.md`. Write output to `artifacts/<kebab-name>.html` unless another path is requested, render in light and dark themes, and report the path.
