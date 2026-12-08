# 0014. Team logos from Leaguepedia (maintainer's informed decision)

- Status: Accepted (amends [0013](0013-player-portraits-from-leaguepedia.md), which kept standalone team logos out; supersedes the team-emblem-only rule of the coach card)
- Date: 2026-12-07

## Context

While reviewing AAA captures the maintainer asked: "para los equipos saca los logos". Checked and presented before deciding:

- Team logos are registered trademarks of each club; Riot's Legal Jibber Jabber §4 requires the owner's permission for third-party IP.
- Leaguepedia logo files (`Teams.Image`, e.g. `G2 Esportslogo profile.png`, `Movistar KOIlogo square.png`, `Team Hereticslogo square.png`) declare no licence template on their file pages.
- On 2026-12-04 the maintainer had chosen original acronym emblems instead of logos; ADR 0013 kept standalone logos out.

The maintainer chose (question tool, verbatim): **"Usar los logos, asumo el riesgo"**.

## Decision

- Coach cards and team references use the team's Leaguepedia logo (`Teams.Image`, by the team's Leaguepedia name), fetched as API thumbnails at build time into a git-ignored folder and served from our own origin (CSP unchanged); never committed.
- Fallback: the original acronym emblem (current coach card) when a team has no logo or it is withheld.
- Safeguards as in ADR 0013: kill switch (`TEAM_LOGOS=off`), per-team withhold list (`TEAM_LOGO_WITHHOLD`), credit ("Team logos via Leaguepedia; trademarks of their owners." en/es), removal requests through the privacy contact.
- Riot and competition (LEC/LES) logos stay out: the competition emblems remain our own. *(Amended by [ADR 0015](0015-competition-logos-from-leaguepedia.md): LEC and LES logos identify their competition; the Riot Games mark stays out.)*

## Consequences

- Legal risk accepted by the maintainer: claims or takedown requests by clubs, and a possible effect on Riot's product review (App ID 917712). The kill switch makes a takedown a configuration change.
- Build downloads a few dozen small images more; card-art budget rules apply (excluded from NFR-PERF-3, lazy, cached).

## Alternatives considered

- Keep the original acronym emblems (recommended at the time; already scoring well in the blind reviews).

## Amendment (2026-12-08)

The logos are restored at build time from a private image bundle when Leaguepedia's image host refuses automated downloads, under the same safeguards (switches, withhold lists, never in the public repository): see the amendment of [ADR 0013](0013-player-portraits-from-leaguepedia.md).
