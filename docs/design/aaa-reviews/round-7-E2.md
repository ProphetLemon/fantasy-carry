# Round 7 — E2 lineup (2026-12-08)

Two blind reviews of `aaa/e2` 0ea7499 (`E2/open-first-screen@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E2-r7/pair-6b4f07.png`, ours = A): **ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 6, rarity 8) vs 3. Impressed: no.**
- **Head-to-head, r7 vs r6** (`~/lol-fantasy-aaa/blind/H2H-E2-r6r7/pair-c93a0f.png`, r7 = A): **r6 better, slight.** Both scored 6 overall; r6 led on composition, 7 vs 6.

**Caveat on the head-to-head:** the r6 capture predates the E0 shell, while r7 carries it, so the reviewer partly judged E0's header (the right-hand cluster). Future head-to-heads compare both rounds under the same shell, with the baseline re-captured from `feat/aaa-visual` in a clean worktree.

**Decision: r7 is NOT merged; `feat/aaa-visual` keeps r6.** Both reviewers flagged the same three r7 regressions, and they are E2's own:
1. **The SAVED state is a flat grey slab** that reads as disabled or broken: "the dullest material on the screen". → A dark indigo recessed plate with a green-lit inner edge and a check glow, sized like the secondary button. The large lit gold plate stays for the unsaved CTA, and the label uses the house condensed caps.
2. **The "LEFT 1" box floats as an orphan** between the bar and the countdown: "a third way of showing the same budget". → One budget gauge: a shorter, thicker bevelled glass trough with the remainder as a large readout at its end ("1 LEFT"). An amber band for the last ~10% (never red, which reads as an error). No separate box.
3. **~40–55 px of dead band below the panel.** → Tighten the bottom padding, or enlarge the tray and cards to fill it.

Also flagged by both: the countdown as one embossed capsule (icon, tiles and lock date; labels readable); card-bottom pips and the coach plate's ~8 px text *(card scope)*; and rarity still reading as recolouring *(card scope, E1 r12)*. The vs-SuperFantasy reviewer adds: the coach card must not look like a second gold legendary *(the round-11 iron coach frame should cover this; check it)*; contact shadows and a static foil band on high rarities; an environmental page background with a vignette (arena haze, light rays, our own art).

Reviewer's AAA direction (vs SuperFantasy): "Make the cards feel like physical objects on the tray: contact shadows, a static foil sweep on the higher rarities, rim light, and a coach frame material separate from top-rarity gold. Merge cost, 'LEFT' and the warning state into one thick, bevelled budget gauge with a large remaining-budget readout. Build the countdown as one embossed capsule. Replace the flat page background with an environmental scene and a vignette. Make the saved CTA a deliberate confirmed state, not a disabled-looking grey slab."
