# 0011. Visual direction A: "Noche de draft"

- Status: Accepted (confirmed by the maintainer on 2026-12-04: "me mola el A")
- Date: 2026-12-04

## Context

The alpha UI was a sober, accessible base without identity ("ahora se ve bastante simple"). A design document (artifact "Fantasy Carry — visual proposal", revision 3) proposed two directions with tokens, every screen and state, and a side-by-side comparison with the same data and champion art:

- **A "Noche de draft"**: dark indigo stage, chalk-like type, cut-corner cards, a single coral signal reserved for the lock and urgent states. All five tier hues stay vivid and pass 4.5:1 as text on the dark stage; strongest esports feel; frames the Data Dragon champion art well.
- **B "Álbum"**: light sticker-album look. Better readability outdoors and less effort to build; tiers read less vividly.

## Decision

Adopt **A "Noche de draft"** for the whole app: design tokens (palette, type scale, spacing, radius, elevation), the card component (five tiers distinguishable without color: label + frame pattern + icon; champion art per ADR 0010; coach card with team title and head coach / staff subtitle), the lineup board with card-list pickers instead of native selects, and the rest of the screens as drawn in the design document.

## Consequences

Positive:

- A distinct identity for the alpha (2027-01-15) and a component set M3 reuses (collection, packs, items).
- Card-list pickers show champion art and the coach subtitle before saving (removes the native `<select>` limitation noted in the champion-art and coach-card features).

Negative:

- Dark themes lose some readability in direct sunlight (B's strength); mitigated with AA+ contrast and large type.
- Cut-corner frames clip focus outlines; cards need an unclipped focus wrapper (decided in the design document).
- More CSS and some JS for card-list pickers; must respect the CSP (external CSS/JS only) and the performance budget (NFR-PERF-3).

## Alternatives considered

- **B "Álbum"**: kept in the design document for reference; not implemented.
