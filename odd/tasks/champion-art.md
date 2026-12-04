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
| A1 | S1 | delegated `gentle-ai-worker`, parallel with A2 | sonnet #medium | done (8/8; one SQL query; 2027 falls back to 2026) | de49498 |
| A2 | S2 | delegated `gentle-ai-worker`, parallel with A1 | sonnet #high | done (17/17; live 173 icons, ~4.65 MiB, idempotent) | 5c447fe |
| A3 | S3 | delegated `gentle-ai-worker` after A1 + A2 | sonnet #medium | done (8/8; full 488/488) | 9656fe4 |

## Log

- L1 (2026-12-04, user): "me falta que se vean con fotos de los jugadores de las cartas"
- L2: Parent check: Leaguepedia `PlayerImages` headshots carry `{{Copyright fairuse}}` (not CC BY-SA), show team jerseys with logos; EU has no fair use; faces are personal data. Options presented: A signature champion from Data Dragon (recommended), B original illustrated avatars, C real photos with permission (future).
- L3 (2026-12-04, user): "dale" → ADR 0010 accepted; AGENTS.md rule added; NFR-PERF-3 amended (card art excluded from the 200 KB budget, lazy-loaded, cached one year). Data Dragon verified: version 16.23.1, 173 champions, icons ~28 KB.
- L7 (2026-12-04): User screenshot from production showed role glyphs instead of art. Cause: production only had 2027 data (first manual ingest was season 2027) and 2027 has no games, so the previous-season fallback found nothing. With the user's "sí", parent ran `Ingest` (competition all, season 2026), run 47355164282: LEC 2026 186 matches / 383 games / 3830 player stats, LES 2026 80 / 193 / 1930, 0 warnings. Also from the screenshot: the slot label "ADC" showed the glyph "B" (internal role key); fixed in 2db2564 (glyph = first letter of the visible label; RED 2 tests, GREEN 8/8, suite 488/488). Design artifact updated in place (revision 2: champion art everywhere, card-list pickers, decision log with 22 rows).
- L6 (2026-12-04, user: "subelo a main"): `feat/champion-art` fast-forwarded to `main` (51929d8 → e7a0005); CI success (run 47354269368). Render (build command `npm ci && npm run assets:champions`, set by the user) serves `/champions/Ahri.png` 200 `image/png` with `public, max-age=31536000, immutable`; production manifest Data Dragon 16.23.1, 173 champions. Feature complete (S1–S3).
- L5: A1 de49498 (`signatureChampions`, one query, previous-season fallback; LEC 2026 sanity: Canna Rumble 23, Yike Vi 18, kyeahoo Azir 15, Busio Seraphine 14, Caliste Ashe 13; 2027 falls back to 2026). A2 5c447fe (`npm run assets:champions`, 173 icons from Data Dragon 16.23.1, ~4.65 MiB, idempotent, manifest written atomically, `public/champions/` git-ignored). A3 9656fe4 (art on lineup slots and results with en/es alt text, `?v=<version>` URLs, immutable one-year cache for `/champions/*` only, role glyph fallback, CSP unchanged). Limitation: native `<select>` pickers cannot show images; only selected cards show art (the visual redesign will replace pickers with card lists). The immutable-cache test skips when the icons are absent (CI does not download assets). Full suite 488/488, typecheck clean.
- L4: Deployment follow-up for the user: the Render build command must become `npm ci && npm run assets:champions`.
