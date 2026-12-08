# Round 9 — E3 items (2026-12-08)

Two blind reviews of `aaa/e3` 283abf3 (`E3/inventory-top-row@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E3-r9/pair-7d8b1b.png`, ours = B, theirs = ref-09 top row): **ours 7 (materials 7, lighting 7, typography 7, composition 8, polish 7, rarity 7) vs 5. Impressed: no.** E3's best score so far (r8 was 6–4). "The information architecture is already strong."
- **Head-to-head, r9 vs r8** (`~/lol-fantasy-aaa/blind/H2H-E3-r8r9/pair-9e0c2f.png`; r8 re-captured from `feat/aaa-visual` cb60ac4 in `aaa-base`, r9 = B): **r9 7 vs r8 6, clear.** "Keep the strong frames, coin and badge." r9 replaces r8 on `feat/aaa-visual`.

The numbered cost coin fixed the cost mark, which no reviewer had understood in four rounds.

Recurring defects for E3 r10 (both reviewers, most important first):
1. **The equipped state reads as hover.** The white outer halo bleeds into the gutters and fuses neighbouring cards, and the solid white check disc is the brightest shape on the card. → A tight rim light in the tier colour inside the frame, plus a small check seal in the tier metal at footer-text height. Clean gutters.
2. **The points badge fights the frame.** A hard rectangle jammed against the cut corner collides with the emblem's rays, and "PTS" is cramped. → A notched tab that follows the frame geometry, a hard drop shadow, the emblem pushed down 4–6 px, and more tracking and leading for "PTS".
3. **The emblems.** Purple emblems on violet rays lose their silhouette; the vs-SuperFantasy reviewer also calls the glyphs "generic". The maintainer's SVG-only decision stands, so we fix the staging. → A dark recessed medallion behind each emblem with a cast shadow and a stronger rim highlight, so the emblem pops off the rays.
4. **Goal title.** The small caps are thin at this size, and the flanking rules change length with the title (stubs on "Damage to Champions", dominant on "Kills"). → A fixed-width title slot, rules of one constant length, bold small caps.
5. **Goal plate.** The "≥" still floats below the digits for one reviewer, "/ GAME" is tiny, and five-digit thresholds crowd the plate. → "≥" aligned to cap height, "/ GAME" at about 60% with optical baseline alignment, and a maximum size for the threshold.
6. **The cost coin's "COST" label is microscopic.** → Drop the visible label (keep the accessible name) or make it 2 px larger; give the coin a struck metal edge.
7. **Tier surfaces.** Gold: a specular sweep on the frame and a subtle foil grain on the face. Purple: a surface of its own (for example a fine holographic noise), not only the colour.
8. **Footer padding.** The ✓ EQUIPPED / ○ AVAILABLE · 25d footer sits tight against the bottom stroke. → Match the top inset; the timer at the state label's cap height.

Reviewer's AAA direction (head-to-head, on r9): "Keep the strong frames, coin and badge, but replace the white bleeding halo and white check disc with an in-frame tier-metal rim light and a small socket-lock mark. Seat every emblem in a recessed medallion so it pops off the rays, especially on purple. Add a specular sweep on the gold frame and a subtle foil grain on the gold card face, so the top tier feels collectible rather than just brighter."
