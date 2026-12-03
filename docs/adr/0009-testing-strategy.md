# 0009. Testing strategy: node:test, test-first, real Postgres, no network

- Status: Accepted
- Date: 2026-12-04

## Context

The project runs on Node.js without a build step (ADR 0001) and uses Postgres 17 (ADR 0004). Ingestion depends on an external API (ADR 0005). Tests must be fast, deterministic and close to production behaviour. CI runs typecheck, migrations and tests on every push and pull request (commit d6a4fcb).

## Decision

Accepted (implemented):

- **Runner:** `node:test` with `node:assert/strict`. `npm test` runs `node --env-file-if-exists=.env --test 'test/**/*.test.ts'`.
- **Test-first:** for each behaviour change, write the test, observe it fail, implement, then refactor with tests green (`AGENTS.md`).
- **Public interfaces only:** tests call exported functions, not internals.
- **Database tests:** `createTestDb()` in `test/helpers/db.ts` creates an isolated `test_<hex>` schema per call and drops it in `cleanup()`.
- **No network:** tests inject a fake `fetch` or a fake Leaguepedia client.
- **Scratch files** go in `mktemp -d`, outside the repository.
- **CI:** Postgres 17 service container; `typecheck`, then `db:migrate`, then `test`.

## Consequences

Positive:

- No test framework dependency beyond Node itself.
- Database tests run against real Postgres, so SQL behaviour is tested as it runs in production.
- Deterministic and offline: no rate limits, no flaky network calls.

Negative:

- Local database tests need Docker (`npm run db:up`).
- Each test file pays the cost of creating and migrating a schema.
- Test-first discipline takes more time per change.
- Live Leaguepedia responses are not tested automatically, so upstream format changes surface only in manual ingestion runs.

## Alternatives considered

- **Jest or Vitest:** mature, but an extra dependency that Node's runner already covers.
- **In-memory fake database:** fast, but hides SQL behaviour, which is where the risk is.
- **Live-network tests:** rejected for rate limits and flakiness.
