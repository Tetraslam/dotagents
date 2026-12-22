---
name: errata
description: Stress-test any quantitative claim, plan, benchmark, forecast, or disagreement by recomputing from primary sources in executable code, enforcing unit and system-boundary honesty, exposing unexplained residuals, and isolating the exact assumption(s) that flip the conclusion. Use when checking whether numbers hold up, reconciling conflicting estimates, auditing a model or paper, or finding the load-bearing unknown in a plan.
---

# Errata

Prose hides contradictions; executable math exposes them. Instead of arguing in words about whether a number, plan, or paper holds up, rebuild the calculation from primary sources, check whether it reproduces what was claimed, and find what actually flips the answer.

## 1. Ground every input in a primary source

- Pull the actual tables, equations, prices, specs, or benchmarks — never rely on memory for live figures or cited parameters.
- Tag each input with its source and epistemic grade: **measured**, **cited**, **computed**, **inferred**, or **guessed**. Keep ranges and intervals intact when sources give ranges instead of collapsing them to fake point estimates.
- When testing a single claim or plan with no rival source, either collide it against an independent reference (literature, physics, accounting, an earlier edition) or solve backwards against the user's target ("what would have to be true for this to work?").

## 2. Enforce units and system boundaries

- Never add, subtract, or compare quantities across different units, denominators, scopes, timeframes, or regimes (gross vs net, delivered vs realized, single-stream vs batched, before vs after financing, open-system vs closed-system).
- Crossing a boundary requires an explicit, named conversion whose source and assumptions are visible. If no valid conversion exists, refuse to merge the numbers and surface the mismatch.

## 3. Round-trip before comparing — zero fudge terms

- Before comparing two sides or tweaking parameters, reproduce each source's own stated subtotals and headline figures from its own stated inputs in executable code (Python or whatever tool fits the domain).
- Never fit a plug, fudge factor, or silent adjustment to make a number match. Leave any mismatch visible as **unexplained** — residuals are where dropped rows, hidden terms, unstated assumptions, and source typos surface.

## 4. Isolate what actually carries the answer

- Separate **parameter differences** (different values in a shared formula) from **structural differences** (a mechanism, constraint, or cost term one side includes and the other omits).
- Vary assumptions individually and across orderings whenever terms interact multiplicatively or non-linearly, so order-dependent blame isn't hidden.
- Solve backwards for the **flip point**: the exact change in each load-bearing assumption (or combination) required to reverse the verdict or meet the target.

## 5. Be honest about regime limits

- Distinguish "this plan fails under model X's regime" from "this plan is impossible." Name the regime boundary (what the source did and did not model) and any missing curves or unverified inputs.
- Name the single cheapest measurement, benchmark, or check that would narrow the biggest remaining unknown.

## 6. Report (and optionally make it interactive)

Lead with what changed understanding, not the plumbing:

1. **The crux:** the 1–2 assumptions or missing terms carrying the conclusion, with exact flip points.
2. **Round-trip check:** what reproduced, what remained `unexplained`, and any boundary mismatches or source errors caught.
3. **Limits and next check:** where the model stops and what real data would settle it.

Keep the runnable script so every number is reproducible. If the user wants to explore or share the disagreement, emit a self-contained offline HTML view exposing only the real load-bearing controls, visually separating grounded inputs from guesses and residuals, and never inventing granularity the sources do not support.
