# Round 2 — E6 leagues (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E6-r2/pair-d4a356.png` (ours = B: leagues list from `aaa/e6` ee46baf; theirs = A: ref-02). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 6 (materials 6, lighting 6, typography 6, composition 7, polish 6, rarity 6) vs SuperFantasy 2. Impressed: no.** (r0 4–3, r1 6–2.)

Our-side defects (reviewer's words, most important first):
1. Both league cards show the same big "562.3" — looks copy-pasted. → If points are global, state them once in the header ("Your points: 562.3") and give each card a league-specific stat (gap to 1st, this week's movement).
2. "Create a league" card: a large dead gap between the third bullet and the button; bullets ~9 px in dark slabs. → Pull the button up or fill with a preview/mini sample table; larger bullet copy.
3. Crest plates: the blue grid/wireframe behind the crests is busy, low-contrast, reads as a placeholder; crests float without a contact shadow or light falloff. → A soft radial back-light in the league colour and a contact shadow under each crest. *(With ADR 0014 team logos arrive for teams; league crests stay our own monograms.)*
4. OWNER ribbon jammed into the frame corner over the bevel; cramped star and caps. → A notched ribbon that wraps the frame edge, 2 px clear padding.
5. The "you" row's saturated #4a6cf0 fill is the brightest element and competes with the medallion. → A subtler tint with a left accent bar and slight glow; keep strong colour for the medallion.
6. Member avatar strip: 10–12 px initial circles and "+2/+3" chips illegible; "7 of 20 members / 13 open seats" microscopic. → Fewer, larger overlapping avatars (~20 px) and the seat count as a small progress bar with a readable label.
7. Frames: the chamfer is only on the outer stroke while the inner plate keeps a square corner; bronze vs silver are tinted strokes. → Chamfer the inner plate too; metallic gradient and specular edge so bronze/silver/gold read as materials.
8. "Your rank / Your points" labels ~8 px. → ≥ 11 px small caps with more contrast.
9. Header: main nav + General/Leagues toggle + "?" are three competing nav layers in ~80 px. → General/Leagues as sub-tabs directly under the active Ranking tab, or a visually subordinate toggle.
10. Footer: dense 8–9 px legal text in four columns ~50 px under the cards. → More top margin, a divider and darker band, two columns (Riot notice and Leaguepedia attribution stay complete and legible).

Reviewer's AAA direction for ours: "Push the cards from 'styled web panels' to 'physical objects'. Make the frames real metal (gradient, specular edge, bronze/silver/gold per rank) and replace the grid with lit crest stages with back-light and contact shadow. Make each card's numbers league-specific and legible at a glance, enlarge the social layer (avatars, seats), fix the dead space in the Create card, tame the 'you' highlight, and add hover lift, idle shimmer on the 1st-place league, and a celebratory treatment for the medallions so rank position feels earned."
