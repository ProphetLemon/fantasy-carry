# Round 5 — E5 collection (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E5-r5/pair-c2cd0d.png` (ours = B: `E5/players-first-screen@1400` from `aaa/e5` b71ff69; theirs = A: ref-07). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 6 (materials 7, lighting 6, typography 6, composition 6, polish 6, rarity 7) vs SuperFantasy 3. Impressed: no.** (r0 2–5, r1–r4 6–3/6–2.)

Our-side defects (reviewer's words, most important first):
1. The gold tier is visually saturated: twelve identical gold frames, each with a crown and a "12" badge inside a section whose header already says GOLD 12. → Inside a tier section, hide the per-card crown and the repeated cost/level badge; reserve shimmer for the featured card and duplicates. *(Needs a card hook like `--card-club: none`: ask the E1 designer for `--card-crown` and `--card-cost` switches the collection can set.)*
2. Team names and the ×1/×2 pills are close to illegible at grid size; condensed caps get cramped. → A minimum of about 11–12 px, more tracking, or a larger team emblem instead of the text. *(Mostly card scope.)*
3. Three filter rows in three visual languages (tabs, the role bar, the gold-bordered "READY TO RAISE" pill). → One segmented-control style (use E0's `.segmented`); "Ready to raise" a clear primary button that reads as an action.
4. Grid flow: the second gold row ends one card short beside the hero, leaving a dead hole above the purple section; purple is cropped mid-portrait. → Rows fill completely (or the hero in its own column at matching height); end the first screen on a clean section boundary or a deliberate faded peek.
5. The featured DAGLAS card and the GOLD header compete; the header plate is crowded and the "Most copies" pill overlaps both the header and the card's crown. → A single-line header with a clear gap; "Most copies" as a ribbon on the card itself.
6. Lighting is an even yellow outer glow per card; the textured purple background is busy. → One top-left specular sweep on gold bevels, a soft contact shadow under each card, background texture calmed by 30–40%.
7. Top bar thin and generic. *(E0 scope, now in its own round.)*
8. Empty sockets and the double-arrow ornaments repeat on every card and add noise at small size. → Drop the ornaments below a card size; sockets only when relevant. *(Card scope: container-size rules in card.css.)*

Reviewer's AAA direction for ours: "Make the gold tier feel valuable through restraint. Remove the repeated crowns and level badges, add one directional key light and specular sweep across every frame, enforce a minimum text size with one unified filter or toolbar language, and fix the grid flow so rows fill completely and the first screen ends on a deliberate section break."
