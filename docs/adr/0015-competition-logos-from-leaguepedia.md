# 0015. Competition logos (LEC, LES, LGC Rising) from Leaguepedia (maintainer's informed decision)

- Status: Accepted (amends [0014](0014-team-logos-from-leaguepedia.md), which kept competition logos out)
- Date: 2026-12-07

## Context

While the menus and global UI shell became their own AAA element (E0), the maintainer wrote: **"logos de riot no, pero los de LEC y LES, sí. acepto los riesgos"**. Checked and presented before deciding:

- The LEC (LoL EMEA Championship) is a Riot Games competition, so its logo is a Riot trademark. Riot's Legal Jibber Jabber §5 (riotgames.com/en/legal) says: "Unless you have a written license agreement with us, you may not use any of our logos or trademarks anywhere in your Project". The same policy says Riot "can still shut down any Project at any time".
- Riot's developer General Policies (developer.riotgames.com/policies/general, last updated 2025-05-29) limit Riot logos from the Press Kit to cases "inevitable to serve the core value of the product". They also require that "any new features or changes to a product must be audited". Our product (App ID 917712) is pending review.
- Since 2026 the LES (Liga Española de League of Legends) has been operated by Lastlap with Cabal Esports, with its own identity designed by Utopicum. Its logo is a third-party trademark, not Riot's, the same case as the team logos in ADR 0014.
- Leaguepedia lists both leagues in its `Leagues` table (`LEC`, `LES`). The logo files and their licence templates are identified by the fetch pipeline and recorded in its report.

The maintainer chose (question tool, verbatim): **"LEC y LES"**. The other options were "Solo LES (Recommended)" and "Ninguno". That option's stated consequence: Riot may reject or revoke the product, or ask for the logo's removal or the project's shutdown.

## Decision

- The LEC and LES logos identify **their competition only**: the competition selector or switcher, the competitions page and competition headers.
- They are **never** combined with or placed inside our brand lockup, the favicon or app icons, or the project's name, domain or accounts. The Riot Games corporate mark is never used.
- Source: the competition's Leaguepedia logo files. They are fetched as API thumbnails at build time into a git-ignored folder and served from our own origin (CSP unchanged), never committed. This reuses the shared download module (`src/assets/wiki-images.ts`) and the ADR 0014 pipeline pattern.
- Fallback: our own typographic competition emblem when a logo is missing, withheld or switched off.
- Safeguards as in ADR 0013/0014:
  - kill switch `COMPETITION_LOGOS=off`;
  - per-competition withhold list `COMPETITION_LOGO_WITHHOLD`;
  - credit "Competition logos via Leaguepedia; trademarks of their owners." (en/es);
  - removal requests through the privacy contact.

## Consequences

- Risk accepted by the maintainer:
  - Riot may refuse or revoke the product (App ID 917712), require the LEC logo's removal or ask for the project's shutdown under the Legal Jibber Jabber;
  - claims or takedown requests from the LES operator.
- The kill switch and the withhold list turn removal into a configuration change.
- The Riot legal notice (README and footer) stays intact.
- Build downloads two small images; card-art budget rules apply (lazy, cached, from our origin).

## Alternatives considered

- Only the LES logo, no Riot marks (recommended at the time).
- Keep our own typographic emblems for both competitions (the previous rule).

## Amendment (2026-12-08)

The logos are restored at build time from a private image bundle when Leaguepedia's image host refuses automated downloads, under the same safeguards (switches, withhold lists, never in the public repository): see the amendment of [ADR 0013](0013-player-portraits-from-leaguepedia.md).

## Amendment (2026-12-11)

The maintainer asked, verbatim: **"pon el icono del lgc rising"**. The LGC Rising logo (`LGC 2025 Rising.png`, the
`image` of its 2026 tournament infoboxes) is added to the same pipeline under the same safeguards as the LEC's and the
LES's (`COMPETITION_LOGOS`, `COMPETITION_LOGO_WITHHOLD`, credit, our typographic emblem as fallback), only to identify
that competition and never in our brand. The legal risk is the one already accepted above, now extended to this third
competition by the maintainer's informed request.
