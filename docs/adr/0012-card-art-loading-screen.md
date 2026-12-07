# 0012. Card art: loading-screen art on large card faces

- Status: Proposed (amends [0010](0010-card-art-signature-champion.md); Riot's review of the registered product, App ID 917712, is pending)
- Date: 2026-12-07

## Context

ADR 0010 limits card art to the 120 px square champion icons of Data Dragon. The blind review of the card against the quality bar (`docs/design/aaa-reviews/round-0.md`, E1 defect 5) found that the art must lead the card: full-bleed across the upper part of the face, fading into the name plate. A 120 px square cannot do that: on a 170 px wide card at a device pixel ratio of 2 or 3 it would be enlarged three to four times.

Data Dragon also publishes each champion's loading-screen art (`cdn/img/champion/loading/<Id>_0.jpg`, 308 × 560 px, portrait, 30 to 60 KB, base skin only). It is the same asset source Riot offers to developers, with the same conditions as the icons. The rules that made 0010 safe do not change: no player photos, no team logos, nothing fetched from Riot at run time.

## Decision

- Large card faces (collection, lineup board, packs, tier-up) show the signature champion's **loading-screen art** (base skin, `_0`). Small faces (the open picker rows, the result rows) keep the square icon.
- `npm run assets:champions` downloads both: the icons as before, and the loading-screen art into `public/champions/loading/` with its own `manifest.json`, which lists only the champions whose file is present. Both are git-ignored build artifacts, served from our own origin, cached for one year (URLs carry `?v=<Data Dragon version>`) and lazy-loaded. The CSP is unchanged (`img-src 'self'`).
- A card whose champion is not in that manifest shows the square icon, and a card without any art shows its role glyph (0010). The card face carries both images; only the one that is drawn is downloaded, because both are lazy.
- One line turns the loading-screen art off everywhere: `LOADING_SCREEN_ART` in `src/web/pages/art.ts`. Deleting `public/champions/loading/manifest.json` has the same effect without a deploy of new code.
- The signature-champion rule of 0010 (most played in the current season, then the previous one) is unchanged.

## Consequences

Positive:

- The art leads the card at every size without enlarging a small icon.
- Still one asset source, one pipeline, our own origin, no new dependency.

Negative:

- More weight per card (about 45 KB instead of 28 KB) and about 8 MB more in the build output. NFR-PERF-3 keeps card art outside the 200 KB first-visit budget, lazy and cached for a year; a collection page loads its art as it is scrolled.
- The build downloads 173 more files from Data Dragon. A file that cannot be downloaded is left out of the manifest and the card falls back to the icon; the build does not fail for it.
- The art is wider use of Riot's assets than 0010 confirmed. If Riot's review asks for it, set `LOADING_SCREEN_ART` to false.

## Alternatives considered

- **Enlarge the square icon:** rejected, visibly blurred at the size the design needs.
- **Splash art (`cdn/img/champion/splash/`, 1215 × 717):** landscape and about 200 KB each; too heavy for a grid of cards and the wrong shape for a portrait card.
- **Skins other than the base skin:** rejected; the base skin is the neutral, stable choice and keeps one file per champion.
