# Round 16 — E1 card (2026-12-08)

Two blind reviews of `aaa/e1` 3e93e43 (`E1/tier-ladder@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E1-r16/pair-fc796c.png`, ours = A, theirs = ref-07 top row): **ours 7 (materials 7, lighting 7, typography 6, composition 7, polish 6, rarity 8) vs 2, overwhelming. Impressed: no.** The card's best scores so far.
- **Head-to-head, r16 vs r15** (`~/lol-fantasy-aaa/blind/H2H-E1-r15r16/pair-f303e2.png`; r15 from `BASE-3850106`, r16 = A): **r15 better, slight: 7 vs 6** (composition 7 vs 5, lighting 7 vs 6, typography 7 vs 6).

**Decision: r16 is NOT merged; `feat/aaa-visual` keeps r15.** Two r16 changes caused the loss:
1. **The cost-and-role corner module** cuts a large dark block out of the portrait window. The window looks dented, the faces are pushed off-centre, and the tab's lower step follows neither the frame's bevel nor its chamfer.
2. **Tier-coloured gradient letters** lose contrast on panels of the same hue (BROKENBLADE green on green, SUPA light blue on navy) and look "thin and glowy, not struck".

**E1 r17 starts from r15** on a fresh branch. r16 stays on `aaa/e1` for reference.

**Port from r16** (requested by other elements):
- the `--card-portrait-scale` switch;
- the dark steel coach frame.

**Targeted changes** (both reviewers):
1. **Badges as seated metal.** Cost and role are cast metal seals with a shallow recessed collar in the frame metal and a contact shadow, overlapping the frame corner rather than the art. Never a tab that eats the window; faces stay centred.
2. **The legendary cost** is gold on gold on gold rays, the least legible numeral on the most important card. → A dark enamel fill inside the gold hexagon, or a dark numeral with a light bevel.
3. **Names: a light, struck metallic fill** with a dark outline and a 1–2 px shadow on every tier. The rarity escalation is carried by the outline or a foil highlight sweep, from plain on common to gold foil on legendary, never by colouring the fill.
4. **Divider rules** that escalate in material per tier (plain steel, engraved, then foil) with tapered metallic ends, and name, gem and plate tightened into one unit.
5. **Team plates** with a tier-metal bevel rim, a faint inner gradient and text ~10% larger.
6. **Socket bezels** in metal with a specular highlight; the recess blended into the frame's bevel with a matching chamfer.
7. **Common and uncommon frames** with brushed-steel grain and a single raking specular (common) and engraved line work (uncommon).
8. **The crown** about 25% of the card's width, with a cast shadow onto the frame.

Reviewer's AAA direction (head-to-head, on r15): "Keep the clean, centred, well-lit portrait windows, but give the cost and role badges physical seats with contact shadows. Fix gold-on-gold legibility on the legendary. Add a tier-escalating foil treatment to the name lettering and divider rules. Give team plates and socket bezels real tier-metal edges and specular highlights. Add grain and engraving to the common and uncommon frames so every tier reads as a crafted object, not a flat fill."
