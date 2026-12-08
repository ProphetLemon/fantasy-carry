# Round 5 — E0 menus and global UI shell (2026-12-08)

Two blind reviews of `aaa/e0` ec5dc8a (`E0/packs-top-strip@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E0-r5/pair-b70b29.png`, ours = B): **ours 6 (materials 6, lighting 5, typography 6, composition 6, polish 5, rarity 5) vs 3, clear. Impressed: no.** Round 4 scored 5; round 3 scored 6.
- **Head-to-head, our r5 vs our r3** (`~/lol-fantasy-aaa/blind/H2H-E0-r3r5/pair-d3ace7.png`, r5 = B): **r5 6 vs r3 4, clear.** r5 replaces r3 on `feat/aaa-visual`.

**Settled by two reviewers in this round (it supersedes round 4's "separate capsules"):**
- **The right cluster is ONE bevelled capsule with internal dividers**, with one radius, height and stroke weight. The pack counter is the single gold-lit accent.
- **Pack counts.** One numeric badge in the game's badge family: a round or hex gem with a dark outline, a count, fully inside the bar height. Never two different numbers for related things side by side. If the wallet chip stays, it and the tab badge must not show conflicting counts. Show the daily card as a separate, unnumbered cue, or fold it into one shared count with a clear label (tooltip and accessible name).

Remaining defects (both reviewers, most important first):
1. **Active tab.** A thin underline and a small chevron are weaker than the global gold rule. → A lit plate or upward glow behind the active tab and a thicker underline that outweighs the global rule. The gold separator should glow and peak under the active tab.
2. **Tab row.** Labels and glyphs are undersized and cramped; the dot separators add noise; the glyphs are in mixed styles. → Text ~15% larger, wider padding, no dot separators, one icon set with matched stroke and optical size.
3. **Title band.** The left medallion repeats the brand badge; the subtitle is ~9 px at review scale; the right hex motif is faint and cropped, "a rendering artifact". → A section-specific emblem instead of the brand badge; a ~13 px+ subtitle at higher contrast; either commit to the motif (a lit focal hex with a vignette) or remove it. Key art on the right is a page-level option.
4. **Lighting.** No top-edge specular on the bar and no cast shadow onto the band. → A 1 px top highlight and a soft drop shadow under the bar.
5. **Brand.** The diamond after the wordmark butts against the first tab. → ~24 px clearance and a vertical divider; the ornament centred on the wordmark.

Reviewer's AAA direction for ours (vs SuperFantasy): "Keep the gold-on-purple direction and the active-tab notch, and consolidate everything around it. Put the utilities into one unified bevelled rail, use one icon family and one badge family, add top highlights, cast shadows and a glowing separator that peaks at the active tab, and give the title band a focal art piece on the right instead of a faint hex pattern."
