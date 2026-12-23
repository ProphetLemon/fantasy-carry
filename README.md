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
npm run items:generate -- --competition lec --season 2026   # generate the item catalog from that season's data
npm run assets:champions   # download champion card art from Data Dragon into public/champions/ (idempotent), then player portraits into public/players/, team logos into public/teams/ and competition logos into public/competitions/
npm run assets:portraits   # only the player portraits (also a step of assets:champions)
npm run assets:logos       # only the team logos (also a step of assets:champions)
npm run assets:competition-logos   # only the LEC and LES logos (also the last step of assets:champions)
npm run dev            # web app with auto-restart on http://localhost:3000 (PORT, HOST)
npm start              # web app, no watcher (what production runs)
```

### Configuration

The web app reads these environment variables (locally from `.env`; never commit real values):

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes, for sign-in | PostgreSQL connection URL. Sessions and sign-in attempts are stored there (migration 004). |
| `SESSION_SECRET` | yes | Random value of at least 32 bytes (`openssl rand -base64 48`); signs session and CSRF cookies. |
| `IDENTITY_HASH_SECRET` | yes (the web app refuses to start without it) | Random value of at least 32 bytes (`openssl rand -base64 48`), different from `SESSION_SECRET`. Keys the hash of each sign-in identity that already received a competition's welcome pack, so deleting and recreating an account gets no second one (U11); only the hash is stored. **Never rotate it:** a new value makes every identity look new and grants their welcome packs again. Read by `identityHashSecretFrom` (`src/packs`). |
| `PUBLIC_BASE_URL` | with a provider | Origin users see, for example `https://fantasy.example`; builds the OAuth redirect URIs and makes cookies `Secure` when it is https. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | no | Enables "Sign in with Discord" (scope `identify`). Redirect URI: `<PUBLIC_BASE_URL>/auth/discord/callback`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | Enables "Sign in with Google" (scopes `openid profile`). Redirect URI: `<PUBLIC_BASE_URL>/auth/google/callback`. |
| `ALPHA_INVITE_CODE` | for the closed alpha | Shared invite code. When set, creating a new account requires it (an "Invite code" field on the home page); existing accounts sign in without it. A missing or wrong code answers 403 and stores nothing. Only the match result is stored with the sign-in attempt (migration 005), never the code. Unset: open sign-up (development). |
| `PRIVACY_CONTACT_EMAIL` | before public sign-up | Contact address of the privacy policy (`/privacy`), shown as a `mailto:` link. Unset: the page says the address is pending (public sign-up must wait for it). A value that is not an email address stops the app at startup. |
| `PORT`, `HOST` | no | Listen address (defaults `3000` and `0.0.0.0`). |
| `SOURCE_URL` | no | Source-code link in the footer (AGPL). Default: `https://github.com/ProphetLemon/fantasy-carry`. |
| `PLAYER_PORTRAITS` | no | Kill switch of the player portraits ([ADR 0013](docs/adr/0013-player-portraits-from-leaguepedia.md)). Default on; `off` (also `false`, `0`, `no`) shows champion art on every card and makes the build skip the download. Read at startup: change it and restart, no code deploy. |
| `PORTRAIT_WITHHOLD` | no | Comma-separated canonical Leaguepedia pages (`players.leaguepedia_page`, for example `Caps,Upset`) whose portrait is never shown or downloaded: use it for a removal request received through the privacy contact. Read at startup. |
| `TEAM_LOGOS` | no | Kill switch of the team logos ([ADR 0014](docs/adr/0014-team-logos-from-leaguepedia.md)). Default on; `off` (also `false`, `0`, `no`) shows the acronym emblem instead and makes the build skip the download. Read at startup. |
| `TEAM_LOGO_WITHHOLD` | no | Comma-separated Leaguepedia team names (`teams.leaguepedia_name`, for example `G2 Esports,Fnatic`) whose logo is never shown or downloaded: use it for a removal request from a club. Read at startup. |
| `COMPETITION_LOGOS` | no | Kill switch of the competition logos ([ADR 0015](docs/adr/0015-competition-logos-from-leaguepedia.md)). Default on; `off` (also `false`, `0`, `no`) shows our own emblem instead and makes the build skip the download. Read at startup. |
| `COMPETITION_LOGO_WITHHOLD` | no | Comma-separated competition slugs (`lec`, `les`) whose logo is never shown or downloaded: use it for a removal request. Read at startup. |
| `IMAGE_BUNDLE_REPO` | for pictures in production | `owner/name` of the PRIVATE repository that holds the last good player photos, team logos and competition logos (see "Image bundle" below). Unset: the build only downloads from Leaguepedia. |
| `IMAGE_BUNDLE_TOKEN` | with `IMAGE_BUNDLE_REPO` | A read-only GitHub token for that repository only (fine-grained, "Contents: read"). Sent only to GitHub, never logged. Build-time only. |
| `IMAGE_BUNDLE_REF` | no | Branch or tag of the bundle (default `main`). |
| `TRUST_PROXY` | behind a proxy | Number of reverse-proxy hops whose `X-Forwarded-For` is trusted (`1` on Render), so per-IP rate limits see the client address. Unset: direct connections. |

A provider without both credentials is disabled and shown as unavailable; the app starts without any provider.

Sessions are server-side: the cookie holds a random id, the database only its hash; sign-out revokes it and account deletion removes every session of the user. Rate limits (per IP on `/auth/*`, per user on other POST requests and on account deletion) are proposals in `src/web/auth/limits.ts`; counters live in memory per instance.

Card art (each player's signature champion, [ADR 0010](docs/adr/0010-card-art-signature-champion.md) and [ADR 0012](docs/adr/0012-card-art-loading-screen.md)) comes from Riot's Data Dragon. `npm run assets:champions` downloads the latest square icons and a `manifest.json` into `public/champions/`, and the portrait loading-screen art of large card faces with its own `manifest.json` into `public/champions/loading/` (git-ignored build artifacts; a re-run for the same version downloads nothing). Deployment: the Render build command must be `npm ci && npm run assets:champions`, which needs network access to `ddragon.leagueoflegends.com` during the build.

Player portraits ([ADR 0013](docs/adr/0013-player-portraits-from-leaguepedia.md), the maintainer's informed decision; the images are not CC BY-SA and their rights belong to their owners): a step of `npm run assets:champions` (or `npm run assets:portraits` alone) reads the most recent headshot of each player rostered in a competition's latest two seasons (promotion and showmatch pages aside) from Leaguepedia's `PlayerImages` table (linked by the canonical player page, never by display name), asks the wiki for a 400 px thumbnail and saves it into the git-ignored `public/players/` with a `manifest.json` keyed by the page. It needs `DATABASE_URL` (the roster to look up) and network access to `lol.fandom.com` and its image host during the build, honors `PLAYER_PORTRAITS` and `PORTRAIT_WITHHOLD`, and never fails the build: without a portrait (no headshot, a download that failed, the kill switch, the withhold list) a card shows its champion art. A re-run keeps portraits whose source file did not change; delete `public/players/` to refresh them all. The footer credits "Player photos via Leaguepedia; rights belong to their owners." and the privacy policy tells professional players they can ask for their photo's removal through the contact address.

Team logos ([ADR 0014](docs/adr/0014-team-logos-from-leaguepedia.md), the maintainer's informed decision; the logos are trademarks of their owners): a step of `npm run assets:champions` (or `npm run assets:logos` alone) reads `Teams.Image` of the same rosters' teams (through `TeamRedirects`, so a renamed team gets its current logo) and saves 256 px thumbnails into the git-ignored `public/teams/`, under the same rules as the portraits (`DATABASE_URL`, `TEAM_LOGOS`, `TEAM_LOGO_WITHHOLD`, never fails the build). Without a logo a team keeps its acronym emblem. The footer credits "Team logos via Leaguepedia; trademarks of their owners."

Installable web app: every page names `public/manifest.webmanifest` (name, `start_url` `/`, `display: standalone`, theme `#14162f`) and our own icons in `public/icons/` (the header's gold "FC" coin; never a Riot or competition mark, ADR 0015), so browsers offer "Install app" / "Add to Home Screen". There is deliberately no service worker: browsers no longer require one to install, and without one no page (signed-in pages included) is ever cached on the device. `icon.svg` is the source; after changing it, regenerate the PNGs with ImageMagick 7 from the repository root:

```bash
R="-background none -density 384"; I=public/icons
magick $R $I/icon.svg -resize 512x512 -strip -depth 8 $I/icon-512.png
magick $R $I/icon.svg -resize 192x192 -strip -depth 8 $I/icon-192.png
magick -size 512x512 radial-gradient:'#2a2e5c'-'#14162f' \( $R $I/icon.svg -resize 320x320 \) -gravity center -composite -strip -depth 8 $I/icon-maskable-512.png
magick -size 180x180 radial-gradient:'#2a2e5c'-'#14162f' \( $R $I/icon.svg -resize 136x136 \) -gravity center -composite -strip -depth 8 $I/apple-touch-icon.png
```

Image bundle (amendment of ADR 0013, 0014 and 0015, 2026-12-08): Leaguepedia's image host answers automated downloads with a Cloudflare challenge, so a build may get no picture at all (the build says so and stops trying after a few). With `IMAGE_BUNDLE_REPO` and `IMAGE_BUNDLE_TOKEN` set, `npm run assets:champions` first restores the last good pictures from that private repository into `public/players/`, `public/teams/` and `public/competitions/` (only the kinds that are switched on, never a withheld key), and the Leaguepedia steps then keep them and only try to download what changed. The bundle repository holds the three folders `players/`, `teams/` and `competitions/`, each with its `manifest.json`, exactly as a local `npm run assets:champions` leaves them in `public/`. To refresh it, run the assets locally (where the image host lets you download) and replace those folders in the bundle repository with the ones from `public/`. It must stay private: the pictures are never committed to the public repository.

Competition logos ([ADR 0015](docs/adr/0015-competition-logos-from-leaguepedia.md)): the last step of `npm run assets:champions` (or `npm run assets:competition-logos` alone) saves the LEC and LES logos into the git-ignored `public/competitions/`; they only identify their competition (never our brand or icons, and the Riot Games mark is never used), fall back to our own emblem, and are credited "Competition logos via Leaguepedia; trademarks of their owners."

`ingest` is idempotent: re-running it for the same competition and season overwrites stored values with Leaguepedia's current data and records each run in `ingestion_runs`. Requests are throttled, so a season takes several minutes (about 7 for LES).

`items:generate` builds a competition's item definitions from an ingested season: it reads the stats in a read-only transaction, picks the goal thresholds per role, stat and tier with the scoring calibration ([docs/calibration/scoring-2026.md](docs/calibration/scoring-2026.md) §4: hit about 60 / 40 / 25 / 10% of weeks for green / blue / purple / gold), and replaces that competition + season's catalog. It is idempotent. A definition's threshold is part of its key, so a recalibration adds new definitions and deactivates the old ones; items users already own keep their goal.

In production, run it from GitHub Actions: **Actions > Item catalog > Run workflow** (`.github/workflows/items.yml`, manual only; competition `all`, season `2026`). It uses the same `DATABASE_URL` repository secret as the ingestion workflow, applies pending migrations first and never overlaps an ingestion.

## License

[GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later). If you run a modified version on a server, you must make its source code available to its users.

The cards are set in [Big Shoulders Display](https://github.com/xotypeco/big_shoulders) (Copyright 2019 The Big Shoulders Project Authors), self-hosted in `public/fonts/` as a subset (weights 600 to 900, Latin and Latin Extended-A) under the [SIL Open Font License 1.1](public/fonts/OFL.txt).

## Legal

Fantasy Carry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
