# Head coach portrait on the coach card

Objective: the team/coach slot's card shows the head coach's photo when Leaguepedia has one; otherwise it keeps the
team logo or emblem as today. Branch `feat/coach-portrait` (from `main` 0fe3b78). Delivery: ask-on-risk.
Test runner: `node --test` (`npm test`, `npm run typecheck`).

## Specs

- S1 (user, 2026-12-17, verbatim): "para el slot de equipo o entrenador no se podria poner la foto del entrenador?"
- S2 A coach card shows the **head coach's** Leaguepedia portrait as the art in its window (the same framed portrait
  style as player cards) when the head coach is known, a portrait exists for their canonical page, portraits are on
  and the coach is not withheld. Otherwise it shows exactly what it shows today: team logo, else the acronym emblem.
  When the subtitle is a staff list or none (no single head coach), the card keeps the logo/emblem.
- S3 `CoachSubtitle`'s head variant carries the head coach's `playerId` (in addition to `name`), so views can find
  their art. `coachSubtitle()` and `loadCoachSubtitles()` stay the single source of the subtitle.
- S4 The portrait download includes coaches: `scripts/fetch-player-portraits.ts` `rosterPages()` stops excluding
  `r.role = 'Coach'`, so head coaches on the rosters of each competition's latest two seasons get their Leaguepedia
  portrait in the manifest like players. Missing/forbidden portraits fall back to the emblem as today.
- S5 Everywhere a coach card is drawn uses the same rule: the lineup builder (coach slot picker and chosen card),
  collection and packs (`loadCardSource`), and the results page if it shows card art. `card.eta` renders the portrait
  with the existing `card-art` include for a coach card that has art, before the logo/emblem branch; CSS only as
  needed so the portrait fits the coach card like a player's (no redesign).
- S6 Docs: ADR 0013 amendment recording the maintainer's request, that head-coach portraits are covered by the same
  safeguards (kill switch `PLAYER_PORTRAITS`, `PORTRAIT_WITHHOLD`, credit, fallback), and that only the head coach's
  portrait is shown. Update the privacy/credit wording only where it says players and would now be inaccurate
  (English and Spanish). Update `AGENTS.md`'s portrait rule to include head coaches.
- S7 Tests: the subtitle tests expect `playerId`; a coach card with a head-coach portrait in the portraits source
  renders that portrait (and without it, or with no head coach, the logo/emblem as before) in the lineup picker and
  in a collection/pack card; the portrait roster query includes coach entries. Update existing tests that assert the
  old shape. English artifacts.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S2-S7 | delegated (context backstop) | done | RED subtitle + new tests; `npm test` 1295 pass |
| T2 | S1-S7 | parent review + tests | done | portrait-only guard, lineup/results ordering and view reviewed; 1295 pass, typecheck clean |

Risk: item 3 (card contract consumed by lineup, collection, packs and results).

## Log

- L1 (2026-12-17, user, verbatim): "para el slot de equipo o entrenador no se podria poner la foto del entrenador?"
- L2 (2026-12-17): head coaches are rows in `players` (tournament_roster role `Coach`, staff_changes), so they have a
  Leaguepedia page; the portrait pipeline excluded `role <> 'Coach'` and `cardViewOf` always drew the logo/emblem for
  coach cards. `coachSubtitle` knows the head coach's `playerId` but dropped it.
- L3 (2026-12-17): Engram mirror pending: `mem_current_project` is ambiguous (`fantasy-carry` / `lol-fantasy`).
- L4 (2026-12-17, T1): coach art is only the head coach's portrait (a `portrait` guard keeps champion art out); the results
  coach row hides its team crest when the portrait shows, without touching results.eta. An off-roster chosen coach card
  keeps the emblem (no subtitle is loaded for off-roster teams, as before).
