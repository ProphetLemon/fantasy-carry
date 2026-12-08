# Round 12 — E1 card (2026-12-08)

Two blind reviews of `aaa/e1` ecb5b58 (`E1/tier-ladder@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E1-r12/pair-357208.png`, ours = B, theirs = ref-07 top row): **ours 7 (materials 7, lighting 6, typography 6, composition 7, polish 6, rarity 8) vs 2. Impressed: no.** (r11 was 6–2.)
- **Head-to-head, r12 vs r11** (`~/lol-fantasy-aaa/blind/H2H-E1-r11r12/pair-00a460.png`; r11 re-captured from `feat/aaa-visual` cb60ac4 in `aaa-base`, r12 = B): **r12 7 (materials 7, lighting 7, composition 7, rarity 7) vs r11 5, clear.** "Keep the strong, vivid portraits." r12 replaces r11 on `feat/aaa-visual`.

The r12 work landed on a branch (`aaa/e1`) instead of directly on `feat/aaa-visual`, so the card gets the same head-to-head gate as the other elements.

Recurring defects for E1 r13 (both reviewers, most important first):
1. **Low and mid tiers differ by hue only.** Grey, green and blue share one bevel profile, and every tier keeps the same tablet silhouette. → Each tier is a step in material and ornament, not only in colour: brushed steel, enamelled jade, glass inlay, then the existing filigree (purple) and gilding (gold). Add a silhouette accent that grows per tier (corner filigree, frame cut-outs, a taller crest). Gold gets real specular highlights along the bevel instead of a flat yellow gradient.
2. **The role badge under the cost gem is tiny**, thin-stroked and touching the gem. → About 30% larger, with the gem's bevel and a 4 px gap, or set into the frame edge as a sub-badge.
3. **The team strip is the flattest surface on the card**: a black box with an almost invisible border. → An inset bevel, a faint top highlight, a tier-tinted border and a little more tracking.
4. **The socket pips are hard to see.** The common card's single pip disappears, and the gold rail swallows its pips. → Recessed dark wells with a lit rim, sized to the cost gem's bevel language.
5. **Name and plate.**
   - The name is flat white with no optical tracking: BROKENBLADE touches the plate edges while CAPS swims.
   - The plate is the same on every tier.
   - The jersey is cut by a hard edge at the top of the plate.
   - → Auto-fit tracking for long names and a subtle bevel or inner shadow on the letters. A tier-tinted inner bevel on the plate (brushed metal on low tiers, engraved gilding on high ones). A soft shadow from the plate onto the portrait.
6. **Portraits don't match as a set.** Some sources are opaque photos on cream (DAGLAS merges into the gold frame), and the radial glow behind the head muddies the hair. → Every portrait on a tier-tinted backdrop with matching rim light; opaque sources get a mask or tint so they sit in the set. Replace the radial blob with a crisp halo ring or directional rays behind the head.

Known follow-ups from the designer:
- **`collection.css` overrides.** It still overrides `.card-meta` and `.card-shine`; E5 r7 moves it to `--card-team-size` and `--card-light`.
- **Team wash.** The wash is a hash of the team name, not the team's colours.
- **Framing and ImageMagick.** Portrait framing needs ImageMagick 7 at build, and falls back to proportion-based framing without it. `readAlphaWithMagick` uses `execFile` with an argument array and a 10 s timeout, so no shell is involved.

Reviewer's AAA direction (head-to-head, on r12): "Keep the strong, vivid portraits, but anchor them physically: plate shadow and overlap, plus a rim light. Promote the role icon to a proper bevelled badge. Make the sockets and team strip recessed metal wells. Carry rarity into the plates and the backdrop treatment so that common, rare and epic each read as a different material, not only a different colour."
