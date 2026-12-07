# Round 4 — E3 item cards (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E3-r4/pair-465c1b.png` (ours = A: inventory top row from `aaa/e3` 654aad9; theirs = B: ref-09 top row). Fresh `opus #high` reviewer.

**Verdict: ours better, clear — ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 6, rarity 7) vs SuperFantasy 5. Impressed: no.** (r0 2–6, r1–r3 6–5.) First rarity 7 for items.

Parent check of the capture: the faceted SVG emblems render as designed: a gold star and rook with ruby inlays, and a platinum chain link, pawn and sword. At composite scale, the platinum on the purple cards reads as flat white, and the facets are too fine to register. The reviewer again calls them "flat white single-weight vector clip-art". Per L12 they stay SVG.

Our-side defects (reviewer's words, most important first):
1. Medallion glyphs read as flat white vector clip-art on a bevelled hex; the pawn for Creep Score reads as chess, not farming. → Embossed/inlaid metal relief with its own highlight and cast shadow inside the socket; a bespoke CS symbol (a minion helmet or a coin stack). *(Parent: within SVG — larger, fewer and bolder facets with strong value contrast; no near-white metal on purple, use a darker platinum/amethyst; a clear cast shadow into the socket; the emblem ~25% larger.)*
2. The lower half is "stacked chrome": label band, a bordered goal box, a bordered role chip and two bordered footer pills — four nested rectangles with four stroke treatments in ~45% of the card, while the upper half is mostly empty hex-grid. → Merge goal and role into one plate (role as a small inset tag on the plate's top edge), drop the role chip's border, give the medallion more height so art and data split 50/50.
3. Footer pills (EQUIPPED / AVAILABLE / 25d) are flat web-style rounded rectangles. → A recessed metal rail carved into the frame with engraved/debossed state text; EQUIPPED as a lit gem or socket state, not a pill.
4. "DAMAGE TO CHAMPIONS" is shrunk to fit (smaller and lighter than TOWERS/ASSISTS/KILLS); ornaments differ (★ on gold, ◆ on purple). → One label cap height, long names in a condensed cut or two lines; one ornament system, or a deliberate, consistent rarity signal.
5. Top corners compete: the +PTS lozenge overlaps the bevel, and the numbered coin has no label. → The points tab as a cast-metal banner hanging from the frame with a proper drop shadow; a micro-label or icon on the cost coin, or move it to the footer.
6. Materials read as CSS gradients: gold is a smooth yellow ramp with outer bloom; purple is pastel lavender "plastic"; the hex-grid background is a generic sci-fi tile. → Brushed noise, a sharp specular edge on the bevel, a darker occluded inner lip; a subtle engraved filigree or a faint stat-keyed watermark instead of the hex tile.
7. Lighting is uniform; the gold bloom bleeds into the gutter. → One top-left key light (highlights top/left, shadow bottom/right); bloom clipped to a tight rim.

Reviewer's AAA direction for ours: "Keep the strong structure (points tab, label, big goal numeral, role, state) but turn the frame into real material: brushed and engraved metal with directional key lighting and occluded inner lips, plus enamel for purple. Replace the clip-art glyphs with sculpted, lit emblems that sit inside the hex sockets. Collapse the four stacked bordered boxes into one integrated data plate, and carve the footer state into the frame instead of using web pills. The page then reads as one forged object, not a stack of UI components."

Follow-ups: commit the emblem geometry script (now at `~/lol-fantasy-aaa/work/item-emblems.mjs`) under `scripts/` so the sprite is reproducible; the page-weight test does not count `item-emblems.svg` (external `<use>`), a test blind spot to close.
