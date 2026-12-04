# Fantasy Carry

An open, non-profit fan-made fantasy game for League of Legends esports, built around collectible player cards and consumable items.

Pick a weekly lineup (one player per role plus a coach), open packs to upgrade your cards, equip items with goals ("+5 if vision score ≥ 100") and compete within each league: LEC, LES and more.

> **Status:** design phase. Nothing is playable yet. See the [game design document](docs/game-design.md).

## Principles

- **Free, forever.** Packs, cards and items can never be bought, sold or traded. No real-money prizes.
- **Not official.** This project has no affiliation with Riot Games. It exists to add excitement to the competitive season.
- **Open.** The code is AGPL-licensed and the game data comes from a community wiki.

## Data

Match and player statistics come from [Leaguepedia](https://lol.fandom.com), a community-maintained wiki, licensed under [CC BY-SA](https://creativecommons.org/licenses/by-sa/3.0/). Thanks to its volunteer editors. If a competition is missing data, the best way to help is to contribute to Leaguepedia directly.

## Development

Requirements: Node.js 26 or newer (TypeScript runs natively, no build step) and Docker.

```sh
cp .env.example .env   # local database URL
npm install
npm run db:up          # start Postgres 17 in Docker (port 5433)
npm run db:migrate     # apply SQL migrations in db/migrations/
npm test               # node:test, against the local database
npm run typecheck      # tsc --noEmit
npm run ingest -- --competition les --season 2026   # ingest a Leaguepedia season (lec | les)
npm run dev            # web app with auto-restart on http://localhost:3000 (PORT, HOST)
npm start              # web app, no watcher (what production runs)
```

`ingest` is idempotent: re-running it for the same competition and season overwrites stored values with Leaguepedia's current data and records each run in `ingestion_runs`. Requests are throttled, so a season takes several minutes (about 7 for LES).

## License

[GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later). If you run a modified version on a server, you must make its source code available to its users.

## Legal

Fantasy Carry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
