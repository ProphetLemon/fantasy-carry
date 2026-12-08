# Round 10 — E3 items (2026-12-08)

Two blind reviews of `aaa/e3` a200d67 (`E3/inventory-top-row@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E3-r10/pair-b5c45b.png`, ours = A, theirs = ref-09 top row): **ours 6 (materials 7, lighting 6, typography 6, composition 7, polish 6, rarity 6) vs 4, clear. Impressed: no.** (r9 was 7–5: reviewer variance.)
- **Head-to-head, r10 vs r9 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E3-r9r10/pair-5d4ff8.png`; r9 from `BASE-34a19eb`, r10 = B): **r10 7 vs r9 5, clear** (materials 7, lighting 7, typography 7, composition 7, rarity 7). "Keep the metal frames and medallions." r10 replaces r9 on `feat/aaa-visual`.

Recurring defects for E3 r11 (both reviewers, most important first):
1. **Equipped is now too subtle.** The designer warned about this. Equipped and available cards differ only by a small footer label, so the key inventory state does not read across the screen. → **Principle: equipped reads from across the screen, without a white halo.** A tier-tinted rim light or inner glow, a slight lift with a cast shadow, and a socketed footer plate on equipped cards; available cards a touch dimmer or desaturated.
2. **Title fitting.** "DAMAGE TO CHAMPIONS" runs almost edge to edge while "KILLS" sits alone in the same band; the faux small caps blur at this size. → A fixed inner margin, long titles one step smaller, short titles tracked out, in real uppercase of one weight with a thin 1 px under-stroke instead of a heavy shadow.
3. **The gold surface.** The stipple grain behind the text reads as dirt (head-to-head), and the sunburst reads as a stock gradient (vs SuperFantasy). → A smooth anisotropic sheen behind the text; grain only on the frame and the medallion surround.
4. **The cost coin's "COST" caption is still microscopic** (both reviewers, every round). → Coin in the tier metal with a larger numeral, and the caption at ≥ 10 px at 1400 or dropped (keep the accessible name).
5. **The role line in the goal box** ("⚡ MID") is tiny and low-contrast. → A small filled chip with the role icon at ~1.3×.
6. **The footer** is a flat dark bar that does not belong to the bevelled frame, and "25d" is ambiguous. → A recessed plate with the frame's bevel, and the timer as a lower-contrast chip labelled "25d left" (localised).
7. **Purple copies gold's structure** at lower contrast. → Per-tier ornament (corner caps, gem sockets), and a medallion halo whose intensity follows the tier, with a crisp rim and an inner shadow.
8. **Emblem lighting** (vs SuperFantasy): one top-left key light matching the frame bevels.

Reviewer's AAA direction (head-to-head, on r10): "Keep the metal frames and medallions, but make the equipped state unmistakable (rim light, lift, socketed footer plate) and clean the gold grain into a controlled brushed or foil sheen. Normalise title fitting across lengths and bring the role chip, cost coin and footer up to the craft of the frame, so every sub-element shares one material language."
