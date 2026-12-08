# Round 8 — E2 lineup (2026-12-08)

Two blind reviews of `aaa/e2` 8ba5eb8 (`E2/open-first-screen@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E2-r8/pair-03ce5f.png`, ours = B): **ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 6, rarity 7) vs 3. Impressed: no.** (r6 and r7 were 7–3.)
- **Head-to-head, r8 vs r6 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E2-r6r8/pair-958dfd.png`; r6 re-captured from `feat/aaa-visual` 749ef0a in `aaa-base`, r8 = A): **r8 better, slight.** Both scored 6 overall; r8 led on typography (7 vs 6), composition (7 vs 6) and polish (6 vs 5). The vs-SuperFantasy drop is reviewer variance. r8 replaces r6 on `feat/aaa-visual`.

The designer warned that `meter.eta` also drives the Cards inventory meter. It does not: `cards.eta` draws its own `.inv-rail`, and only `lineup-form.eta` includes `meter`.

Recurring defects for E2 r9 (both reviewers, most important first):
1. **The save control has no presence.** The recessed saved plate reads as a dim outline box floating in a dead strip, with the same weight as the "See results" ghost button. Earlier rounds failed both ways: r6's blue slab shouted, r7's grey slab read as disabled. → **Principle: one docked action bar flush with the bottom of the tray.** Save is the primary button in the house gold/indigo bevel at full primary size in both states. Saved = a calm indigo bevel with an icon and a green check; changed = bright gold "Save". No dead strip between the tray and the bar.
2. **The cost meter's orange end block reads as a warning or an overflow**, not "47 of 48 used", and "1 LEFT" floats loose. → **Principle: the remainder is shown by empty sockets, not by a colour.** Segment the glass track per point (inner shadow, top highlight, lit leading edge). Free points are unlit sockets, and "LEFT" is a badge locked to the end of the track. Warning colours only over budget.
3. **No focal light: nested boxes of one hue.** The shell, the panel and the tray are three bevelled purple boxes of nearly one value, and the tray reads as a hole cut in the panel. → Drop one container level and dim the shell. Light the tray as a surface (felt or metal) with a warm overhead pool and a radial spotlight behind the rarest card, so the card row is the brightest object. Equal gutters on all four sides of the tray; contact shadows under each card.
4. **Framing.** The panel's bottom edge almost touches the viewport (r8 tuned it to end at ~880 of 900 px). → Equal margins around the panel; fill the height with the cards, not with the frame.
5. **The countdown capsule.** The lock date is cramped against the tiles and the stopwatch floats off the tile baseline. → Align the icon to the tiles; the lock date on its own line with air.
6. **"Open 5 packs".** Too quiet in r8, too loud as r6's gold pill. → An outlined gold pill with a gold icon: clearly interactive, below the title in weight.

One-off, not acted on in E2: a second typeface (a humanist mixed-case sans for labels and metadata). This is a type-system decision for every screen; it is E0 scope if it recurs.

Card scope (E1): rarity tiers still read as recolouring (purple, blue and green frames share one bevel profile); team strips and pips are illegible at tray size; the name plate needs headroom.

Reviewer's AAA direction (head-to-head, on r8): "Make the screen read as one crafted object. Use a single docked action bar with a real primary save state, a segmented glass cost meter with sockets for the free points, a lit felt or metal surface under the cards with contact shadows and a spotlight on the rarest card, and a reward call to action with presence. Then do a strict alignment pass on gutters, name-plate spacing and team-strip legibility."
