# Round 6 — E0 menus and global UI shell (2026-12-08)

Two blind reviews of `aaa/e0` 795a61c (`E0/packs-top-strip@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E0-r6/pair-5fbeb4.png`, ours = A): **ours 6 (materials 6, lighting 6, typography 6, composition 6, polish 5, rarity 5) vs 4. Impressed: no.**
- **Head-to-head, r6 vs r5** (`~/lol-fantasy-aaa/blind/H2H-E0-r5r6/pair-d925d0.png`, r6 = B): **r6 6 vs r5 5, clear.** r6 replaces r5 on `feat/aaa-visual`.

**Flagged by both reviewers this round (act on these):**
1. **The competition mark is illegible**: "a grey smear", micro-type. Recurring since r3. → At least ~28 px tall in the bar (a taller cell is fine). Otherwise use a symbol-only variant if Leaguepedia offers one, through the logo pipeline's candidate list, with the ADR 0015 safeguards. The full name goes in the tooltip and the accessible name. Never shrink the wordmark into a smear.
2. **The active language's blue fill** introduces a blue used nowhere else. → The gold accent (underline or engraved state) for the active language.
3. **The PACKS notification** still crowds the "S" and looks like a generic web dot. → A faceted gem pip with its own specular highlight, anchored to the tab's top-right corner with 2 px of clearance.
4. **The right cluster** still mixes framing languages (a dark pill, a gold coin, a blue chip, a round avatar; the pack icon and coin unframed). → One recessed tray, one socket style per cell, the count inside its tile as a coin or pip, the avatar in a metal ring matching the brand badge.
5. **The active tab plate is flat**: an even fill, no top bevel; the glow bleeds evenly. → A 1 px top highlight, a vertical gradient, and a falloff glow cast down into the title band.
6. **Inactive tabs**: low-contrast lavender with uneven rhythm. → Equal padding, ~70% white. *(Glyphs on the one-bar layout: one reviewer asks for engraved dividers and glyphs, the other for no icons or dividers. Principle: no icons or dividers on desktop; glyphs on tablet and phone only. Rhythm and contrast carry the row.)*
7. **The title band material**: a flat gradient with a pasted icon; the right two-thirds empty. → One crafted piece with the nav (an engraved slate or cloth banner with a lower bevel and an inner shadow under the bar); the section emblem in a socket or medallion; a light pool behind the title anchored to the active tab. Unify the gold across the brand hex, pack icon and coin.
8. **Brand**: the diamond after "CARRY" reads as a stray glyph. → Remove it, or make it a full-height divider flourish; brand-to-first-tab gap equal to the tab spacing.
9. **Subtitle pairing**: the plain humanist sans reads as web copy. → Tracked small caps at reduced opacity, ~15 px at review scale, ~6 px below the headline.

Reviewer's AAA direction (vs SuperFantasy): "Unify everything into one forged object. The nav bar, title band and right-hand control capsule should share one material system: bevelled metal edges, consistent inner sockets, one gold accent language with no blue chip fills. The lighting should be motivated, with a specular sweep concentrated on the active tab, a cast shadow from the bar onto the title band and falloff toward the ends."
