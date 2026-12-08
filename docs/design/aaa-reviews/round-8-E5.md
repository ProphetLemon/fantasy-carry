# Round 8 — E5 collection (2026-12-08)

Two blind reviews of `aaa/e5` 6f1d79b (`E5/players-first-screen@1400`, with the round-13 card and the E0 r7 shell), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E5-r8/pair-07b06d.png`, ours = A, theirs = ref-07): **ours 6 (materials 7, lighting 6, typography 6, composition 6, polish 6, rarity 6) vs 2, overwhelming. Impressed: no.**
- **Head-to-head, r8 vs r6 under the same shell and card** (`~/lol-fantasy-aaa/blind/H2H-E5-r6r8/pair-507f8f.png`; r6 from `BASE-a4ef099`, r8 = B): **r8 7 vs r6 5, clear** (materials 7, lighting 7, composition 7, rarity 7). "The structure is right. What remains is finish." r8 replaces r6 on `feat/aaa-visual`.

The fix that won it: the tier divider stays on, so the tier mark is on the card face, and only the sockets are hidden (the round-7 principle). The tile's Raise is outlined, so the header's "Ready to raise" is the single filled gold call to action.

Recurring defects for E5 r9 (both reviewers, most important first):
1. **The small cards' bottom text is unreadable.** Team names and the ×1/×2 chips are about 6–7 px and overlap the frame's bottom bevel, yet copies are what matters most on this screen. → The copies count as a larger numeric badge on a frame corner, in the cost numeral's condensed face. The team line at ≥ 10 px or hidden (`--card-team: none`), since the round-14 card carries the club mark on the frame.
2. **The "MOST COPIES" ribbon sits on the player's chest.** → A banner along the frame's top edge, or a tab built into the frame with clear space on both sides; a gentle foil sweep.
3. **The upgrade tile reads as a locked or broken card**: a dimmed portrait, a count box and a button stacked in one slot. → A distinct upgrade object: a stacked-card silhouette, a radial progress ring for "3 of 12", a clean outlined button, its glow clipped inside the gutter.
4. **The gold wall.** Twelve identical bright gold cards about 6 px apart have no resting point (vs SuperFantasy), while the nameplates read as "yellow", not metal (head-to-head). → **Principle: satin metal in the grid, full specular foil on the featured and the focused card.** Grid frames a step dimmer with a real bevel line, gutters 12–16 px, a soft cast shadow under each card. The featured card's bloom is clipped so it never crosses the gutter.
5. **The end of the first screen** still reads as a cut-off: a half-visible ghost row and a chevron overlapping the frame. → A gradient fade mask with a peek of the purple cards above the fold, and a gently bobbing chevron; or tighten the header and filters so the purple tops show.
6. **The section header meter** is still a hairline for one reviewer. → A thicker bevelled track with a tier-coloured fill and an end cap; the count and the cost grouped next to the title.
7. **The header summary.** The outlined "60 cards, 15 of 15 items" pill is weak, and the two header bars hold ~14 elements at similar weight. → A dark-metal plate with a gold inner stroke for the summary; the gem counts in one recessed tray. The header bars themselves are E0 scope.

Card scope: the featured DAGLAS portrait sits on a washed-out near-white ground, which the round-14 card's tier backdrops address.

Reviewer's AAA direction (vs SuperFantasy): "Calm the gold. Reserve full specular gold and a foil sweep for the featured card and the focused card, and dim the grid frames to a satin metal with real cast shadows and wider gutters. Make the copies count and the upgrade state large, readable badges instead of 6px chips. Redesign the raise tile as a distinct upgrade object. Light the scene with a vignette and a light source behind the hero card, so the screen has a focal point and a sense of depth instead of an even gold wall."
