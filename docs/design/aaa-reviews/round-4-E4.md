# Round 4 — E4 packs and the reveal (2026-12-08)

Two blind reviews of `aaa/e4` 46123bf (`E4/opened@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E4-r4/pair-15a677.png`, ours = B, theirs = ref-05): **ours 7 (materials 7, lighting 7, typography 6, composition 7, polish 6, rarity 7) vs 3, overwhelming. Impressed: no.**
- **Head-to-head, r4 vs r3 under the same shell and card** (`~/lol-fantasy-aaa/blind/H2H-E4-r3r4/pair-0c00f7.png`; r3 from `BASE-2aaaae2`, r4 = A): **r3 better, slight: 7 vs 6** (rarity 8 vs 6, typography and composition 7 vs 6).

**Decision: r4 is NOT merged; `feat/aaa-visual` keeps r3.** The reviewers contradict earlier rounds on two points, so this round settles them with principles:
1. **The rarity tally stays visible.** Round 3's reviewer called it a debug row and r4 hid it; this head-to-head misses it ("nothing outside the cards says what was pulled"). → **Principle: a legible tally, not a hidden one.** One row of consistent rarity names (no "BLUE ITEM" mixing a colour and a type) in 12–13 px tracked caps, without micro-glyphs. It sits with at least 20 px of clearance from the hero card's crown, or below the fan above the buttons.
2. **CTA hierarchy.** Round 3's reviewer asked for secondaries at the primary's height; r4 did that and this reviewer finds the hierarchy weakened. → **Principle:** one bevelled gold primary with an inner glow; the secondaries in the same family and radius at about 75–80% of its height, ghost style, labels ≥ 13 px, vertically centred on the primary.

**E4 r5 starts from r3** on a fresh branch. r4 stays on `aaa/e4` for reference.

Recurring defects for E4 r5 (both reviewers):
3. **The stage floats.** r4's dais reads as a flat vector ellipse with a hard rim line, and r3's brushed streaks run under the buttons and the legal line like scanlines. → A reflective floor confined to an ellipse under the fan with a radial vignette to black, mirrored reflections of the card feet, a contact shadow per card, and a soft bounce light in each card's tier colour.
4. **The hero moment.** r3's god rays spill over the neighbouring cards and wash the top edge, while r4's hero is too dim. → A focused backlight burst with falloff, masked before the adjacent frames, plus a bright rim and a specular sweep on the gold frame and a few sparse particles. The crown gets 8–12 px of clear space.
5. **The dead band** between the buttons and the legal line, with the fan sitting high. → Centre the block vertically; the legal line at ≥ 4.5:1 contrast, tied to the button group or the footer.
6. **The outer cards nearly touch the panel edges.** → About 40 px of side margin, or scale the fan down ~5%.
7. **The title lockup.** r4's `--font-meta` eyebrow is weak against the condensed headline. → The eyebrow in tracked condensed caps at ~40% of the headline's cap height, on one baseline grid with the LEC chip.

**Full-screen reveal** (vs SuperFantasy): dim the nav and drop the site footer during the reveal. It is a large change, so it is noted and not yet acted on.

Card scope (E1): "NAAK NAKO" is squashed horizontally on the tilted cards. Never a horizontal scale; a fixed cap height with fitted tracking.

Reviewer's AAA direction (head-to-head, on r3): "Keep the rarity tally, the button hierarchy and the grounded floor, but give the legendary hero card a true reveal moment: a focused backlight burst, a specular sweep on the gold and particles. Add breathing room between the tally and the crown. Constrain the brushed floor to a vignetted stage with proper reflections. Bring every micro-text element (tally labels, secondary buttons, legal line) up to legible sizes and contrast."
