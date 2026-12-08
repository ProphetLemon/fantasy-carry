# Round 2 — E0 menus and global UI shell (2026-12-08)

Blind composite `~/lol-fantasy-aaa/blind/E0-r2/pair-99f11c.png` (ours = A: `E0/lineup-top-strip@1400` from `aaa/e0` adfdc72, with the ADR 0015 LEC logo in the competition switch; theirs = B: ref-01 cropped to 800×125). Fresh `opus #high` reviewer.

**Verdict: ours better, clear — ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 5, rarity 5) vs SuperFantasy 3. Impressed: no.** (r0 6–4, r1 6–4.) The reviewer: "The hierarchy is already right … What's missing is material finish."

**Parent synthesis on two asks the rules or the asset rule out:**
- **The competition logo on "a dark recessed well".** The LEC logo is dark navy on transparent and would disappear on a dark well. → Keep a light plate for legibility, but make it a recessed physical object: an inset metal bezel, a soft inner shadow and a muted (not pure white) plate tone. Make it the "context" group of the tray.
- **"A subtle '+'" on the pack counter.** A "+" reads as "buy more", and packs can never be bought (non-negotiable). → No "+". The counter is a link to the packs page, with a hover/press state and an accessible label ("5 unopened packs").

Our-side defects (reviewer's words, most important first):
1. The title band's diagonal hatch fills the strip at the nav bar's contrast, so the layers merge and the texture is louder than the title. → Hatch opacity −60%, faded toward the edges; a rim-lit bevel and a drop shadow on the nav so it sits on top.
2. The PACKS dot floats above and right of the "S" and clips the tab's text box. → Anchored to the tab's top-right with a fixed offset, a dark outer stroke, the count number (or a pulsing glow, static under reduced motion).
3. The active tab plate has no top highlight; its radius differs from the tray. → A 1 px top inner highlight, a soft gold bloom under the chevron; one corner radius for the tab plate, tray and WEEK tag.
4. The tray packs the logo, caret, counter, EN/ES and avatar with uneven gaps; the logo is "a flat white sticker". → Two groups (context: competition | player: packs, language, account) with a vertical divider and one shared padding; see the synthesis for the logo.
5. The pack counter numeral is large and competes with the brand; the icon is plain. → Numeral at tab-text size, an embossed icon with a specular highlight, a hover state. *(No "+": see the synthesis.)*
6. EN/ES: active "EN" only slightly lighter. → The active language in the active tab's gold accent, or one globe dropdown.
7. Brand: "FANTASY" (light) and "CARRY" (bold gold) have mismatched baselines and tracking. → One tracking value, aligned cap heights, a subtle metallic gradient on "CARRY" matching the badge.
8. Title: "LEC LINEUP" sits tight to the left and bottom; the WEEK tag is a flat yellow chip. → ~8 px more vertical padding; a slight bevel or embossed foil edge on the tag.

Reviewer's AAA direction for ours: "Calm the hatch textures. Add rim highlights and real drop shadows between the nav and the title layers. Use one radius and stroke system for tabs, pills and tags. Turn the coin, badge and WEEK tag into embossed metal or foil with specular highlights. Give tabs icons and hover or press states. Integrate the notification badges properly, and put the competition logo in a dark recessed well. Then it would read as a crafted game frame rather than a well-styled web header."
