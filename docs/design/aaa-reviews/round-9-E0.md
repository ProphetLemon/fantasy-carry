# Round 9 — E0 menus and global UI shell (2026-12-08)

Two blind reviews of `aaa/e0` fd468b8 (the top 2800×360 of `E0/packs-top-casual@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E0-r9/pair-b040a1.png`, ours = B): **ours 6 (materials 6, lighting 6, typography 6, composition 7, polish 5, rarity 5) vs 3, clear. Impressed: no.**
- **Head-to-head, r9 vs r7** (`~/lol-fantasy-aaa/blind/H2H-E0-r7r9/pair-976031.png`; r7 from `BASE-a4ef099`, r9 = B): **r7 better, slight.** Both scored 6. r7 won on composition (7 vs 6) and polish (6 vs 5): "Keep the coherent single utility tray and the hex language."

**Decision: r9 is NOT merged; `feat/aaa-visual` keeps r7.** This is the second slight loss to r7 in a row (r8, r9). Each round fixed some of r7's weak points and introduced new regressions. **E0 r10 starts from r7 itself**, the shipped `feat/aaa-visual` version, and changes only the targeted points below.

**Principles settled this round** (the reviewers contradict each other on details):
1. **One tray.** The utility cluster is ONE recessed bevelled tray with internal dividers, as in r6 and r7. Never separate boxes: r9's four modules with different heights and radii were the main regression. The avatar wears the hex frame of the brand coin, never a square tile.
2. **One signal for new packs.** The ringed count badge on the pack icon, in one alert colour (an ember red with a dark ring, offset outside the icon's silhouette). The PACKS tab carries no separate mark: diamonds and stars on the tab were read as a duplicate signal or as noise in r7, r8 and r9.
3. **The active tab:** a metallic gradient with a specular top edge and an inner glow, plus the notch. No full gold outline on top of a lighter fill.

**Targeted changes for r10 (on r7):**
1. **The subtitle** (every round has flagged it: r7's tracked caps were illegible, r8's and r9's sentence case read as a web default). → `--font-meta` semibold, 14–15 px at 1400, ~75–80% ivory, light positive tracking, sentence case, no trailing period.
2. **The inactive tabs** lack contrast and affordance. → A warmer off-white at ~80%, recessed tab slots or a recessed rail, labels on the wordmark's optical midline.
3. **The title band's empty right half.** → A masked, lit material: the hex mesh with a radial falloff and a faint specular sweep, fading toward the title, plus the `.title-aside` slot for pages that have context to show (E4's packs page can fill it with the daily-card timer).
4. **The bar's material.** → A brushed or lacquered top rail with a 1 px specular edge and a darker bottom lip casting a soft shadow onto the band.
5. **The language control.** → The active option as a filled recessed pill with no nested border.
6. **The competition selector.** → The whole, uncropped logo filling ~70% of its cell's height, symmetric padding, the chevron in its own divided cell at the tabs' cap height. The fine print stays a maintainer decision (`round-7-E0.md`).

Reviewer's AAA direction (head-to-head, on r7): "Keep the coherent single utility tray and the hex language. Then give the bar a real physical build: a brushed-metal or lacquer top rail with a 1 px specular edge, a recessed tab channel, and silver-gradient inactive tabs. Use one unmistakable alert colour for both notification markers, make the subtitle legible, and fill the empty right half of the title band with lit material or contextual pack information."
