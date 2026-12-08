# Round 2 — E8 week results (2026-12-08)

Blind composite `~/lol-fantasy-aaa/blind/E8-r2/pair-f357a0.png` (ours = A: `E8/final-first-screen@1400` from `aaa/e8` bf4d6a5, with the E0 round-2 shell; theirs = B: ref-10). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 7 (materials 7, lighting 6, typography 7, composition 7, polish 6, rarity 6) vs SuperFantasy 2. Impressed: no.** This is the first 7 for results (r0 lost 3–4, r1 6–2). The reviewer: "The structure is already a real game results screen. What it needs is unified material and lighting."

Our-side defects (reviewer's words, most important first):
1. The selected week is a flat pale periwinkle fill: "a web control", clashing with the gold active language of the nav tab and the total. → A dark inset tray with a gold rim, gold under-glow and a gold notch, so "active" looks the same everywhere. *(This supersedes r1's "a colour distinct from the best-slot gold". One active language matters more; the MVP row keeps its foil plate, which is distinct.)*
2. Week 5–6 are only a lock and tiny "UPCOMING", about a third of the strip dead; cells left-aligned without dividers. → Centred cell content, hairline separators, locked weeks as dimmed frosted tiles with their lock date.
3. The total plate's brushed metal is almost uniform; "BEST SLOT TOP +38.2" is tiny and floats. → A radial key light behind the numeral and a vignette; a darker bevel or cast shadow under the numeral; the subline as a small gold pill tied to the MVP row.
4. The sparkline is hair-thin and low-contrast; "/ OF 20" and "562.3 SEASON POINTS" small and grey. → A thicker chart with a filled area and week ticks matching the strip; "562.3" as a secondary hero number.
5. Secondary text (team names, "COACH: NUKEDUCK") ~7–8 px at review scale; the MVP badge tiny. → ≥ 11 px secondary text at the review scale; MVP as a proper gold foil badge beside the portrait.
6. Role glyphs in the row gutter use different hues and fill styles: "clip-art"; portraits small with flat strokes. → One glyph set at one stroke weight in matching bevelled sockets; larger portraits with a rarity-coloured rim.
7. Flat one-tone score bars; the lilac bars barely differ. → An inner track shadow, a gradient fill with an end-cap highlight, bars graded by performance tier.
8. The lock bar is a flat gradient; "SET YOUR LINEUP" a plain gold rectangle; the provisional note ~7 px. → The CTA in the hero plate's bevel and emboss language, using the shared button family; the note at a readable size inside the frame.

Reviewer's AAA direction for ours: "one gold-rim language for every active state (nav, week tile, MVP, CTA); a lit, vignetted hero plate with a cast shadow on the numeral; bigger, legible secondary type; one family of socketed role icons; and performance-graded, dimensional score bars. It also needs a celebratory treatment of the MVP row (foil sheen, a larger portrait) so the best slot feels like the reward of the week."

Cross-element note for E0/E7: `public/css/pages.css` redefines the shell's `--gold-plate` with a texture, which greys the title band's gold tag on other pages. E8 restored it under `body:has(.wr)` only. Fix the leak at its source in E7's next round, keeping the variable scoped to the landing.
