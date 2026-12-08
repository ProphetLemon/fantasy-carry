# Round 8 — E0 menus and global UI shell (2026-12-08)

Two blind reviews of `aaa/e0` 02e0c2b (the top 2800×360 of `E0/packs-top-casual@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E0-r8/pair-e37187.png`, ours = B): **ours 6 (materials 6, lighting 6, typography 6, composition 7, polish 6, rarity 5) vs 3, clear. Impressed: no.**
- **Head-to-head, r8 vs r7** (`~/lol-fantasy-aaa/blind/H2H-E0-r7r8/pair-64f00a.png`; r7 from `BASE-a4ef099`, r8 = A): **r7 better, slight: 6.5 vs 6.** r7 won on materials (7 vs 6), composition (7 vs 6) and polish (6 vs 5); r8 won on lighting (7 vs 6).

**Decision: r8 is NOT merged; `feat/aaa-visual` keeps r7.** Both reviewers name the same three r8 regressions. The same head-to-head reviewer also confirms r8's fixes of r7's weak points, so E0 r9 = r8 without its regressions.

**Revert or fix (r8 regressions):**
1. **The light cone** reads as a hard-edged stock lens flare spilling over the bar/band divider. → A soft elliptical warm bloom under the notch, about 40% of the band's height, fading before its midline, or aimed at the title emblem. The notch itself stays crisp.
2. **The PACKS tab's red star disc** overlaps and clips the tab plate's corner, a star does not mean "new", and two equally loud red marks compete. → **Principle: red only for a countable number** (the "2" on the pack hex). The tab's "something new" mark is a small gold pip or diamond fully inside the plate, 3 px from the frame edge, with a dark 1 px ring.
3. **The band is now too short.** The title block and emblem touch its edges. → Restore r7's height and centre the title block vertically. The watermark: 4–6% opacity without a filled inner disc, or a clear engraved 8–10% line pattern. Never something that reads as a disabled button.

**Keep from r8 (the fixes of r7's weak points):** the legible sentence-case subtitle (16 px, 75% white, no period), the segmented language control, the contrasting ringed count badge outside the icon's outline, the brass secondary trims.

**Still open (both reviewers):**
- **Cluster frames.** The utility cluster mixes four frame shapes (plate, hex, pill, hex inside a rounded rectangle). → One frame system: the same height, stroke, radius and inner shadow for every module.
- **Bar material.** It reads as a texture overlay, not lit metal. → A soft diagonal specular band, a 1 px top highlight, darkening toward the bottom edge, and a soft 8–12 px shadow cast onto the band and the page.
- **The competition chip's fine print** stays illegible. Cropping the LEC file needs the maintainer's decision (`round-7-E0.md`).

Reviewer's AAA direction (head-to-head): "Keep the idea that the active tab casts light onto the page, but make the light physical: a soft volumetric glow that matches the tab's gold and lands on the title icon. Give the title band real vertical breathing room. Use one notification color with one meaning, and rebuild the utility cluster as a single family of matching modules."
