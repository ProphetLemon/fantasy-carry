# 0010. Card art: the player's signature champion from Data Dragon

- Status: Accepted (confirmed by the maintainer on 2026-12-04: "dale")
- Date: 2026-12-04

## Context

The maintainer wants player cards to show an image ("me falta que se vean con fotos de los jugadores de las cartas"). Player photos were checked on 2026-12-04:

- Leaguepedia headshots (table `PlayerImages`, e.g. `File:GSNS Alvaro 2022 Split 1.png`) carry the license template `{{Copyright fairuse}}`: they are copyrighted by teams, leagues or Riot and hosted under a US fair-use claim, not under Leaguepedia's CC BY-SA data license. That claim does not transfer to us, and the EU has no fair-use doctrine.
- A person's face is personal data (GDPR) and protected by image rights.
- Official headshots show team jerseys with logos, which the project rules forbid (`docs/game-design.md` §1).

Riot's developer policy lists Data Dragon among the assets developers may use in their products. Data Dragon (version 16.23.1 on 2026-12-04, 173 champions) publishes `champion.json`, which maps each champion's display name to its image (`Wukong` → `MonkeyKing.png`, `Kai'Sa` → `Kaisa.png`), and 120 px square icons of about 28 KB. All 136 distinct champion names in our 2026 data match Data Dragon names exactly.

## Decision

- A player card shows the player's **signature champion**: the champion they played most in the competition's current season (ties broken by the most recent game). Without games in the current season, use the previous season; without any games, show the role glyph.
- Images come only from Data Dragon. A script downloads the square icons of the latest version into `public/champions/` at build time; they are served from our own origin (CSP `img-src 'self'` unchanged), lazy-loaded and cached for one year. The images are not committed to git.
- Player photos are not used. Real photos may come later only with written permission from the rights holders (league or teams).

## Consequences

Positive:

- Card art with a strong League of Legends feel, from an asset source Riot offers to developers.
- Data-driven: the card changes when a player's most-played champion changes.
- No personal images, no team logos.

Negative:

- The Render build command must also run the asset script (network access to Data Dragon during the build).
- Images add weight: NFR-PERF-3 is amended to exclude lazy-loaded, long-cached card art from the 200 KB first-visit budget.
- Riot's developer policy applies (legal notice, registration in the Riot Developer Portal before public launch, already planned).

## Alternatives considered

- **Leaguepedia headshots:** rejected (copyright, image rights, team logos).
- **Original illustrated avatars:** safe but abstract; kept as the fallback role glyph.
- **Photos with permission from leagues or teams:** possible future improvement; slow and uncertain.
