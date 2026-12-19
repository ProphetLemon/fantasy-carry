# AAA visual correction round after R2 (2026-12-19)

Goal (user, resumed 2026-12-19, verbatim in the session): the game must look AAA, reviewed blind against LVP
fantasy's craft until every element's reviewer is impressed. Round R2: ours won 9/9, E3 impressed, 8 elements not
impressed; verdicts and concrete defects are in `docs/design/aaa-reviews/round-10-R2-2026-12-19.md`.

## Specs

- S1 Fix the concrete defects of R2 for E0, E1, E2, E4, E5, E6, E7 and E8, most important first, in CSS/templates;
  no redesign, no new dependencies, no change to game logic or data.
- S2 Do not touch E3 (items): it is the only element marked impressed.
- S3 Keep every existing test green and `npm run typecheck` clean; UI copy stays English in code and en/es in the
  language catalogs; no text regressions.
- S4 Three writers with disjoint stylesheets: W1 cards/collection/lineup (`card.css`, `collection.css`, `board.css`
  and their templates/view helpers); W2 shell/landing/results/leagues (`base.css`, `pages.css`, `ranking.css` and
  their templates); W3 packs (`packs.css` and packs templates). Report any defect that needs data/server changes
  instead of widening the surface.
- S5 After the three writers, a fresh capture (`shots/AAA-r2`), new blind pairs (R3) and fresh DeepSeek reviewers on
  the same rubric; record in `round-11-R3-2026-12-19.md`.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S1-S4 | three delegated writers (parallel, disjoint surfaces) | pending | |
| T2 | S5 | parent capture + blind R3 | pending | |

## Log

- L1 (2026-12-19): R2 report `docs/design/aaa-reviews/round-10-R2-2026-12-19.md`; user asked to use DeepSeek for the
  agents (no Claude weekly budget left), free `opencode/deepseek-v4.1-flash-free`.
- L2 (2026-12-19): Engram mirror pending: `mem_current_project` is ambiguous (`fantasy-carry` / `lol-fantasy`).

- L3 (2026-12-19): R3 report `docs/design/aaa-reviews/round-11-R3-2026-12-19.md`: 8/9 impressed (all but E6).
- L4 (2026-12-19): E6-focused fix launched (round R4) on ranking/league surfaces only; E8 (results, same ranking.css)
  must stay untouched because it is already impressed.

- L5 (2026-12-19): E6 R4 7–2 not impressed (rank-metal contradictions found); E6 R5 after the worker's second round:
  ours 8–3 overwhelming, impressed true. All nine elements impressed (`round-12-R4-2026-12-19.md`).
