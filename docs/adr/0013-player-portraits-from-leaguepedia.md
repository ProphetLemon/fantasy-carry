# 0013. Player card art: Leaguepedia player portraits (maintainer's informed decision)

- Status: Accepted (supersedes the "no player photos" part of [0010](0010-card-art-signature-champion.md); [0012](0012-card-art-loading-screen.md) art stays as the fallback)
- Date: 2026-12-07

## Context

The AAA visual goal (odd/tasks/aaa-visual.md) benchmarks the cards against LVP SuperFantasy, whose cards show player photos. On 2026-12-07 the maintainer asked: "Haz una cosa, usa los retratos de los jugadores de leaguepedia para las cartas".

Before deciding, the risks were checked and presented:

- **Licence.** Leaguepedia `PlayerImages` files carry `{{Copyright fairuse}}` (verified on `FNC Caps Summer 2017.png`, `FNC Caps 2017 Spring.png`, `Caps.jpg`), not CC BY-SA like the data. EU/Spanish law has no general fair-use exception.
- **Image rights.** A real person's likeness on a collectible card normally needs that person's consent (in Spain, Ley Orgánica 1/1982).
- **Logos.** Photos show team jerseys with team and sponsor logos (third-party IP; Riot's Legal Jibber Jabber §4).
- **Riot review.** The product is under Riot's Developer Portal review (App ID 917712); unlicensed photos are a plausible reason to reject it.
- SuperFantasy could show photos because it was an official product licensed by Riot and LVP; this project is not.

The maintainer chose (question tool, verbatim): **"Usarlas igual, asumo el riesgo"**.

## Decision

- A player card shows the player's most recent Leaguepedia portrait (`PlayerImages`, linked by the canonical player page, never by display name).
- Images are fetched as Leaguepedia API thumbnails at card size, downloaded at build time into a git-ignored folder and served from our own origin (CSP unchanged); they are never committed to the public repository.
- When a player has no portrait (or it is withheld), the card falls back to the champion art of ADR 0010/0012.
- Safeguards: a configuration kill switch that turns all portraits off without a deploy of new code; a per-player withhold list for removal requests (privacy contact); the source and licence of each portrait are credited ("Photo via Leaguepedia; rights belong to their owners"); coaches keep the team crest; no other photos and no logos are added as standalone images.

## Consequences

- Legal risk accepted by the maintainer: takedown or claims (Riot, teams, players, photographers) and a possible rejection of the Riot product review. The kill switch and withhold list make a takedown a configuration change.
- Card art weight grows (thumbnails, lazy, cached); still excluded from the NFR-PERF-3 page budget.
- New roster players get a portrait on the next build; until then they show champion art.

## Alternatives considered

- Keep champion art only (recommended at the time; the blind reviewer already preferred our champion-art card 6 to 3).
- Photos only with written permission (licence from Riot/LEC or photographers, consent of players and teams).
