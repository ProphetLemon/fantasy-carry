# Block LES, add LGC Rising

Objective: hide the LES from the app (it has no teams for the 2027 season) and delete its enrolled members; add the
LGC Rising competition, ready for the new season when Leaguepedia publishes it. Branch `feat/competitions-lgc`
(from `main` 2f64b7e). Delivery: ask-on-risk. Test runner: `node --test` (`npm test`, `npm run typecheck`).

## Specs

- S1 (user, 2026-12-10, verbatim): "si no hay equipos bloquealo y borra inscritos, añade lgc rising, esperando a que
  saquen la nueva season".
- S2 Blocking the LES means: it is not listed anywhere (competitions page cards, home, competition nav), it cannot be
  joined, and its routes answer 404. Its stored data (tournaments, played weeks) is kept, not deleted.
- S3 The enrolled members of the LES (`competition_members` rows of the `les` competition) are deleted once, when the
  change is deployed. This is the user's explicit instruction; it is irreversible and only touches `les`.
- S4 The LGC Rising competition is added: slug `lgc`, name `LGC Rising`, Leaguepedia league
  `League of Legends Game Changers` (the value of `Tournaments.League` for the `LoL Game Changers/...` pages, verified
  on Leaguepedia 2026-12-10). It is listed like any other competition and can be joined; it has no 2027 split until
  Leaguepedia publishes it, and the app already handles a competition without a current week.
- S5 The blocked state is an explicit column on `competitions` (`blocked_at timestamptz`), set for `les` by the
  migration. It is not inferred from the data: LGC Rising has no 2027 teams yet and must still be listed.
- S6 Blocked competitions are skipped by the ingestion pipeline (a blocked competition is "unknown" to it), and the
  scheduled Ingest workflow ingests `lec` and `lgc` for 2027 (not `les`). Manual runs offer `lec`, `lgc` and `all`.
- S7 Nothing else changes: the LEC keeps working exactly as before (list, join, lineup, ingest, landing).
- S8 Tests: blocked competition absent from listings, join and routes; `lgc` present and joinable; `les` unknown to
  the ingest; the schema has `blocked_at` and the `lgc` row. The one-time member deletion is a data operation of the
  migration, not app behavior: it is pinned by the migration file and reported, not unit-tested. English artifacts.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S2-S8 | delegated (context backstop) | done | RED 7 new tests; `npm test` 1287 pass |
| T2 | S1-S8 | parent review + tests (high-risk item: 1 stored-data deletion) | done | migration, edge checks and deletion scope reviewed; 1287 pass, typecheck clean |

Risk: item 1 (irreversible deletion of the LES members) and item 3 (competition contract consumed by routes).

## Log

- L1 (2026-12-10, user, verbatim): "si no hay equipos bloquealo y borra inscritos, añade lgc rising, esperando a que
  saquen la nueva season".
- L2 (2026-12-10): LGC Rising is the EMEA women's competition; Leaguepedia pages are `LoL Game Changers/...` with
  league `League of Legends Game Changers` (no 2027 season published yet; last is 2026). LES 2027 has only the
  Promotion (played Sep 2026) and no split page.
- L3 (2026-12-10): Engram mirror pending: `mem_current_project` is ambiguous (`fantasy-carry` / `lol-fantasy`).
- L4 (2026-12-10, T1): first round filtered blocked competitions in `getCompetitionBySlug`, which broke 22 test files
  that use `les` as a generic fixture for internal upserts; corrected design keeps the internal lookup unfiltered and
  enforces the block in `memberContext` (all `/c/:slug/*` and join) and in `ingestCompetitionSeason`. Ten collateral
  test files moved their generic second competition from `les` to `lgc`. The LGC card keeps the neutral `other` accent
  (no stylesheet change was requested).
