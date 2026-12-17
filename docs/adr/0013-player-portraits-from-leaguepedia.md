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

## Amendment (2026-12-08): the image bundle

Leaguepedia's image host started answering every automated download with a Cloudflare challenge (`HTTP 403`, `cf-mitigated: challenge`), from Render's build machines and from the maintainer's own connection alike; the API still answers. The production build then got no picture at all (`Player portraits ready: 0 of 135 players (… 124 failed …)`), and the same for team and competition logos. Passing the challenge (simulating a browser) would circumvent a third party's bot protection, so it is not done.

The maintainer chose (question tool, 2026-12-08): **"Repo privado"**. The last good pictures, downloaded when the host still allowed it, are kept in a **private** repository and restored at build time:

- `IMAGE_BUNDLE_REPO` (owner/name) and a read-only `IMAGE_BUNDLE_TOKEN` (fine-grained, that repository only, "Contents: read"); the token is sent only to GitHub and never logged.
- The build restores the bundle into the git-ignored `public/players/`, `public/teams/` and `public/competitions/` before the Leaguepedia steps, which keep what did not change and only try to download the rest; the pictures are still served from our own origin.
- Kill switches and withhold lists apply to the restore too: a switched-off kind or a withheld key is never copied, so a removal request is honoured with the same configuration change as before.
- The pictures are still never committed to the public repository; the bundle repository must stay private.
- When the image host challenges the first pictures in a row, the build stops trying and says so, instead of spending minutes on retries.

This amendment applies equally to the team logos (ADR 0014) and the competition logos (ADR 0015).

## Amendment (2026-12-17): head coach portraits

On 2026-12-17 the maintainer asked (verbatim): "para el slot de equipo o entrenador no se podria poner la foto del entrenador?".

- The coach card shows the **head coach's** Leaguepedia portrait as its art, framed like a player's, when the head coach is known (the card subtitle is the head-coach kind), a portrait exists for their canonical page, portraits are on and the coach is not withheld. This supersedes "coaches keep the team crest" in the Decision above for that case only.
- Every safeguard above applies unchanged: the `PLAYER_PORTRAITS` kill switch, the `PORTRAIT_WITHHOLD` list, the credit, build-time download into the git-ignored folder served from our own origin, never committed, and the private image bundle restore.
- Only the head coach's portrait is shown: with a staff-list subtitle, no head coach, or no portrait, the card shows exactly what it showed before (team logo, else the acronym emblem).
- The portrait download now includes Coach roster roles (`scripts/fetch-player-portraits.ts`), so head coaches of each competition's latest two seasons are in the manifest like players; a missing or forbidden portrait falls back as before.
- The risk accepted in 2026-12-07 now covers head coaches' likenesses on the same terms.
