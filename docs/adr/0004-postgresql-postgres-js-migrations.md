# 0004. PostgreSQL 17 with postgres.js and plain SQL migrations

- Status: Accepted
- Date: 2026-12-04

## Context

The game stores competitions, players, matches, scoreboards and user lineups. Data integrity matters (`docs/game-design.md` §8), and the team wants a small dependency set. Render's free PostgreSQL expires after 30 days, so production needs another host (ADR 0002).

## Decision

Accepted (implemented):

- **PostgreSQL 17.** Local development uses `postgres:17-alpine` through `compose.yaml` (host port 5433). CI uses the same image as a service container.
- **Driver: `postgres` (postgres.js), `^4.2.0`.** Client factory in `src/db/client.ts`.
- **Migrations: plain numbered SQL files** in `db/migrations/`, applied by `src/db/migrate.ts`. Never edit an applied migration; add a new numbered file.

Proposed, pending user confirmation:

- **Production database on Neon.** Render's free PostgreSQL expires after 30 days. Neon is the proposed replacement. This choice has not been confirmed by the user, and Neon's current plan limits have not been verified in this record.

## Consequences

Positive:

- Tests and development run against the same engine as production.
- No ORM layer; migrations are reviewable SQL.
- Repository upserts in `src/esports/repository.ts` are the single path for shared writes.

Negative:

- `migrate` takes no advisory lock, so two runs at once can conflict. Runs must be serialised outside the code (ADR 0006).
- Migrations have no automatic down path; a bad migration needs a forward fix.
- Two hosts to manage if Neon is confirmed (database) and Render (web service).
- Raw SQL is more verbose than an ORM for simple queries.

## Alternatives considered

- **ORM (Prisma, Drizzle):** convenient typed queries, but a larger dependency and a generated-code or schema-DSL layer. Not adopted.
- **Render PostgreSQL (free):** expires after 30 days. Rejected for production.
- **SQLite:** simpler hosting, but it does not match the Postgres features the team already uses in CI. Not evaluated further in this record.
