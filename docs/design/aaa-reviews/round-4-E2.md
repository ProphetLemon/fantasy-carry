# Round 4 — E2 lineup (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E2-r4/pair-2c1a0c.png` (ours = A: `E2/open-first-screen@1400` from `aaa/e2` 1590a95; theirs = B: ref-01). Fresh `opus #high` reviewer. This capture still had the old page header: the branch did not have the global shell (ab52add) yet. It was merged afterwards in 4ebc4ac, with suite 989/989.

**Verdict: ours better, clear — ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 6, rarity 7) vs SuperFantasy 4. Impressed: no.** (r0 3–5, r1–r3 6–4.) The reviewer: "The card row is already close to a game-UI standard … The shell around it is still a website."

Our-side defects (reviewer's words, most important first):
1. Top chrome (brand bar, tabs, underlined "Competitions"): flat web-dashboard styling. *(Solved by the global shell now merged; delete the page-scoped header/tab rules in `board.css`.)*
2. "LEC lineup WEEK 5" title banner: a flat rectangle with a gold left rule, "a section heading on a webpage". → A material plaque (embossed edge, subtle gradient and grain), heavier title with a light inner glow, "WEEK 5" in a pill or seal.
3. Board background: uniform purple-indigo; a ~40 px dead band between the card row and the save bar; lifeless outer margins. → A stage treatment (vignette, a soft floor reflection under the cards, faint grain, a key light from above), tighter vertical gap.
4. Cost meter: a long orange bar without material; 47/48 numerals small for their importance; near-limit only signalled by the "1 LEFT" chip. → Numerals dominant (~2×), a glass tube with an inner shadow and a specular streak, a pulsing amber-to-red edge near the cap (static under reduced motion).
5. Cost hex and club roundel crowd the frame corners and touch the portrait crown. *(Card scope: E1 round 9 keeps a corner safe zone; the swap badge moves into it.)*
6. Card footers noisy (socket dots, small team caps, role icon, per-card ornament row). *(Card scope: E1 round 9.)*
7. Coach card: a small monochrome logo in a large empty dark field; the COACH tab a tiny chip. → A lit backdrop behind the crest (the round-8 card's square icon roundel now helps), the COACH ribbon a real banner in the frame material.
8. Footer: "See results for this week" an underlined link, "✓ SAVED" tiny grey, the gold CTA flat with a thin bevel. → A ghost button for the secondary action, the saved state as a lit check inside/beside the CTA, a real metal bevel (top highlight, inner shadow, hover sheen).
9. Lock countdown: three small digit boxes next to a long date string at equal weight; low urgency. → Large tabular digits in framed segments leading, the date as a sub-line, a colour shift as the lock approaches.

Reviewer's AAA direction for ours: "Bring the nav, title banner, meter, countdown and save bar up to the same material language as the frames (bevels, metal, glass, consistent stroke weights). Stage the cards on a lit board with a vignette and floor reflections, and remove the dead space under them. Make the budget numerals and the timer the loud elements, and clean up the crowded corner badges and the filler ornaments in the card footers."
