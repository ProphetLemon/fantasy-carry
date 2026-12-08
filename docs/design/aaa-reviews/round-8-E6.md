# Round 8 — E6 leagues (2026-12-08)

Two blind reviews of `aaa/e6` 925c978 (`E6/leagues-list@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E6-r8/pair-7c1b49.png`, ours = B): **ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 7, rarity 6) vs 2. Impressed: no.**
- **Head-to-head, r8 vs r6 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E6-r6r8/pair-59a6e0.png`; r6 from `BASE-E6-6487ebf`, r8 = B): **r8 7 vs r6 5, clear.** "The structure is already right." r8 replaces r6 on `feat/aaa-visual`.

Recurring defects for E6 r9 (both reviewers, most important first):
1. **The rank metals don't read as metals.** Both reviewers describe the frames as purple, copper and green, with no learnable meaning: the league tint overpowers the metal. → The frame metal (gold, silver, bronze, steel) reads first, with its own specular; the league tint stays inside the crest backdrop. Explain the metal once (a tooltip or caption such as "Your rank: 3rd").
2. **Too many tags.** MEMBER and BEST RANK form two adjacent tabs of different colour and width, and the tags sit at different offsets from the corner. → One role tab per card at a fixed inset; BEST RANK becomes a ribbon on the right or a medallion accent.
3. **The Create/Join panel still reads as a wireframe**: heavy, long dashes break unevenly at the corners and at the divider. → A fine engraved inset frame or a ghosted card frame. The invite field longer and at readable contrast.
4. **The title band contradicts the view.** It says "LEC ranking — Season points of everyone in this competition" on the Leagues view, and the GENERAL/LEAGUES control is small. The r7 and r8 vs-SuperFantasy reviewers both flagged this, and the designer flagged the context line. → **Revised principle:** the band names the section and the active view ("LEC leagues" / "LEC ranking"), and its context line matches the view. The segmented control has labels ≥ 14 px and a material active state, with the help button docked beside it.
5. **Density and the card bottom.** Avatars and the footer sit within a few pixels of the bottom border, and each card stacks too much small text. → 12–16 px inner bottom padding; standings cut to the top 3 plus "you"; "Gap to top" and "This week" merged into one chip if needed.
6. **Restore the invite slot.** The dashed "+" after the overflow counter disappeared; bring it back on cards you can invite to.
7. **Depth.** Add a contact shadow under each card, a rim light along the top edge, and visible arena light. Put avatars in the same metal ring language as the medallions.

Shell scope (E0 r7): a secondary body face. The E2 r8 and E6 r8 vs-SuperFantasy reviewers both ask for a contrasting face for names and metadata, with the condensed display face kept for titles, numerals and labels.

Reviewer's AAA direction (head-to-head, on r8): "The structure is already right. Add breathing room at the card bottoms, make the tab system consistent and carry rank through metal and foil intensity. Replace the wireframe dashed panel with a crafted inset frame and add one subtle light sweep across the frame edges, so the cards feel like physical collectible plaques instead of well-organized web panels."
