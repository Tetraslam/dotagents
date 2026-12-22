---
name: errata
description: Reconcile two conflicting quantitative claims, papers, cost estimates, or a user's plan against literature by executing both calculations from their own sources, enforcing strict unit and system-boundary checks, swapping assumptions in every order, and exposing the exact load-bearing crux (and any unexplained residual). Use when the user wants to sanity-check numbers, collide two estimates, find why two sources disagree, or stress-test a quantitative plan.
---

# errata

Make two conflicting numbers fight in real executable arithmetic instead of writing prose about them.

A tiny zero-dependency Python helper lives alongside this skill at `errata.py` (add its directory to `PYTHONPATH` or import it directly).

## When to use

- Two papers, blog posts, benchmarks, or reports give wildly different numbers for the same thing ("why does X say $50/ton and Y say $300/ton?").
- The user has a quantitative plan, spec, or back-of-the-envelope estimate (e.g. Keeling Corp, GPU/inference TCO, housing feasibility, hardware budget) and wants it stress-tested against published sources.
- The user sees a surprising published number and wants to collide it against their own locked prior or an earlier edition of the same report.

Never start from a blank canvas with made-up assumptions. Start from concrete claims with real sources.

## Core rules (enforced in `errata.py`)

1. **Every quantity carries a unit, system boundary, source, and evidence grade:**
   `Q(v, unit, boundary, src, grade)` where `grade` is one of `measured | cited | computed | inferred | guessed`.
2. **Boundary refusal:** `Q + Q`, `Q - Q`, and `Q.ratio(Q)` raise `BoundaryError` if `unit` OR `boundary` differs (e.g. `t rock delivered` vs `t olivine dissolved in mixed layer`, or `cost incl. land` vs `cost excl. land`). The *only* way across is an explicit, audited `convert(q, factor, unit, boundary, why)`.
3. **Round-trip both originals first — zero fudge terms:** Recompute every published headline/subtotal from each author's own stated inputs using `round_trip(label, recomputed, published, tol=0.01)`. Never invent a plug or scaling factor to make a number match. If a recomputed figure misses the published number, leave the gap visible as `unexplained` (it often catches dropped rows, hidden terms, or typos in the original report).
4. **Swap in every order (`swaps()`):** Swap each differing assumption from side A to side B individually AND across permutations. Report both the single-swap result and the `min..max` share of the gap across orderings — a wide range proves non-linear interaction between assumptions.
5. **State limits and missing curves plainly:** If a source only models one regime (e.g. open-ocean dispersal vs coastal seabed) or lacks a curve (e.g. grinding energy vs grain size), say so explicitly instead of extrapolating silently.

## Workflow

### 1. Gather the two sides (and lock the user's prior if only one source exists)

- Fetch the actual primary text/tables/APIs for both sides (never rely on memory for live prices, benchmark throughput, or paper tables).
- Record exact citations (URL, paper/section, date) next to every `Q(...)`.
- If colliding one claim against a single prediction from the user, ask or note what assumption-chain stands behind the prediction; treat a bare number as a *target to solve backwards for* ("what would have to be true for this number to hold?"), not an independent causal model.

### 2. Write a runnable collision script

Put the script in `/tmp/opencode/errata-<slug>.py` (or inside the relevant project repo if the user wants it kept).

```python
import sys
sys.path.insert(0, "/home/tetraslam/.config/opencode/skills/errata")
from errata import Q, convert, round_trip, swaps, summary

# 1. Declare sourced quantities with explicit units, boundaries, and grades
a_rock = Q(1.5, "t/t_CO2", "rock delivered", "Plan doc", "cited")
b_diss = Q(1.03, "t/t_CO2", "olivine dissolved in mixed layer", "Author B Table 1", "cited")

# 2. Cross boundaries explicitly (never silently)
b_rock = convert(b_diss, 1 / 0.8, "t/t_CO2", "rock delivered", "80% mixed-layer dissolution")

# 3. Round-trip every published headline/subtotal first
round_trip("Plan total rock", 15 * 1.5, 22.5)

# 4. Swap assumptions across all orders to isolate the load-bearing crux
swaps(model_fn, params_a, params_b)

summary()
```

Run it with Python and inspect every `RESIDUAL` and `BoundaryError`. Fix extraction bugs (like a dropped table row) only by re-reading the primary source — never by padding a constant.

### 3. Solve backwards for the flip point

Once `swaps()` names the top 1–2 load-bearing assumptions, compute the exact threshold where the conclusion flips ("at what grain size / concurrency / cap rate does A beat B?").

### 4. Report concisely (and optionally emit a standalone interactive page)

Lead with:
1. **The crux:** which 1–2 assumptions carry the gap (with exact single-swap numbers and all-order share ranges) and where the conclusion flips.
2. **Round-trip scorecard:** how many published numbers reproduced within tolerance, every `unexplained` residual, and any boundary refusals or source errors caught.
3. **What is still unknown / unmodeled:** regime boundaries, missing curves, and the single cheapest empirical measurement or test that would settle it.

If the user asks to share or explore the collision visually (or when a physical/temporal quantity makes the contradiction obvious by eye), emit one self-contained offline `.html` file with:
- direct sliders only for the real differing assumptions,
- visually distinct rendering for `cited`/`measured` vs `guessed` inputs and any `unexplained` residual,
- zero invented sub-data (if sources only give annual averages, never fabricate a daily schedule).
