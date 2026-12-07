# Architecture Decision Records

Each file records one decision: its context, the choice made, what follows from it, and the options rejected.

**Status:** `Accepted` means the user decided or explicitly approved it. `Proposed` means it awaits the user's confirmation. Only the user moves a `Proposed` record to `Accepted`.

| No. | Title | Status | Summary |
|-----|-------|--------|---------|
| [0001](0001-runtime-nodejs-typescript.md) | Runtime and language: Node.js 26 with TypeScript type stripping | Accepted | Node.js 26 runs TypeScript directly; no build step; erasable syntax only. |
| [0002](0002-hosting-render.md) | Hosting on Render | Accepted | One web service on Render; Starter plan recommended, plan choice pending. |
| [0003](0003-server-rendered-htmx-fastify.md) | Server-rendered HTML with htmx on Fastify | Accepted | HTML from the server, htmx for partial updates, no SPA. Template engine still open. |
| [0004](0004-postgresql-postgres-js-migrations.md) | PostgreSQL 17 with postgres.js and plain SQL migrations | Accepted | Postgres 17 and postgres.js with numbered SQL migrations. Neon for production is proposed. |
| [0005](0005-leaguepedia-cargo-data-source.md) | Game data from the Leaguepedia Cargo API | Accepted | One throttled client; data stored locally; MCP is dev-only; CC BY-SA attribution. |
| [0006](0006-scheduled-ingestion-github-actions.md) | Scheduled ingestion through a GitHub Actions cron | Accepted | Ingestion CLI runs on an Actions cron, with `concurrency` to block overlapping runs. |
| [0007](0007-discord-oauth-authentication.md) | Authentication with Discord and Google OAuth | Accepted | Discord and Google login, minimal scopes, `user_identities` table ready for more providers; account deletion supported. |
| [0008](0008-agpl-license.md) | License: AGPL-3.0-or-later | Accepted | Code under AGPL-3.0-or-later; hosted modifications must publish source. |
| [0009](0009-testing-strategy.md) | Testing strategy: node:test, test-first, real Postgres, no network | Accepted | `node:test`; test-first; isolated Postgres schemas; no network in tests; CI on push and PR. |
| [0010](0010-card-art-signature-champion.md) | Card art: the player's signature champion from Data Dragon | Accepted | Most-played champion of the season as card art; Data Dragon icons served from our origin; no player photos. |
| [0011](0011-visual-direction-noche-de-draft.md) | Visual direction A: "Noche de draft" | Accepted | Dark indigo stage, cut-corner cards, coral reserved for the lock; card-list pickers with champion art. |
| [0012](0012-card-art-loading-screen.md) | Card art: loading-screen art on large card faces | Proposed | Data Dragon loading-screen art fills large card faces (square icon where the card is small); amends 0010; Riot review of App ID 917712 pending; one-line fallback to icons. |
| [0013](0013-player-portraits-from-leaguepedia.md) | Player card art: Leaguepedia player portraits | Accepted | Maintainer's informed decision accepting the legal risk; build-time thumbnails served from our origin, never committed; kill switch, withhold list, credit; champion art fallback. |
| [0014](0014-team-logos-from-leaguepedia.md) | Team logos from Leaguepedia | Accepted | Maintainer's informed decision accepting the trademark risk; build-time thumbnails from our origin, never committed; kill switch, withhold list, credit; acronym emblem fallback; no Riot or competition logos (amended by 0015). |
| [0015](0015-competition-logos-from-leaguepedia.md) | Competition logos (LEC, LES) from Leaguepedia | Accepted | Maintainer's informed decision accepting the risk to Riot's product review (the LEC logo is a Riot mark) and the LES operator's trademark; identify their competition only, never in our brand; build-time thumbnails from our origin; kill switch, withhold list, credit; own typographic emblem fallback. |

## Adding an ADR

1. Copy the structure of an existing file: title line, `Status`, `Date`, then Context, Decision, Consequences and Alternatives considered.
2. Use the next free number, `NNNN-kebab-title.md`.
3. Add a row to the table above.
