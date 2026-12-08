# Head-to-head — E8 results, our round 2 vs our round 3 (2026-12-08)

Why: E8 r3 scored 6 against SuperFantasy after r2 scored 7. Before deciding whether r3 regressed, a fresh blind `opus #high` reviewer compared our two versions directly. The same rubric was used, and the reviewer was told they are two candidate designs of one screen.

Composite `~/lol-fantasy-aaa/blind/H2H-E8-r2r3/pair-6cad5d.png` (A = r3 `aaa/e8` 2520142; B = r2 bf4d6a5; key in `~/lol-fantasy-aaa/.keys/H2H-E8-r2r3.json`).

**Verdict: r3 better, slight — r3 6 (materials 6, lighting 6, typography 7, composition 7, polish 6, rarity 6) vs r2 5 (typography 5, composition 6, polish 5).** The r3 vs SuperFantasy drop (7 → 6) was reviewer variance, not a regression. r3 ships, merged into `feat/aaa-visual`.

**Method, now part of the loop.** When an element's score against SuperFantasy drops, run a blind head-to-head of the new round against the previous one before merging, and merge only the winner. Variance between fresh reviewers is about ±1 overall.

Remaining defects the head-to-head reviewer saw in r3 (to merge with `round-3-E8.md` for E8 r4):
- The MVP badge sits over the portrait ring and hides the face. → Inline after the name, or a ribbon tab on the row's left edge.
- The hero numeral needs a bloom behind it, an inner vignette, and a framed bezel with corner pieces.
- All role tiles are the same grey square. → One five-colour role key at equal brightness and saturation, with distinct glyphs; a distinct coach row.
- The bar's hard white end tick reads as a scrollbar thumb. → Drop it; a lit top edge; fill colour by score band.
- The selected week is still weak and locked weeks share the finished weeks' navy. → A raised selected tile; locked tiles dimmed and textured.
- The sparkline sits low and cramped, and its gold "4" axis label competes with "4TH". → Larger, raised, a faint baseline grid.
- The footer disclaimer is in a plain UI sans and the CTA is flat. → The house secondary style, and a bevelled CTA with a pressed shadow and sheen.
