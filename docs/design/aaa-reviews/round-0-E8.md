# Round 0 — E8 week results (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E8-r0/pair-b1529d.png`. Ours = A: the first 1400×900 of `E8/final@1400` from `feat/aaa-visual` 03d87c4, cropped as `~/lol-fantasy-aaa/shots/R0-E478/E8/final-first-screen@1400.png`. Theirs = B: ref-10, their general league with the gameday rail. Fresh `opus #high` reviewer.

**Verdict: SuperFantasy better, slight — ours 3 (materials 2, lighting 2, typography 4, composition 4, polish 4, rarity 1) vs theirs 4. Impressed: no.** E8 had never had a designer.

Our-side defects (reviewer's words, most important first):
1. From "LEC results" down to the Weeks row the screen is "a plain admin spreadsheet": flat navy, 1 px hairlines, tiny cell text; only the top bar looks like a game. → The five role slots plus the coach as a row of mini cards or lit plaques, in the cards' bevel and gold-edge language, each with a large stamped points numeral.
2. A results screen that never shows the player's position. → A rank block beside the week score (e.g. "#1,204 of 21,236" with ▲/▼ versus last week) at the same scale. *(This needs the week rank in the results view model. Reuse the existing ranking computation; no new SQL for the same step.)*
3. "Week total 132.5" is a flat bordered rectangle with a tiny corner label and ~80% empty space. → A hero plate (gradient or metal fill, inner bevel, glow behind the number, a count-up feel that is static under reduced motion), with rank, the change versus last week and the best slot on its right.
4. Points per slot: names at x≈265 and points at x≈700, with ~430 px of dead space and no leaders. → Points closer to the names, or proportional bar fills behind each row.
5. Player portraits are ~18 px stamps; team tags are boxed ~8 px microtext ("debug chips"). → 40–48 px portraits with a role-coloured ring and the team crest (ADR 0014 logos); team names as 11–12 px small caps without a box.
6. The total appears twice (hero and table Total row). → Drop the Total row or replace it with "Best: Top +38.2".
7. The "Final points" pill and the Week 1–6 buttons are default outlined rectangles; the active week is just an inverted white fill. → A segmented gameday rail in the nav's material, the active week lifted, gold-rimmed and glowing, with a mini score under each week.
8. Left-heavy column with a large empty band below the Weeks row. → Centred, or two columns: hero score and rank on the left, the slot breakdown on the right.

Reviewer's AAA direction for ours: "Replace the spreadsheet with a scoreboard. Put a lit hero plate for the week score next to an equally prominent rank with its change, and present the six slots as mini cards or plaques with large stamped points and proportional bars. Turn the gameday navigation into a bevelled, gold-rimmed segmented rail in the same material as the top nav. Use one consistent radius and stroke system, larger portraits with role rings, and a centred, balanced layout with no dead bands."
