# Round 6 — E8 week results (2026-12-08)

Two blind reviews of `aaa/e8` b0d0146 (`E8/final-first-screen@1400`, under the E0 r10 shell), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E8-r6/pair-1ace08.png`, ours = A, theirs = ref-10): **ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 6, rarity 7) vs 2, overwhelming. Impressed: no.**
- **Head-to-head, r6 vs r5 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E8-r5r6/pair-685da0.png`; r5 from `BASE-3693eef`, r6 = B): **r6 7 vs r5 5, clear** (materials 7, lighting 7, typography 7, composition 7, rarity 7). "It already has the right structure." r6 replaces r5 on `feat/aaa-visual`.

**Principle revised: no legend for the score plates.** Round 5's "grade by a visible rule" principle led r6 to a "Brighter plate, more points" legend, and both reviewers reject it as the UI explaining itself. One reviewer also finds the bright plates outweighing the names, the other finds the mid tiers merging into the rows. → The numerals sit on dark recessed plates. Value is carried by the bar fill and a thin edge tint. The top three get distinct metal edges (gold for the MVP, then silver and bronze) with a small rank numeral, so the lineup ranks itself at a glance. The coach's low score gets its own small plate, so 2.0 does not read as missing data.

Recurring defects for E8 r7 (both reviewers, most important first):
1. **The score plates.** See the principle above.
2. **The hero crest crowds the numeral** and reads as generic clip-art. → About 20% smaller, a bespoke crest echoing the brand coin's geometry, ~12 px of air above and below "132.5", a recessed inner panel with a vignette, and a soft light pool and one specular sweep on the numerals.
3. **The rank panel.**
   - The sparkline is squeezed, with unlabelled ticks.
   - "of 20" is almost lost, and "TH" sits below the "4"'s baseline.
   - The two stats are crammed along the bottom edge.
   - → The chart takes the full panel width under the rank, with W1–W6 labels. "TH" as a superscript at cap height, "of 20" at a readable secondary size. Season points and points to 3rd in labelled columns with a divider.
4. **Micro-type.** "Final" in the week tiles, "Locks 20 Feb", the helper line, the stat captions and the footnote are at or below ~9–10 px. → One minimum size and contrast token for metadata (the shell's `--font-meta`), used everywhere.
5. **The title bar's right half is empty hex pattern.** → Shorten the bar, or balance it with a compact status chip ("Final · 6/6 slots scored") or the countdown to next week's lock.
6. **The CTA bar.** The countdown's lowercase unit glyphs look like another typeface, the countdown is not vertically centred with the button, and the button's bevel is heavier than every other bevel. → Units in the condensed display face, one centre line, the bevel depth matched to the hero frame.
7. **Gold overuse** (vs SuperFantasy): the active tab, the selected week, the hero frame and ribbon, the MVP row and its chip, the rank pill and the CTA all share one gold. → The shell's ranked-gold principle: full gold only for the hero score and the main button, a thinner gold edge on the MVP row, a cool accent for the selected week.

Reviewer's AAA direction (head-to-head, on r6): "To reach AAA it needs restraint and finish: tier plates with distinct metals instead of shades of blue, and no explanatory legend; let the hero crest breathe; a full-width labelled sparkline; a strict minimum size for meta text; and a balanced title bar. That would make it as clean as a premium sports-game results screen."
