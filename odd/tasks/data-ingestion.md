# Data ingestion: Leaguepedia → Postgres (LEC + LES)

Objective: ingest LEC and LES seasons from the Leaguepedia Cargo API into our own Postgres database, as the foundation of the Fantasy Carry MVP.
Branch: `feat/data-ingestion` · Delivery: ask-on-risk (forecast ~1300 authored lines) · Test runner: `node --test` (Node 26, native TypeScript type stripping).

## Specs

- **S1 — Dev setup.** Node 26 running TypeScript directly (erasable syntax only, `.ts` import extensions), npm, `tsc --noEmit` typecheck, Postgres 17 via `docker compose`, plain SQL migrations with a tiny runner, `npm test` with `node --test`. README documents local setup.
- **S2 — Leaguepedia client.** Calls `https://lol.fandom.com/api.php?action=cargoquery&format=json` directly. From the design doc: "The Leaguepedia MCP is a development tool only and is never used at runtime. Respect Leaguepedia rate limits and cache aggressively." Descriptive User-Agent, minimum interval between requests, retry with backoff on rate limiting and 5xx, pagination with `limit` + `offset` until exhausted. Response shape: `{"cargoquery":[{"title":{...fields}}]}`; all values arrive as strings.
- **S3 — Data model.** Competitions LEC and LES; tournaments (Leaguepedia `OverviewPage`); teams; players; per-tournament roster roles (Top, Jungle, Mid, Bot, Support, Coach); matches/series with week label (`Tab`), best-of and scores; games with team objectives; per-game player stats. From the design doc: "Use a stable player identifier, never the display name (players change nicknames and teams)." Verified fields (design doc §8): `ScoreboardPlayers`: `Kills`, `Deaths`, `Assists`, `CS`, `Gold`, `VisionScore`, `DamageToChampions`, `Role`; `ScoreboardGames`: `Team1`/`Team2`, `Winner`, `Gamelength`, per team `Dragons`, `Barons`, `Towers`, `RiftHeralds`, `Inhibitors`, `VoidGrubs`.
- **S4 — Idempotent ingestion.** Re-running an ingestion for the same competition and season yields the same database state (upserts by Leaguepedia identifiers). Corrected values on Leaguepedia overwrite stored values.
- **S5 — CLI.** `npm run ingest -- --competition les --season 2026` ingests every tournament of that competition and season, prints a summary of counts, and records the run (start, end, status, counts, error).
- **S6 — Acceptance (2026 data, verified on Leaguepedia 2026-12-03/04).** After ingesting LES 2026, the tournament `LES/2026 Season/Spring Split` has 28 matches and 63 games, with 10 player-stat rows per game. LEC 2026 `LEC/2026 Season/Spring Season` has 45 matches and 111 games. Showmatches (League `LoL Classic Showmatch`) are excluded.

Out of scope: scheduled runs (GitHub Actions cron; delivery/CI is a high-risk item and gets its own feature), game rules, web app.

### Verified Leaguepedia facts (for workers)

- Tournaments: filter `Tournaments.League` = `LoL EMEA Championship` (LEC) or `Liga Española de League of Legends` (LES), and `Tournaments.Year` = season. Key: `OverviewPage` (e.g. `LES/2026 Season/Spring Split`).
- `MatchSchedule`: `MatchId`, `Team1`, `Team2`, `Team1Score`, `Team2Score`, `Winner` ("1"/"2"), `BestOf`, `DateTime_UTC`, `Tab` (e.g. "Week 1"), `OverviewPage`. Filter by exact `OverviewPage` (sub-pages like `.../Classic Showmatch` must not leak in).
- `ScoreboardGames`: `GameId`, `MatchId`, `N_GameInMatch`, `DateTime_UTC`, `Team1`, `Team2`, `WinTeam`, `Winner`, `Gamelength_Number` (minutes, decimal), `Patch`, `Team1Kills`, `Team1Towers`, `Team1Dragons`, `Team1Barons`, `Team1RiftHeralds`, `Team1Inhibitors`, `Team1VoidGrubs` (and `Team2*`). Empty string means unknown.
- `ScoreboardPlayers`: `GameId`, `MatchId`, `Link` (player page), `Name`, `Team`, `Role`, `Champion`, `PlayerWin` ("Yes"/"No"), `Side`, plus the verified stat fields.
- `TournamentPlayers`: `OverviewPage`, `Team`, `Link`, `Player`, `Role` (includes `Coach`).
- `PlayerRedirects`: `AllName` → `OverviewPage` (canonical player page), `ID`. Resolve every `Link` to its canonical `OverviewPage`; that is the stable player id.
- `Teams`: `OverviewPage`, `Name`, `Short`, `Region`.

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| T1 | S1 | delegated `gentle-ai-worker` (scaffold before parallel units) | haiku #medium | done (`.env.example` added by user, see L7) | 8c5f595, ec0da2c |
| T2 | S2 | delegated `gentle-ai-worker`, parallel with T3 | sonnet #high | done | 9b822cf |
| T3 | S3, S4 | delegated `gentle-ai-worker`, parallel with T2 | opus #high | done | 9974a4b |
| T4 | S3, S4, S5, S6 | delegated `gentle-ai-worker` (depends on T2 + T3) | sonnet #high | in progress | |
| T5 | S1–S6 | delegated `gentle-ai-verify` (feature-end verification, requested by user L5) | opus #high | pending | |

Route evidence: user asked explicitly to orchestrate through delegated agents with different Claude models and custom effort per task (L2), using the gentle agents (L5). T2 and T3 are independent units with disjoint edit surfaces.

## Log

- L1 (2026-12-03, user, accepting "El siguiente paso es empezar el MVP, y propongo arrancar por la ingesta de datos: traer la LEC y la LES de Leaguepedia a Postgres. Todo lo demás (cartas, puntos, alineaciones) depende de eso. ¿Arrancamos?"): "si"
- L2 (2026-12-04, user): "intenta manejar esto como un orquestador delegando cosas a tus agentes usando modelos de Claude distintos y con esfuerzo custom dependiendo de la tarea"
- L3: Environment: Node v26.13.1, npm 12.2.3, Docker 29 (daemon reachable), no pnpm, no local Postgres. Leaguepedia API reachable anonymously (HTTP 200).
- L4: T1 done (8c5f595). Parent spot check: `DATABASE_URL=… npm test` 3/3 pass; `npm run typecheck` clean. Writing `.env` / `.env.example` is denied by a permission rule for both worker and parent; not worked around. Workers pass `DATABASE_URL` inline. The user must create `.env.example` (and optionally `.env`), since the README references it. Note from T1: `migrate` has no advisory lock (concurrent runs could race); relevant for the future cron feature. Test script is `node --test 'test/**/*.test.ts'` (plain `--test` also ran `test/helpers/db.ts`).
- L5 (2026-12-04, user): "usa los agentes de gentle"
- L8 (2026-12-04, user approving the post-ingestion plan): "me parece bien el orden". Outside this feature but in the same branch: `AGENTS.md` (d432247, written inline by the parent) and `.github/workflows/ci.yml` (d6a4fcb, `gentle-ai-worker` sonnet #medium; actionlint clean; local reproduction 74/74 tests). Risk: item 5 (CI/delivery), so T5's verifier also reviews the workflow. The workflow has never run on GitHub; its first real run will be the first push.
- L6: T2 done (9b822cf). Worker: 23/23 focused tests (fake fetch/sleep/now), typecheck clean. Parent live smoke (pageSize 20): `LES/2026 Season/Spring Split` MatchSchedule → 28 rows across 2 pages, `__precision` keys dropped, ~1.5 s throttle observed. API: `createLeaguepediaClient`, `cargoQuery`, `cargoString`, `LeaguepediaError` (`code`: API code, `http_<status>`, `network_error`, `unexpected_response`); null values become `""`.
- L7: T3 done (9974a4b). Worker: 14/14 focused, full suite 40/40, typecheck clean, `db:migrate` applied 001 then "No pending migrations". Parent spot check: `npm test` 40/40. Design notes: ids are integer identity; games store `winner_side` (1/2); matches allow NULL (TBD) teams; upserts overwrite every column including NULL (callers pass complete rows); tournament dates are `YYYY-MM-DD` strings; `durationSeconds` must be an integer. User created `.env.example` (committed ec0da2c) and a local `.env`.
