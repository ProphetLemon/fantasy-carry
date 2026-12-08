# Round 5 — E8 week results (2026-12-08)

Two blind reviews of `aaa/e8` 177cc9a (`E8/final-first-screen@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E8-r5/pair-b90728.png`, ours = A): **ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 6, rarity 6) vs 2. Impressed: no.**
- **Head-to-head, r5 vs r3** (`~/lol-fantasy-aaa/blind/H2H-E8-r3r5/pair-43b954.png`, r5 = B): **r5 better, slight.** Both scored 6; r5 led on materials, lighting and typography. r5 replaces r3 on `feat/aaa-visual`.

**Flagged by both reviewers (act on these):**
1. **The CTA sits mid-bar** right after the countdown, leaving the right half empty. → Right-align it to the score column's edge; the countdown on the left as a segmented timer chip; a stronger lit bevel with a hover sheen.
2. **Score-plate states.** The brighter blue on the top-three plates (34.0, 26.0) is "an unexplained third colour state", and the vs-SuperFantasy reviewer asks for a visible grading. → Principle: grade by a visible rule. Each plate's rim or fill intensity follows its value, the MVP keeps the gold plate, and any distinct "top three" state carries a label or tooltip. No unlabelled colour states.
3. **The coach row's outline frame** reads as a second highlight on the worst score. → No frame; the coach slot is told apart by its chip and a separator above.
4. **The hero plate is still a framed number, not a trophy moment.** → ~20% less height, the FINAL badge as a crest centred over the numeral, a radial glow behind the digits, the best-slot pill tucked under the numeral, an outer drop shadow, and an inner top rim light.
5. **The week rail.**
   - Played weeks lost their status word and locked weeks their lock dates; the dots mean nothing without a legend.
   - The selected tile needs a filled lit plate.
   - → A small status line under each value ("Final", "Live", "Locks 20 Feb"); drop the unexplained dots. *(This supersedes round 4's "padlock only".)*
6. **The rank panel.** "4TH / OF 20" is cramped, the sparkline tiny, and the panel bottom-heavy with empty space. → A large "4th" with "of 20" beneath; the sparkline across the right half with only the current point labelled and its caption above; a secondary stat (points to 3rd) in the freed space.
7. **One material system on every card** (grain, inner bevel, top rim light). Heavy gold stays on the hero and the MVP row.
8. **Grid.** Both columns snap to one bottom edge with one gutter value; the footnote sits inside the frame or on the panels' left margin, never floating.
9. **Header.** "LEC RESULTS" duplicates the nav tab. → Week context in the title ("Week 4 · LEC", localised); season points as a proper metal emblem (or back in the rank panel); helper text ≥ 12–13 px or in a tooltip.

Reviewer's AAA direction (vs SuperFantasy): "Turn the hero score into a real reward moment: a centred crest badge, radial light behind gold digits with a specular sweep, and a tighter plate. Unify materials with one grain, bevel and rim-light system across all cards, and keep heavy gold for the hero and the MVP row only. Tier-colour the slot score boxes and add reference ticks to the bars. Fix the rank card typography and enlarge the sparkline. Right-align a strongly lit CTA, and snap both columns to a single grid and gutter."
