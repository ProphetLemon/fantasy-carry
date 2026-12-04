# 0005. Game data from the Leaguepedia Cargo API

- Status: Accepted
- Date: 2026-12-04

## Context

All match, team and player data comes from Leaguepedia (CC BY-SA) through its Cargo API (`docs/game-design.md` §8). Leaguepedia asks clients to respect rate limits. The Leaguepedia MCP exists for development tooling, and `AGENTS.md` forbids the app from using it.

## Decision

- The app calls `https://lol.fandom.com/api.php` (action `cargoquery`) only through `src/leaguepedia/client.ts`.
- The client throttles requests (default minimum 1500 ms between request starts), retries with backoff, and paginates at Cargo's maximum of 500 rows.
- Ingested data is stored in our PostgreSQL database (ADR 0004). Page views never query Leaguepedia directly.
- The Leaguepedia MCP is a development tool only and is never called at runtime.
- Attribution: Leaguepedia credit is kept in the site and README. Derived data we publish is shared under CC BY-SA.
- Player identity uses the canonical Leaguepedia page (`players.leaguepedia_page`), never the display name.

## Consequences

Positive:

- Request volume is bounded and predictable.
- Tests inject a fake `fetch`; no test touches the network.
- Pages stay fast and keep working if Leaguepedia is slow.
- Licence duties (attribution, share-alike) are explicit.

Negative:

- The app depends on Leaguepedia's availability and on its completeness. Some competitions have partial scoreboards (`docs/game-design.md` §8, coverage table).
- Cargo returns every value as a string; parsing is our job.
- Stored copies can drift from Leaguepedia; ingestion must refresh them.

## Alternatives considered

- **Query Leaguepedia per user request:** fresher data, but it multiplies requests and adds latency. Rejected.
- **Leaguepedia MCP at runtime:** rejected by `AGENTS.md` (development tool only).
- **Other data sources:** not evaluated in this record.
