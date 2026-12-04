# Game core (M1): weeks, lineup validation and scoring — no UI

Objective: implement the decided game rules as pure, tested domain code plus read-only DB adapters, so the web app (M2) only wires them. Calibrated values are configuration defaults marked as proposals; the user can change them without code changes.
Branch: `feat/game-core` (stacked on `feat/data-ingestion`) · Delivery: ask-on-risk (forecast ~1,200 authored lines) · Runner: `node --test` (Node 26 TS).

## Specs

Roadmap M1 (docs/roadmap.md, Proposed): "Game core offline (by ~2027-01-10): scoring engine (per-role weights, per-game average for players, weekly sum for coach), lineup validation (roles, cost cap, 2-per-team, coach slot), calibrated with a simulation over 2026 data … No UI."

Decided rules (docs/game-design.md ✅; quoted from the user where the user decided them):
- **S1 — Competition weeks.** Lineups are per week and per competition: "Alineación por semana, con cierre antes de la primera serie de la semana de esa liga." A week is a tournament + `matches.week_label`; its lock time is the earliest `scheduled_at` of its matches; the module also answers which teams play in a week. Unscheduled matches (NULL `scheduled_at`) never move the lock earlier; TBD teams (NULL) are ignored for "teams that play".
- **S2 — Lineup validation.** One card per role "1 top, 1 jungle, 1 mid, 1 ADC, 1 support" (roles `Top`, `Jungle`, `Mid`, `Bot`, `Support`) plus a coach/team card; "como máximo 2 jugadores del mismo equipo real" (3 from semifinals onward; the coach card does not count); total cost of cards + equipped items ≤ cap; item slots by tier "Gris 0, Verde 1, Azul 2, Morado / Dorado 3" (coach cards follow the same tiers and slots); "No se pueden poner dos objetos iguales en el mismo jugador"; a player whose team does not play that week cannot be selected; a card's role is the player's roster role. Validation returns every violation with a stable code, not just the first.
- **S3 — Scoring.** "Jugadores: media por partida jugada" (0 if no games), "Entrenador: suma de los resultados de la semana" (times a per-competition scale factor, proposal), item goals "se evalúan sobre la media semanal", items are "consumidos al equiparlos" with refund "si el jugador juega 0 partidas"; per-role weights and coach values from configuration. Pure functions over stats rows; a DB adapter loads a week's stats for given players/teams.
- **S4 — Configuration.** One typed config module holding the calibrated proposals as defaults (weights per role, coach values and factors, item bonuses, card/item costs, cap, slots) with a comment linking `docs/calibration/*.md`; validated at load (no negative costs, slots per tier present).

Out of scope: users, auth, packs, persistence of lineups, UI, item catalog content (items are modeled as `{ tier, goal }` where a goal is `{ stat, op: ">=" | "<=", value }` over verified fields).

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| G1 | S1 | delegated `gentle-ai-worker`, parallel with G2/G3 | sonnet #medium | done (13/13; LES Spring 2026: Week 1–7, 8 teams, first lock 2026-04-08 15:00 UTC) | d935098 |
| G2 | S2, S4 | delegated `gentle-ai-worker`, parallel with G1/G3 | sonnet #high | done (39/39; all 9 violation codes; config validated at load) | 8f0442c |
| G3 | S3, S4 (own `params.ts`; parent merges into config at the seam check) | delegated `gentle-ai-worker`, parallel with G1/G2 | opus #high | done (29/29) | 0947e9b |
| G4 | S4 seam | inline (parent): `scoring` section in `GameConfig`, single `ItemTier`, validation of bonuses/factors | — | done | see L4 |

Route evidence: user goal "avanza lo que puedas siguiendo ingenieria agentica y haciendo de orquestador"; three independent units with disjoint edit surfaces. Shared config: G2 owns `src/game/config.ts`; G3 defines only the scoring parameters it needs in `src/game/scoring/params.ts` and the parent merges them into the config at the seam check.

## Log

- L1 (2026-12-04, user goal): "avanza lo que puedas siguiendo ingenieria agentica y haciendo de orquestador"
- L3: G3 (0947e9b) reuses the calibration's `playerPoints`/`coachGamePoints`, so the engine scores exactly what was calibrated (fractional role lines: Top +0.5 per 1,000 damage). LEC Spring 2026 Week 1 sanity: role means within 4.2% except Top +13.2% (single week; pooled season within 2.1%). Choices made by the worker beyond decided rules, pending maintainer confirmation: a coach whose team plays 0 games also gets base 0 and an item refund (the decided refund rule names players only); a competition without a coach factor throws; `loadWeekStats` drops incomplete rows and reports how many. Points are unrounded (display must round).
- L4: Seam check (parent, inline): `GameConfig.scoring` = clone of `DEFAULT_SCORING_PARAMS`; `ItemTier` single-sourced from config; `validateConfig` rejects negative item bonuses and non-positive coach factors. RED 2 tests in `test/game/config.test.ts`, GREEN 16/16; full suite `npm test` 270/270; typecheck 0 errors. M1 game core complete (S1–S4); no high-risk item (new pure domain code with tests), so no independent verifier per the routing rules.
- L2: Built on decided rules only; every calibrated number is a configuration default marked as a proposal (docs/game-design.md 🟡). Undecided rules U1–U11 (docs/product/user-flows.md) are not implemented.
