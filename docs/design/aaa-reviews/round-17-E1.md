# Round 17 — E1 card (2026-12-08)

Two blind reviews of `aaa/e1-r17` 94cc693 (`E1/tier-ladder@1400`, started from the shipped r15), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E1-r17/pair-6ed2bb.png`, ours = B, theirs = ref-07 top row): **ours 7 (materials 7, lighting 6, typography 6, composition 7, polish 7, rarity 8) vs 2, overwhelming. Impressed: no.**
- **Head-to-head, r17 vs r15** (`~/lol-fantasy-aaa/blind/H2H-E1-r15r17/pair-0ef41b.png`; r15 from `BASE-3850106`, r17 = B): **r17 better, slight** (materials 7, typography 7, composition 7, rarity 7 vs all 6). "Keep its tier-tinted lettering and framed team plates." r17 replaces r15 on `feat/aaa-visual`, and brings the `--card-portrait-scale` switch and the dark steel coach frame (requested by E2).

Starting from the shipped version and porting only what was needed avoided r16's regressions.

Recurring defects for E1 r18 (both reviewers, most important first):
1. **Portrait lighting.** The faces are a little dark behind a heavy vignette and exposure differs from card to card (BROKENBLADE warm and dark, DAGLAS bright); the cut-outs don't pick up the scene light. → One key-and-fill grade for every portrait, a warmer key on the face, a tier-coloured rim on hair and shoulders, a lighter vignette.
2. **The socket housing** hangs under the bottom edge as a flat dark slab that breaks the silhouette (head-to-head); the pip tab is cramped, or over-wide for a single pip (vs SuperFantasy). → Carved into the frame metal with the tier bevel and sized to its contents, each socket a jewel mount with a lit rim, in the tier colour when filled.
3. **The legendary is not a different class.** The crown is small and thin and the gold frame has no signature finish; purple and blue differ mostly by hue (the frame silhouette is still the same on every tier). → A crown integrated into the top rail with gem inlays. A holographic or foil shimmer on the purple and gold faces and stronger filigree on gold, plus a silhouette accent per tier: corner filigree on epic, raised relief on legendary.
4. **The cost badge** changes scale and bevel slightly by tier, and "12" is still cramped. → One badge size and stroke on every tier; tighter two-digit kerning or a slightly larger badge for two digits.
5. **The divider.** The dashed blades alias into a dotted texture at card scale, and the gem (the main rarity glyph) is small and low-contrast. → Solid tapered blades with a gradient; the gem ~1.5× larger, glossy with a specular, the tier colour repeated in the plate's top bevel.
6. **The role badge** still sits at the eyebrow line on narrow crops (SUPA, CAPS). → Lower it into the frame rail, or into the name-plate divider.
7. **Name fitting** (vs SuperFantasy): BROKENBLADE fills the plate while SUPA floats. → A fixed optical width with letter-spacing compensation; 8–10% side padding in the team plates.

Reviewer's AAA direction (head-to-head, on r17): "Keep its tier-tinted lettering and framed team plates, but fix the portrait lighting (rim plus key light per tier). Carve the socket housing into the metal instead of hanging a black slab, and give the legendary card a signature treatment (integrated jewelled crown, foil or animated shimmer, stronger frame filigree), so gold is clearly a different class from purple."
