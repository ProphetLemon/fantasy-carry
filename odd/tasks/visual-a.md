# Visual direction A ("Noche de draft") for the alpha

Objective: apply the accepted visual direction A to every existing alpha screen and replace the native selects of the lineup builder with accessible card-list pickers, before the LEC 2027 Winter alpha (2027-01-15).
Branch: `feat/visual-a` in worktree `~/lol-fantasy-worktrees/visual-a` (from `main` 8648aa0; M3 runs in parallel on `feat/m3-cards-packs`) · Runner: `node --test`.

## Specs

User (verbatim): "ahora se ve bastante simple"; "hazme un artifact con todas las ventanas y eventos y propuestas visuales para cada una de ellas"; "en el artifact diferencíame las 2 claramente"; "me mola el A" → ADR 0011.

- **S1 — Tokens and base.** Direction A tokens (palette, type scale, spacing, radius, elevation) from the design document (`/tmp/opencode/fantasy-carry-design/index.html`; generator `docs/design/proposal-tokens.mjs`) as CSS custom properties in `public/css/`; system font stack (NFR-PERF-3: no web fonts beyond one system/variable font); AA contrast; `prefers-reduced-motion` respected.
- **S2 — Card component.** Player card with the five tiers distinguishable without color (label + frame pattern + icon), role badge, team as neutral text, champion art (ADR 0010) or role glyph, states (selectable, selected, flagged, locked, empty), unclipped focus wrapper for cut corners; coach card with team title and head coach / staff subtitle (coach-card feature). M2 shows gray tier only, but the component supports all tiers for M3.
- **S3 — Lineup board with card-list pickers.** Replace native `<select>`s with accessible card lists (radio group semantics or listbox pattern, full keyboard support, visible focus) showing champion art and coach subtitles before saving; works without JS (form submit) and enhances with htmx; flags (NOT_IN_ROSTER, TEAM_NOT_PLAYING) as text + icon (not the ▲ that collides with the Green tier icon); countdown and lock states as drawn.
- **S4 — Other screens.** Landing (with invite form), competitions, results (provisional/final), ranking, account, about, 404/500/429, auth error and invite-required pages restyled per the document; footer legal notice and attribution intact.
- **S5 — Constraints.** CSP unchanged (external CSS/JS only, no inline styles or scripts); NFR-PERF-3 budget (excluding card art); en/es catalogs for every new string; existing tests stay green, with new tests for the picker behavior and accessibility semantics.

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| V1 | S1–S5 | delegated `gentle-ai-worker` in the worktree | fable #high | in progress | |

## Log

- L1 (2026-12-04, user): "me mola el A" → ADR 0011 accepted.
