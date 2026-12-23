---
name: diverge
description: Run divergent parallel explorations across isolated git worktrees and frontier model families, then compare outputs visually in `vdiff` (or side-by-side) so the user can pick or blend the strongest outlier instead of serially nudging one branch out of mode collapse. Use when designing a new UI/product/visual direction, choosing between competing architectures, or whenever the user asks to explore options or diverge.
---

# diverge

Single agents mode-collapse toward safe averages; serial nudging takes eight turns to drag one branch out of a local minimum. `diverge` fans out across genuinely distinct directions and model families in isolated worktrees, compares the real built artifacts together, and keeps only the winner (or a deliberate blend).

## Tiers

Pick the tier that fits the stakes. Do not silently downgrade `high` out of cost caution when the work is a flagship or foundational surface.

| Tier | Subagents per direction | Total branches (for `N` directions) | When to use |
| --- | --- | --- | --- |
| **low** | 1 × `superagent` | `1 × N` | Small components, quick copy/layout variations, low-stakes implementation options. |
| **medium** | 1 × `fable`, 1 × `astra`, 1 × `neon` | `3 × N` | Default for real design or architecture choices: new screens, redesigns, non-trivial tradeoffs where model families diverge meaningfully. |
| **high** | 2 × `fable`, 2 × `astra`, 2 × `neon`, 2 × `superagent` | `8 × N` | **Trigger this for flagship work**: first impression of a new app/product, launch pages, core interaction patterns, visual identity/hero surfaces, foundational architecture you'll live with for months, or whenever `medium` came back flat/safe. Even two runs of the same model on the same direction explore meaningfully different seeds — give the two copies distinct angles or constraints so they don't collapse together. |

If the user names a tier (`low`, `medium`, `high`), follow it. Otherwise choose honestly from the table above and state the tier and branch count briefly before spawning (e.g. `high tier: 2 directions × 8 = 16 branches`).

## Workflow

### 1. Define distinct directions (not cosmetic tweaks)

Pick `N` genuinely different bets (typically 2–3 for `medium`/`high`, 2–4 for `low`):
- For visual/UI work: pull distinct directions from `tetrastack/taste.md` (`directions/<slug>.md`) or distinct structural layouts/interaction models — never "same layout with three accent colors".
- For architecture/systems: distinct data models, ownership boundaries, or algorithms.
- On `high` tier (where two instances of each model run per direction), give copy A and copy B an explicit contrast axis (e.g. copy A: maximal restraint / density; copy B: expressive motion / tactile detail) so all 8 runs per direction actually diverge.

### 2. Write one crisp brief (do not fork full history)

Do not fork the parent session's full transcript: forks anchor on whatever the parent already tried. Instead write one tight brief shared across branches:
- The goal, user, and hard constraints (stack, data shape, files to touch, build/verify command).
- Key file paths to inspect.
- What *this specific branch* is betting on (its direction + angle).
- What evidence it must produce before finishing (e.g. screenshots via Rune `--snap` or `vdiff snap web`, or benchmark/test output).

### 3. Isolate in worktrees and fan out

- Create one isolated worktree per branch (`tools.opencode.worktree_create({ name })`, automatically backed by `rift` CoW snapshots when initialized) so parallel agents never clobber each other's files or dev servers (assign each branch a distinct port if it launches a dev server).
- Spawn the tier's subagents in parallel via the `subagent` tool, giving each its worktree path, port (if any), and brief.
- Never let explorers push branches or mutate shared external state.

### 4. Compare real artifacts, not summaries

- For anything visual (web, Rune native apps, shaders, renders): gather each branch's screenshots (same viewport/state) and publish a single comparison via `vdiff` (`vdiff d1-fable=... d1-astra=... ... --mode side --publish`, or one `vdiff` scene per state/viewport with all branches as variants).
- For non-visual/architecture work: summarize each branch's core bet, measured results (tests/bench/LOC), and sharpest tradeoff in a tight comparison table.
- Highlight the genuine outliers and note if two branches have complementary pieces worth blending.

### 5. Land the winner and clean up

- Once the user picks a branch (or a blend of pieces from several), merge or cherry-pick the winner into the main working tree.
- Remove every unused worktree (`tools.opencode.worktree_remove({ directory, force: true })` once the user confirms discarding losers, or keep a runner-up if asked).
