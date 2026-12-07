# Round 5 — E6 leagues (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E6-r5/pair-57afc1.png` (ours = B: leagues list from `aaa/e6` 2b684fa; theirs = A: ref-02). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 6, rarity 6) vs SuperFantasy 2. Impressed: no.** This is the first 7 for leagues (r0 4–3, r1–r4 6–2). The reviewer: "The material language is already game-grade; what's missing is a disciplined focal point and pixel-level consistency."

Our-side defects (reviewer's words, most important first):
1. Three full-bleed, saturated sunbursts behind the crests create strong noise that competes with the medallion and standings. → Ray contrast −50% with a radial falloff toward the card edges; the burst only on the owned or best-placed league.
2. All three league cards share size and weight; nothing says "start here". → A featured state for the owned or best-ranked league: slightly larger, stronger rim light, animated foil (static under reduced motion); the others step back.
3. Member row cramped: avatars, the +4/+5 chip, the dashed "+" seat and a two-line "13 open seats" at ~9 px. → One-line "13 open seats", 2 px more avatar spacing, or drop the dashed seat and keep the count.
4. Create League tray: the dashed outline and flat fill look like a wireframe next to the bevelled metal cards; a muddy ghost burst; the checklist is small, low-contrast grey. → Keep the dashed affordance on a recessed, inset-shadow tray; bullets ≥ 12 px at ~85% white; remove the ghost burst.
5. Frames: a bright chamfered top-right corner but plain rounded bottom corners, and different frame thickness between header and body. → A deliberate single notch with one stroke weight all round (or mirror the chamfer), one frame weight.
6. Two navigation layers with mismatched naming: the RANKING tab, the "LEC LEAGUES" title and a GENERAL/LEAGUES toggle on the right. → Matching names, and the segmented control directly under the title. *(The tab bar belongs to E0. The title and toggle placement are E6's.)*
7. ~60 px dead band under the cards while the card insides are tight (standing rows nearly touch the frame). → 8–12 px more inner padding, a smaller bottom gap.
8. 6 px segmented progress bars with no legend (yellow on the first card, blue on the others), duplicating "Ahead of 16 of 20 players". → A label above the bar, or remove it.
9. "Your points 562.3": tiny tracked label, flat number box, weaker than the title. → An embossed plate with a glow and a larger label.

Reviewer's AAA direction for ours: "Show more restraint and hierarchy. Calm the three competing sunbursts and feature one league (owned or best-ranked) with a premium foil/rim-light treatment and animated idle shimmer. Give the Create League tray a recessed physical material that matches the metal cards. Fix the cramped micro-type in the member rows and checklist. Unify frame stroke weights and the corner language. Reconcile the duplicated navigation (RANKING tab vs GENERAL/LEAGUES toggle)."

Engineering note: E6 r5 closed the verifier's join-with-code probes as regression tests (the anonymous valid-token case uses a route registered only on the test's own instance), corrected the "logged URL" comment and scoped the crest classes (`rk-crest`). Open follow-up: the leagues page now computes the competition ranking even for people with no private league, for the pinned general card.
