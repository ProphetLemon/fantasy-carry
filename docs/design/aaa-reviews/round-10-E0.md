# Round 10 — E0 menus and global UI shell (2026-12-08)

Two blind reviews of `aaa/e0-r10` f0c6940 (the top 2800×360 of `E0/packs-top-casual@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E0-r10/pair-503684.png`, ours = A): **ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 5, rarity 5) vs 3, clear. Impressed: no.**
- **Head-to-head, r10 vs r7** (`~/lol-fantasy-aaa/blind/H2H-E0-r7r10/pair-9b2a77.png`; r7 from `BASE-a4ef099`, r10 = B): **r10 better, slight: 6 vs 5** (typography 6 vs 5, polish 6 vs 5, rarity 6 vs 5). "Keep the structured tray, the legible subtitle and the honeycomb." r10 replaces r7 on `feat/aaa-visual`, after r8 and r9 had lost to it.

What r10 changed on r7 (`round-9-E0.md`):
- **One signal for new packs.** The ember count disc shows everything waiting to be opened (`nav.badge`: unopened packs plus the ready daily card, from `waitingFor`). Its tooltip and accessible name come from `nav.waiting`, and the disc is hidden at zero. The PACKS tab carries no mark.
- **The competition logo** stays whole at round 7's 48 px, in a taller cell, so the bar is 8 px taller.
- **Surfaces and type:** a semibold sentence-case subtitle, a recessed tab rail, a lit hex mesh in the band, a brushed top rail and a filled language pill.

Recurring defects for E0 r11 (both reviewers, most important first):
1. **Gold is not rationed.** The solid gold EN pill competes with the brand, the active tab and the count. → **Principle: ranked gold.** The brightest gold with a specular glint only on the active tab, its notch and the brand. Structural rules and rims are antique gold. The selected language is an indigo plate with a gold border, or a darker gold with a light text edge.
2. **The cluster is cramped.** The selector's chevron crowds the counter, and the logo sits tight against its edge. Both reviewers ask for two groups. → **Principle (refines "one tray"):** two trays of ONE family, same height, radius, stroke and inner shadow. One holds the context (competition selector, 8–10 px padding, chevron merged into the button). The other holds the account (count, language, avatar). A 16–24 px gap between them, an even 8–12 px rhythm inside. Never four separate boxes.
3. **The red count badge is about 8 px and clipped** against the icon frame. → A ~14 px pill with a 1 px dark stroke and a white numeral, offset outside the frame, with a soft glow.
4. **The active tab's glow bleeds unevenly into the band.** → A tight, symmetric glow centred on the notch (or a clear cone from it), plus a 1 px top rim light and a warmer inner gradient on the active plate.
5. **The honeycomb starts hard** at ~60% of the width, like stamped wallpaper. → A radial mask with a real falloff, a few cells catching a faint gold rim near the emblem side.
6. **"LEC PACKS" is flat type** next to the bevelled emblem. → A subtle vertical gradient, a 1 px dark outline or a slight emboss, a tighter gap to the subtitle.
7. **One corner-radius token** for the tray, the active plate and the selector.

One-offs, not acted on:
- fewer hexagons (one reviewer would make the avatar circular, while the head-to-head reviewers keep praising the hex language);
- the language switch moved into the profile menu.

Reviewer's AAA direction (head-to-head, on r10): "Keep the structured tray, the legible subtitle and the honeycomb, but simplify the layering. Ration the gold so only the active tab and the brand glow. Redraw the red '3' badge into a readable pill that fits the palette. Add rim light to the active plate and the title type, and mask the honeycomb so the band has real depth and a focal falloff instead of a flat pattern."
