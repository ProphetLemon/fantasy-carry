# AGENTS.md — Fantasy Carry

Instructions for AI coding agents working in this repository. Humans: see README.md.

## Project

Fantasy Carry is an open, non-profit fan-made fantasy card game for League of Legends esports (LEC, LES and more). The game design lives in `docs/game-design.md`; read the relevant sections before changing game behavior. Active feature work is tracked in `odd/tasks/<feature>.md`; when a task references one, read it until `## Log` before editing.

## Non-negotiable rules

- Packs, cards and items can never be bought, sold or traded. Never add payments, real-money prizes, trading or anything that makes them possible.
- The project has no affiliation with Riot Games. Never add the Riot Games mark or other Riot logos except the competition logos of ADR 0015 (LEC, LES; to identify their competition only, never in our brand) — team logos: see ADR 0014 — and never use Riot trademarks, trade names or champion/monster names in project names, domains or accounts. Keep the Riot legal notice (README) intact.
- Game data comes from Leaguepedia (CC BY-SA): keep attribution. At runtime, call the Leaguepedia Cargo API through `src/leaguepedia/client.ts` only. The Leaguepedia MCP is a development tool and is never used by the app.
- Never use a player's display name as an identifier. The stable player id is the canonical Leaguepedia page (`players.leaguepedia_page`).
- Item goals and scoring may only use data fields verified to exist (see `docs/game-design.md` §8).
- Player card art is the player's latest Leaguepedia portrait — and, since 2026-12-17, the head coach's portrait on the coach card (head coach only, same safeguards) — by the maintainer's informed decision of 2026-12-07 accepting the legal risk (`docs/adr/0013-player-portraits-from-leaguepedia.md`, amendment 2026-12-17): thumbnails downloaded at build into a git-ignored folder and served from our own origin, never committed to this repository (the last good ones may be restored at build from a private image bundle, ADR 0013 amendment); kill switch and per-player withhold list; credited; champion art (ADR 0010/0012) is the fallback. Team logos come from Leaguepedia under the same safeguards by the maintainer's informed decision of 2026-12-07 (`docs/adr/0014-team-logos-from-leaguepedia.md`; acronym emblem as fallback). Competition logos (LEC, LES and LGC Rising) come from Leaguepedia under the same safeguards by the maintainer's informed decisions of 2026-12-07 and 2026-12-11 (`docs/adr/0015-competition-logos-from-leaguepedia.md`; kill switch `COMPETITION_LOGOS`, withhold list, credit, our own typographic emblem as fallback), only to identify their competition. No other photos, and never the Riot Games mark.
- Generated artifacts (code, comments, docs, UI copy, commit messages) are in English.

## Stack and conventions

- Node.js 26 runs TypeScript directly (native type stripping, no build step):
  - erasable syntax only: no `enum`, no `namespace`, no constructor parameter properties;
  - relative imports include the `.ts` extension;
  - ES modules (`"type": "module"`).
- PostgreSQL 17 via `docker compose`; driver `postgres` (postgres.js). Schema changes are new numbered SQL files in `db/migrations/` (never edit an applied migration).
- Code layout: `src/<area>/` by domain (`leaguepedia`, `esports`, `ingest`, `db`); tests mirror it under `test/<area>/`.
- Reuse existing functions for shared state (for example the repository upserts in `src/esports/repository.ts`) instead of writing new SQL for the same step. Repository upserts overwrite every column, including NULL: always pass complete rows.
- No new dependencies without a clear reason stated in the change.

## Commands

```bash
npm install
npm run db:up         # start Postgres on localhost:5433
npm run db:migrate    # apply pending migrations
npm test              # node --test 'test/**/*.test.ts'
npm run typecheck     # tsc --noEmit
npm run ingest -- --competition les --season 2026
```

Local configuration lives in `.env` (copy `.env.example`). Agents may be unable to edit `.env*` files because of a permission rule; pass `DATABASE_URL` inline instead and ask the human to edit those files.

## Testing

- Test-first: for every behavior change, write the test, observe it fail (RED), implement (GREEN), then refactor with tests green.
- Use `node:test` and `node:assert/strict`. Tests go through public functions.
- Database tests use `createTestDb()` from `test/helpers/db.ts` (an isolated schema per test file; always call `cleanup()`).
- Tests never hit the network: inject a fake `fetch` or a fake Leaguepedia client.
- Keep scratch files outside the repository (`mktemp -d`).

## Git

- Delegated agents never run git commands; the orchestrating session owns git.
- Conventional Commits (`feat(scope): …`, `fix: …`, `docs: …`, `chore: …`).
- Never add `Co-Authored-By` trailers or any AI attribution to commits.
- Push, pull requests and merges are decided by the human.
