# Round 0 — E4 packs and the reveal (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E4-r0/pair-783564.png` (ours = B: `E4/opened@1400` from `feat/aaa-visual` 03d87c4, shots in `~/lol-fantasy-aaa/shots/R0-E478/E4`; theirs = A: ref-05, their promotional fan of cards with "¡ÚNETE!"). The references have no pack-opening screen, so this compares "receiving cards" approximately, and the reviewer was told the two are not the same moment. Fresh `opus #high` reviewer.

**Verdict: SuperFantasy better, clear — ours 3 (materials 6, lighting 3, typography 5, composition 3, polish 5, rarity 6) vs theirs 5. Impressed: no.** E4 had never had a designer. The reviewer: "the card frames are better crafted than the screen around them, which reads like a confirmation page."

Our-side defects (reviewer's words, most important first):
1. The reward has no stage: four ~120 px cards in a row pushed to the right edge, on the same flat navy as the page, with the same weight as the form-like text. → A full-width reveal stage: cards centred at 2–3× size, a spotlight or radial bloom, a floor reflection, the best card in the middle, raised and larger.
2. The "Pack opened" banner lists the contents as prose ("Serin (Mid, Gold). Naak Nako (Top, Gray)…"), "a system log". → One celebratory headline ("5 new cards") and a small rarity tally with icons. *(Keep the full list for screen readers: visually hidden or a live region, never removed.)*
3. The item reward ("Dragons") is a flat text panel with a thin blue left border, "a form field next to the metal cards". → Render it with the E3 item card component in the same row.
4. Calls to action sit at the far left under the item box, with a large dead area between the item and the cards. → One primary CTA centred under the row; secondary actions as text links.
5. Three CTAs in mismatched styles. → One button system (E0's shared family), the primary in gold or bevelled metal.
6. Rarity at a glance: gold stands out only by hue and a small crown; the two grey cards look identical; green reads weakly. → Escalate per tier in the staging: a foil sweep, outer glow, particles and larger scale for gold; a tinted rim light for green; matte grey.
7. Flat navy background, no vignette, key light or shadow. → A dark vignette, one strong top-left key light matching the bevels, contact shadows under the cards.
8. "Weekly pack" and "LEC, new: 5" in a generic web sans. → The display face with a metallic treatment, the count as a large numeral badge.
9. NAAK NAKO set smaller and more condensed than the other names. *(Card scope, E1.)*
10. The legal line "Packs, cards and items can never be bought, sold or traded." sits inside the reward area, and the footer takes ~15% of the viewport. → Move the line to the packs page's footer area (it must stay visible on the packs pages), and push the footer below the fold here.

The reveal animation itself (`reveal-frames`, `sealed-pointer-frames`) is not judged by a still composite. Self-check it frame by frame and with reduced motion.

Reviewer's AAA direction for ours: "Replace the web-page layout with a dedicated reveal stage: a darkened, vignetted scene with the cards centred at hero size; the best card in the middle, raised, foiled and glowing; lower tiers progressively plainer; the item shown as a real card in the same row; no prose list of contents; a single centred beveled primary button below."
