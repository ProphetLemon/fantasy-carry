# Round 7 — E5 collection (2026-12-08)

Two blind reviews of `aaa/e5` 0c74260 (`E5/players-first-screen@1400`, with the round-12 card), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E5-r7/pair-cebc3d.png`, ours = A, theirs = ref-07): **ours 6 (materials 7, lighting 6, typography 6, composition 6, polish 6, rarity 6) vs 2. Impressed: no.**
- **Head-to-head, r7 vs r6 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E5-r6r7/pair-b8ef8c.png`; r6 from `BASE-89a32c0`, r7 = A): **r6 better, slight.** Both scored 6. r6 led on materials (7 vs 6), rarity (7 vs 6) and polish (6 vs 5): "Keep the richer card faces (star dividers, foil, unified bottom rail)."

**Decision: r7 is NOT merged; `feat/aaa-visual` keeps r6.** r7 hid the divider star along with the sockets, which removed the tier mark from the card face. Round 6's "crammed foot" complaint was about the sockets, the copies chip and the corner glyph, not about the tier mark.

**Principle: the tier mark stays on the card face.** In tier sections the collection hides the sockets only (`--card-sockets: none`) and keeps the divider (`--card-divider` on).

Recurring defects for E5 r8 (both reviewers on r7; start from r7 and restore r6's faces):
1. **The "MOST COPIES" ribbon** is a saturated red that reads as a sale sticker, and it is clipped by the frame bevel. → A gold or ivory foil tab inside the frame, or a folded banner tail that wraps the frame edge; no saturated red.
2. **The featured card's copies plate floats below the card** and breaks its silhouette. → Build the copy count into the card's bottom rail; the featured card ends exactly on the second row's baseline.
3. **The copies badges on the small cards are tiny tabs** that look clipped across the bottom stroke. → One notch cut into the frame with a matching radius and a numeral of at least 11 px.
4. **The upgrade tile.** The ghost silhouette reads as a missing asset, and its "3 ready" conflicts with the header's "Ready to raise 12". → Show the actual next card ghosted with a gold-glow preview, the tier's count labelled to match the header (the header shows the total, the tile the tier), and a full-width primary Raise button.
5. **The first screen ends on a ragged cut** through the next tier's header. → End on a clean break: the full header of the next tier plus the tops of its cards, or a fade with a scroll cue.
6. **The filter bar.** Wide equal cells with tiny glyphs (r6), or segments packed left with dead space (r7). → Content-sized segmented tabs with larger glyphs, the container fitting its content.
7. **Foil and light.** Mask the foil to the frame and plate, never across the portrait (r6's featured card). Add contact shadows under the cards and a warm radial falloff behind the Gold section.
8. **Raise state** (vs-SuperFantasy reviewer): raisable cards (×2 or more) get a visible state, such as a brighter rim or a stacked-card offset, so the gold wall is not wallpaper.

Card scope (E1 r13): the small cards' team line is ~6–7 px and illegible; long names fill the plate edge to edge ("SKEWMOND" truncates with the divider off, already routed).

Reviewer's AAA direction (head-to-head, on r6): "Merge every attached badge and plate (ribbon, copies-held pill, copy tabs) into the card frame so each card reads as one machined object. Add rarity signals on the card face (tier glyph, foil sweep on gold) and turn the upgrade slot into a glowing preview of the actual card with a strong primary button."
