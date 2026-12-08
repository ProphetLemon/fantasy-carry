# Round 4 — E8 week results (2026-12-08)

Two blind reviews of `aaa/e8` 41e83ab (`E8/final-first-screen@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E8-r4/pair-19b4c7.png`, ours = A): **ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 5, rarity 6) vs 2. Impressed: no.**
- **Head-to-head, r4 vs r3** (`~/lol-fantasy-aaa/blind/H2H-E8-r3r4/pair-d22afe.png`, r4 = A): **r3 better, slight.** Both scored 6 overall; r3 won on typography 7 vs 6, composition 7 vs 6 and polish 6 vs 5.

**Decision: r4 is NOT merged; `feat/aaa-visual` keeps r3.** E8 r5 starts from r4's branch but must restore what made r3 read better, and keep r4's functional fixes:
- **Keep from r4:** localised week names on results ("Jornada 4", with its test); the shared role icons from `icons.eta`; the MVP chip out of the portrait ring.
- **Fix r4's regressions:**
  - an unexplained green border on one score box (26.0) reads as a bug: one neutral box style, or a labelled state;
  - a heavy, even gold bevel with no light direction: give it a top-left key light and bottom-right falloff, a thin inner shadow line and corner hardware, but not a thick uniform stroke;
  - saturated rainbow role icons that fight the palette: use one desaturated tint, with colour only for rarity and value (this supersedes r4's own "five colours at equal brightness");
  - r4's typography and composition lost to r3: go back to r3's type scale and spacing.

**Settled by principle.** One reviewer saw "one gold active language" as four competing gold focal points. → Full gold only on the hero total and the primary CTA. The selected week, the MVP row and other active states use a gold rim or underline with a glow, never a full gold fill.

Recurring across E8 reviewers (r3, r4, both head-to-heads):
1. The hero total plate needs real material: a bevel lit from one direction, an inner vignette, corner hardware, the numeral's key light matching the bevel. Move all helper copy (the provisional disclaimer) out of it, to the footer or an info tooltip.
2. The rank panel: "4TH / OF 20" on one baseline; the sparkline raised, larger, with the selected week marked in gold and readable labels (or no axis labels).
3. The week rail: played weeks must outrank locked ones; locked tabs darker and flatter with a lock icon only; a small status dot instead of repeating "Final".
4. Score boxes: equal widths, tabular right-aligned figures; a subtle tint for the top three; bars all scaled to one max.
5. The coach row: its own slot frame (e.g. a silver edge) and a label, with the same avatar frame as the player rows.
6. Team lines in sentence case at a lighter tint (not wide-tracked caps).
7. The footer: the CTA centred with its own room; the disclaimer as a quieter line.
8. The header band's right half is empty with a faint clipped hex motif. *(E0 scope: the shell's title band. E8 can fill `.title-aside` with the season total or rank delta.)*
