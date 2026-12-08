# Round 3 — E8 week results (2026-12-08)

Blind composite `~/lol-fantasy-aaa/blind/E8-r3/pair-b2d7e0.png` (ours = B: `E8/final-first-screen@1400` from `aaa/e8` 2520142; theirs = A: ref-10). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 6 (materials 5, lighting 5, typography 6, composition 7, polish 6, rarity 5) vs SuperFantasy 2. Impressed: no.** This is down from r2's 7 (materials 7, lighting 6). E0 r4 also dropped, so before choosing which version to keep, the parent runs a blind head-to-head of our r2 against our r3 (`docs/design/aaa-reviews/h2h-E8-r2-r3.md`).

Our-side defects (reviewer's words, most important first):
1. The hero total is a gold gradient numeral on a flat navy box with no material: "the gold reads as a text fill, not as metal". → A specular band and a darker bottom edge on the numerals, a faint radial glow behind them, an inner shadow and a top-edge highlight on the panel, a fine metallic frame instead of the 1 px gold stroke.
2. Rarity and value are absent from the slot list: one navy fill and one thin bar per row; only the MVP has gold; the coach row looks like the players. → The portrait ring and value box tinted by the card's tier, a foil sheen or lit edge on the MVP row, a distinct material and divider for the coach row.
3. Thin uniform bars with no scale context (38.2 and 34.0 look equally full); the track runs into the value box. → Bars scaled to a visible maximum (the week's best), slightly thicker, a gradient ending in a bright cap, 12–16 px before the value box.
4. The week rail reads as six flat cells; locked weeks differ by a small lock; the selected week is just a gold outline. → A raised selected cell (lit top edge, fill shift, a pointer tying it to the hero), a frosted or striped material for future weeks.
5. The rank panel is crowded (4TH / OF 20, 562.3, the UP 2 pill, a tiny sparkline with 8 px labels). → More room for the rank numeral and one secondary stat; an enlarged, readable sparkline, or a 6-dot week strip.
6. Too many small all-caps labels in one condensed face. → Drop redundant labels ("TOTAL"); team names in sentence-case small text; tracked caps for at most two levels.
7. The footer packs the lock warning, a date, fine print and the CTA into one thin strip; "SET YOUR LINEUP" is a flat yellow block. → The CTA in the hero's metallic gold (gradient, highlight edge, drop shadow); the provisional fine print under the hero score.
8. Insets: the BEST SLOT pill crowds the hero's bottom stroke; the FINAL POINTS badge overlaps the frame corner; role glyphs slightly off-centre. → Consistent 12 px insets; optically centred glyphs.

Reviewer's AAA direction for ours: "The structure is already right: week rail, hero total, rank and slot breakdown. What it lacks is material and lighting. Make the hero total read as cast metal on a lit, beveled plate. Tie row materials to card rarity so the MVP and higher tiers glow or shimmer. Give the selected week a physical raised state connected to the hero, and trim the many small caps labels so that three levels of hierarchy carry the screen."

Open follow-ups: role glyphs drawn in `results.eta` differ from the shared set in `icons.eta` (use one set); on the Spanish page the week labels read "Week 4" because they come from the data (an i18n defect to check across pages).
