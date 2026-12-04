# 0008. License: AGPL-3.0-or-later

- Status: Accepted
- Date: 2026-12-04

## Context

Fantasy Carry is a non-profit fan project. The user chose the AGPL for the code (`docs/game-design.md` §1). Game data is licensed separately under CC BY-SA from Leaguepedia (ADR 0005).

## Decision

- The code is licensed under **AGPL-3.0-or-later**. `package.json` declares `"license": "AGPL-3.0-or-later"`.
- Anyone who runs a modified version on a server must publish that version's source.
- Derived data the project publishes is shared under CC BY-SA, with attribution.
- The Riot legal notice stays in the README, verbatim (game-design §1).

## Consequences

Positive:

- A closed or paid fork of a hosted modified version must publish its source, which protects the non-profit intent.
- Clear rules for contributors: their changes stay open when hosted.

Negative:

- Some companies and contributors avoid AGPL code, so the contributor pool may be smaller.
- Anyone hosting a modified copy carries a source-publication duty, which the project cannot enforce on its own.
- Two licences apply (code and data), so contributors must check which one governs their files.

## Alternatives considered

- **MIT or Apache-2.0:** permissive, but allows closed hosted forks. Not chosen.
- **GPL-3.0:** copyleft without the network clause, so hosted modifications would not need to be published.
