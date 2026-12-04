# Champion art on player cards

Objective: show each player's signature champion (Data Dragon square icon) on the cards of the lineup builder and results pages, as decided in ADR 0010.
Branch: `feat/champion-art` (from `main`) · Delivery: ask-on-risk (forecast ~600 authored lines) · Runner: `node --test` (Node 26 TS).

## Specs

User request (verbatim): "me falta que se vean con fotos de los jugadores de las cartas"; after the licensing check, the user accepted option A (signature champion from Data Dragon): "dale".

- **S1 — Signature champion.** Per player and competition: the champion played most in the competition's current season (ties broken by the most recent game); without games in the current season, the previous season; without any games, none (the UI shows the role glyph). Data: `player_game_stats.champion` (verified: all 136 distinct 2026 names match Data Dragon names exactly).
- **S2 — Champion assets.** `npm run assets:champions` reads the latest Data Dragon version (`https://ddragon.leagueoflegends.com/api/versions.json`), `cdn/<version>/data/en_US/champion.json` (display `name` → `id`/`image.full`, e.g. `Wukong` → `MonkeyKing.png`), downloads the 120 px square icons (`cdn/<version>/img/champion/<image.full>`, ~28 KB PNG) into `public/champions/` and writes a manifest `public/champions/manifest.json` mapping display name → file and the version. Idempotent; images and manifest are git-ignored and produced at build time. Polite: sequential or small concurrency, descriptive User-Agent, retry on failure.
- **S3 — Cards show the art.** Lineup builder slots, picker rows and results show the signature champion icon with `alt` text naming the champion (e.g. "Signature champion: Ahri"), `loading="lazy"`, width/height set, a role glyph fallback when there is no champion or no asset; static `/champions/*` served with a one-year immutable cache. CSP stays `img-src 'self'` (+ existing avatar hosts).

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| A1 | S1 | delegated `gentle-ai-worker`, parallel with A2 | sonnet #medium | pending | |
| A2 | S2 | delegated `gentle-ai-worker`, parallel with A1 | sonnet #high | pending | |
| A3 | S3 | after A1 + A2 | sonnet #medium | pending | |

## Log

- L1 (2026-12-04, user): "me falta que se vean con fotos de los jugadores de las cartas"
- L2: Parent check: Leaguepedia `PlayerImages` headshots carry `{{Copyright fairuse}}` (not CC BY-SA), show team jerseys with logos; EU has no fair use; faces are personal data. Options presented: A signature champion from Data Dragon (recommended), B original illustrated avatars, C real photos with permission (future).
- L3 (2026-12-04, user): "dale" → ADR 0010 accepted; AGENTS.md rule added; NFR-PERF-3 amended (card art excluded from the 200 KB budget, lazy-loaded, cached one year). Data Dragon verified: version 16.23.1, 173 champions, icons ~28 KB.
- L4: Deployment follow-up for the user: the Render build command must become `npm ci && npm run assets:champions`.
