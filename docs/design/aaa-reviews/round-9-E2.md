# Round 9 — E2 lineup (2026-12-08)

Two blind reviews of `aaa/e2` ce77b97 (`E2/open-first-screen@1400`, with the round-13 card and the E0 r7 shell), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E2-r9/pair-68c123.png`, ours = B, theirs = ref-01): **ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 6, rarity 7) vs 3, overwhelming. Impressed: no.**
- **Head-to-head, r9 vs r8 under the same shell and card** (`~/lol-fantasy-aaa/blind/H2H-E2-r8r9/pair-f03d43.png`; r8 from `BASE-a4ef099`, r9 = A): **r9 7 vs r8 6, clear** (lighting 7 vs 5). "Keep the large portraits and the staged tray, which are its strengths." r9 replaces r8 on `feat/aaa-visual`.

**Two round-8 principles revised by the evidence.** Both reviewers rejected the same two r9 choices:
1. **The per-point socket meter reads as a barcode**: about 50 thin ticks of equal weight that strobe, and the one remaining point is invisible among them. → **Revised principle:** one solid bevelled glass fill with a lit leading edge and 4–6 major ticks. The remainder shows as ONE empty socket segment at the end of the fill, with "1 LEFT" locked to it. Warning colours only over budget.
2. **The full-size indigo "Saved" button reads as disabled**, and one reviewer calls the bar's hierarchy upside down (a finished state in the most prominent control). → **Revised principle:** the filled primary button exists only when there is an action to take (gold "Save" with unsaved changes). The saved state is a compact confirmed chip, green-tinted with a check, beside the action bar or the countdown. "Open 5 packs" never outranks Save.

Recurring defects for E2 r10 (both reviewers):
3. **Tray staging.** The spotlight cones repeat at one intensity behind every slot, like wallpaper; Rooster's halo bleeds past its card onto the frame; the cards sit high with an empty band below; ~10 px gaps. → Rarity-driven light (a strong bloom for gold, little for common), every halo clipped inside its slot, contact shadows. The cards centred vertically in the tray, with 18–20 px gaps.
4. **The title row floats** while everything below sits in panels. → Tie "LEC lineup", the week pill and "Open 5 packs" to the panel grid with a plate or a rule.
5. **Portrait scale.** r9 enlarges the card portraits from `board.css` (`scale: 1.27`), and the head-to-head praises the result. But a page overriding card internals breaks the card's own framing. → Follow-up for the card (E1): a page switch (e.g. `--card-portrait-scale`) that E2 then uses instead of the override.

Card scope (E1): the coach card reads as a second gold card (vs SuperFantasy), and its COACH tab overlaps the top bevel and the cost hex with a flat emblem (head-to-head). It needs its own frame family, dark steel with the tab above the frame. Pips under the names: tiny and touching the bevel.

Reviewer's AAA direction (head-to-head, on r9): "Keep the large portraits and the staged tray, which are its strengths. Replace the barcode meter with a single beveled fill that has a lit leading edge, and swap the save bar's hierarchy (saved becomes a badge, the next action becomes the filled button). Anchor the title and 'OPEN 5 PACKS' to the panel grid, and make the tray lighting rarity-driven (strong bloom for gold, little for common) instead of repeated cones."
