# Round 3 — E6 leagues (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E6-r3/pair-7fd96e.png` (ours = A: leagues list from `aaa/e6` e9c0b53; theirs = B: ref-02). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 6 (materials 7, lighting 6, typography 6, composition 6, polish 6, rarity 6) vs SuperFantasy 2. Impressed: no.** (r0 4–3, r1 6–2, r2 6–2.)

Our-side defects (reviewer's words, most important first):
1. Top of the screen (logo bar, main tabs, GENERAL/LEAGUES sub-tabs, underlined "Competitions" link): "a thin website nav… not a game menu". → Game-style header: larger tab plates with a lit, recessed active tab; icons ≥ 20 px; no underlined text link; sub-tabs as a segmented metal toggle. *(Cross-cutting: the E5 reviewer flagged the same shell. One global shell is needed; see the parent's note in the task log.)*
2. Crest windows: the shields float in a dark, empty gradient box and half the window is dead space. → A lit backdrop (radial league-colour glow, a faint etched pattern or volumetric rays); crest ~20% larger with a cast shadow on a floor plane.
3. Standings rows, member counts and the BEHIND 1ST / THIS WEEK / YOUR RANK labels read ~8–10 px at this scale; small-caps labels too faint. → Labels ≥ 11 px with more tracking, values ≥ 14 px, shorter copy.
4. ~60 px dead band under the cards; the footer takes ~20% of the viewport at the same visual weight as the game. → Anchor the cards with a floor shadow or plinth, a "Join with code" action in that band; a quieter, lower-contrast legal strip (Riot notice and Leaguepedia attribution stay complete and legible).
5. OWNER ribbon overlaps the bronze corner with no fold-back or shadow, a pasted sticker. → A folded tail wrapping behind the frame, a 1 px dark under-shadow and a matching metal edge.
6. Rank medallions overlap the stat boxes with uneven gaps; boxes not centred on the medallion. → Medallion centre on the midline between the two stat rows, an even 8 px gutter.
7. Bronze (3rd) vs silver (2nd) differ mainly in hue; nothing escalates, a 1st-place league would not feel above them. → A material ladder (bronze → silver → gold with foil and particles); frame thickness and crest glow grow with standing.
8. Create card: the cream CREATE LEAGUE button is the brightest object and competes with the owned leagues; its 1/2/3 seat list looks like a real league. → Visibly secondary card (dashed or holographic frame, lower saturation); a gold bevelled button instead of flat cream.
9. Avatar discs: saturated fills with no rim; the "+" disc does not read as an action. → A 1 px metal rim and inner shadow per disc; "+" as an outlined ghost button.
10. Seat progress bars: thin flat 3 px fills. → A recessed track with an inner shadow and a glowing fill with an end cap.

Reviewer's AAA direction for ours: "Turn the website shell into a game shell: a sculpted header and tab bar, a lit stage with a floor shadow under the cards, and a real material ladder (bronze/silver/gold with foil sheen and particles) tied to league standing. Fill the dead crest windows with lit backdrops, raise the type scale so the standings read at a glance, demote the create card visually, and push the legal footer out of the composition."

Open engineering follow-up (not visual): the leagues list now computes the competition ranking twice per request (current and previous week, for movement), including its lazy writes. A single computation needs per-week totals from `src/lineups/service.ts`.
