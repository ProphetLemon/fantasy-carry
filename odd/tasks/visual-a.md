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
- **S6 — Competition cards.** User (verbatim): "en competiciónes pondría tarjetas con el logo de la competición. ahora mismo es soso". Official league logos are forbidden (AGENTS.md, game-design §1, NFR-LEGAL-4: text names only); user's choice (question tool): "Emblema propio + info (Recommended)" — "Un emblema original con las siglas LEC/LES en nuestra tipografía y un color propio para cada liga, más el split actual con sus fechas, el número de equipos y de participantes, tu estado y el próximo cierre." The emblem must be original (no resemblance to the official logos or their brand colors).

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| V1 | S1–S5 | delegated `gentle-ai-worker` in the worktree | fable #high | done (535/535; 429 page pending) | 236fdb8 |
| V2 | S6 | same worker session (knows the design system) | fable #high | done (544/544) | see L4 |

## Log

- L1 (2026-12-04, user): "me mola el A" → ADR 0011 accepted.
- L2: V1 done (236fdb8): direction A on every alpha screen, radio-card pickers that work without JS, lineup 29.7 KB gzip, JS 18.6 KB gzip, 0 inline styles, 34 screenshots. Deviations accepted for now: inline expanding picker instead of a bottom sheet; no opponent/season average on cards (no query); generic role cards on the landing strip; 429 page not restyled (outside the surface). Behaviour changes: a chosen card that left the roster is shown checked and flagged; copied/flag banners hidden once locked.
- L3 (2026-12-04, user, on the screenshots): "en competiciónes pondría tarjetas con el logo de la competición. ahora mismo es soso" → parent explained that official logos are forbidden; user chose "Emblema propio + info (Recommended)" → S6, task V2.
- L4: V2 done: CSS-only emblem (acronym on a cut-corner plate, `aria-hidden`, no image), one query for all competitions (`loadCompetitionSummaries`), split = first dated tournament not ended on today's UTC date (regular split, then its playoffs), name without the repeated competition name ("2027 Winter"), teams from roster plus schedule (real LEC 2027 Winter: 5 in roster, 10 with matches), participants as a count only. Accents from the neutral palette only (ADR 0011 reserves hue for tiers): lec #8A90D0, les #F4F1E8, fallback #BFC2E2, all ≥ 5:1. RED (import, then 7/9) → GREEN 9/9; suite 544/544; /competitions 2,145 → 2,342 B gzip; CSS 6,897 → 7,426 B gzip.
