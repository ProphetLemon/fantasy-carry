# Round 9 — E6 leagues (2026-12-08)

Two blind reviews of `aaa/e6` 39aa1e2 (`E6/leagues-list@1400`, under the E0 r10 shell), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E6-r9/pair-b749e9.png`, ours = B): **ours 7 (materials 7, lighting 7, typography 7, composition 7, polish 6, rarity 6) vs 2, overwhelming. Impressed: no.** "The structure and material language are already strong. What it lacks is the last 20% of finish."
- **Head-to-head, r9 vs r8 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E6-r8r9/pair-67cb14.png`; r8 from `BASE-3850106`, r9 = B): **r9 7 vs r8 6, clear** (materials 7, composition 7, rarity 7). r9 replaces r8 on `feat/aaa-visual`.

r9 also fixes a bug: a player on 0 points tied for 2nd got a silver frame. The fix is covered by a test whose RED was observed with the fix reverted. The league pages override one translation key for the band's context line, which is a follow-up for E0: a context line supplied by the page in the layout.

Recurring defects for E6 r10 (both reviewers, most important first):
1. **Micro-typography.** The legend, the stat labels, the BEST RANK tag and the card footers render at about 8–9 px at review scale. → A minimum of ~11 px for labels and 12 px for body text at 1400, with the key number in each footer bold.
2. **The metals differ by hue only.** The frames are evenly lit, and silver is hard to tell from steel. → One key-light sweep (a top-left highlight, a bottom-right falloff) and a polish gradient on the bevels. 1st-place gold clearly gleams and outclasses 3rd-place bronze; silver is brighter and cooler with a specular sweep; 4th and below stay matte gunmetal.
3. **The BEST RANK tag** clips or crowds the bottom of the 2nd-place medallion. → A real foil ribbon wrapping the medallion, at least 11 px, with 4 px of clearance from the standings.
4. **The Create/Join column.** A dead gap sits between CREATE LEAGUE and the invite block; the invite field's text reads as a filled value; the frame differs from the cards' family. → The cards' frame family in neutral steel with a "NEW" tab, two stacked plates of equal weight with their own headers, and a recessed field with an inner shadow and a dimmed placeholder.
5. **The metal legend** is a utility strip of tiny swatches whose baseline misses the toggle row. → Small metal chips with sheen aligned to the toggle's vertical centre, or the legend behind the "?" with tooltips on the frames.
6. **The stat cells** (Gap to top / This week) are crammed against the medallion. → 4–6 px inner padding, or a stat strip spanning the card's width under the medallion.
7. **The members and the invite slot.** → Avatar chips at about 28 px with a 1 px rim and a contact shadow where they overlap; the "+" slot as a clear button.
8. **Light.** A soft radial key light behind the card row and a vignette at the edges, so the cards sit in a lit space.

Shell scope (E0): the nav bar's clutter is noted by the vs-SuperFantasy reviewer.

Reviewer's AAA direction (head-to-head, on r9): "Keep the coherent structure (correct title, metal legend, framed create panel, invite slot) and add material drama: directional specular on the frames so the 1st-place metal gleams and 4th+ is dull, foil on the BEST RANK ribbon at readable size, and recessed input fields. Give the stat cells real padding and bring the footer type up to legible game-UI sizes so the cards hold up at a distance."
