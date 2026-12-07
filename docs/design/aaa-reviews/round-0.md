# Round 0 — blind baseline against LVP SuperFantasy (2026-12-06)

One fresh `opus #high` reviewer per element, blind (A/B random, key kept by the orchestrator), rubric in `RUBRIC.md`. Composites built from the V1 harness baseline and SuperFantasy press screenshots (kept outside the repo). Keys revealed after the verdicts. Only OUR side's defects are kept here: they are the designers' briefs. Never copy SuperFantasy's look (game-design §12); beat it with our own craft.

| Element | Ours | SuperFantasy | Verdict |
|---|---|---|---|
| E1 card (row gray→gold vs ref-07 top row) | 3 | 4 | lost, slight |
| E2 lineup first screen (vs ref-01) | 3 | 5 | lost, clear |
| E3 item cards / inventory (vs ref-09) | 2 | 6 | lost, overwhelming |
| E5 collection (vs ref-07) | 2 | 5 | lost, clear |
| E6 leagues (vs ref-02) | 4 | 3 | won, slight — nobody impressed |

## E1 — card
1. Team name wraps mid-word ("Stormcaller / s") → never break a word; full-width affiliation line or ellipsis.
2. Flat navy fills + thin strokes = "web dashboard tiles" → layered physical card: bevelled outer frame (top-left highlight, bottom-right shade), recessed inner panel with inner shadow, fine grain.
3. No lighting → contact shadow, thin top rim light, gloss band on high tiers.
4. Gold divider reads as hazard tape; flat yellow header slab → engraved filigree rule, brushed-gold plate with moving foil sheen and embossed star.
5. Champion art is a small square → full-bleed top 55–60% with gradient fade into the name plate; name on the plate.
6. Silhouettes and heights differ by tier → one silhouette and height; tier by material and ornament.
7. Literal tier words, lowercase "cost 12" → cost gem/coin with display numeral; tier by material + ornament (accessible name kept for assistive tech and forced colors).
8. Captions clipped under cards → reserve space or on-card copies badge.
9. Item slots look like checkboxes + redundant "Item slots: 3" → recessed sockets with inner shadow and metallic lip; text only for assistive tech.
10. Noisy hatch dividers → tier-tinted engraved rules.
Direction: "one shared physical card silhouette with full-bleed champion art, a bevelled metal frame whose material escalates by tier (matte iron, polished steel, sapphire glass, amethyst crystal, foiled gold with an animated sheen and grain), contact shadows and rim light, the cost as a gem badge, recessed item sockets… rarity is felt through material, not read as text."

## E2 — lineup
1. Reads as a settings form; the card row (~25% of the height) starts below the middle → card row is the hero under the title, cards ~2× taller; help text into a "?" tooltip; packs banner → badge on the Packs tab.
2–5. Card surface, tiny art, mid-word team wraps, rarity only by stroke hue → the E1 card at hero scale.
6. Cost meter "47 / 48" looks like a barcode of hatched ticks → solid filled capsule, gradient, glowing leading edge, amber/red near the cap, big numerals.
7. An outlined "Change" button under every card → the card itself is the target (hover lift, swap icon in a corner; keyboard and no-JS still work).
8. "Save lineup" small flat cream rectangle → full-width/centred primary button with bevel, glow, disabled/dirty state; save state echoed in the header.
9. Lock bar flat, lock date tiny → framed timer module, clock glyph, segmented digits, pulse near the lock (static under reduced motion).
10. Coach card "NVS" text box → crest-style emblem frame.
11. One sans at 4–5 sizes, ~7 px labels → display face for names/numbers, min 11 px labels, tracked small caps.
Direction: "Rebuild the screen around the cards… a strong filled cost capsule and a framed countdown timer above the row, and one large primary save button below it… a textured, lit background so the screen reads as a game, not a form." Opponent's strength: stage-like composition on a textured arena background.

## E3 — item cards and inventory
1. "Admin-table rows, not collectible objects" → portrait item cards with a central emblem medallion (ORIGINAL SVG glyph per stat — never Riot item art), bevelled frame, grained inner panel with vertical gradient.
2. Rarity only by a stripe and a 10 px label → rarity as material: animated foil sweep (gold), iridescent edge (purple), brushed metal (blue), matte (green); tinted card; rarity gem.
3. Point value floats; "cost 3" tiny → value in a rarity badge in a fixed corner; cost as a labelled coin/pip.
4. Names are just the stat ("Kills" ×3) → prominent target/role line with a 16–20 px role icon.
5. Body repeats the value; the threshold is buried → large goal line ("≥ 9.0 AST / game"); full sentence for assistive tech.
6. Footer crammed; "Equipped on a lineup" wraps and breaks the layout → fixed footer: status pill left, clock + relative time right, exact time on hover.
7. 1 px gutters, table feel, uneven rows → 12–16 px gutters, shadows, fixed aspect ratio.
8. One odd timestamp ("Thu 18 Feb, 07:59") looks like a bug → consistent relative countdown; an urgent state for items expiring soon.
Direction: "a fixed portrait format with a rarity-tiered material frame, a central stat emblem, a dominant point-value badge, a large goal threshold line, status and expiry as icon pills… make the gold +25 cards unmistakably precious from across the room." Opponent's weaknesses to beat: tiny low-contrast body text, empty lower third, inconsistent icon styles, flat NEW ribbon, no lighting.

## E5 — collection
1–3, 6–7. Flat gold "form field" frames, tiny art, mid-word wraps, crowded micro text, tape dividers → the E1 card.
4. "Copies…/Spare copies…" sentences outside the card; uneven cells → on-card copies badge ("×2"), spare copies as a gem row; equal cell heights.
5. Grid left-aligned using ~70% width → centred or full-width with larger cards.
8. Plain "Gold (12)" headings → tier crest headings; animated sheen for top tiers.
9. Filter chips/tabs: thin boxes, mismatched widths, flat white selected → segmented control, one height/radius, lit selected state, role icons.
10. "Cards you can raise a tier: 12." thin bar → full-width call to action with an upgrade icon linking to those cards.
Also: hover lift-and-glow; "new" state.

## E6 — leagues and ranking
1. Plain form page: flat fills, 1 px strokes → layered league cards (bevel, gradient, lit top edge, shadow) on a subtly patterned, vignetted background.
2. League cards are text-only → original monogram emblem from the league name, member progress bar (7/20), the user's league rank as a display numeral, hover/selected states.
3. Content hugs the left half; create panel misaligned → full-width 2–3 column grid with an aligned create tile, or two panes.
4. "Create a league" permanently open → a ghost "Create league" tile revealing the form (works without JS).
5. Accidental-looking notched cream button → one consistent shape language across cards, tabs and buttons.
6. General/Leagues toggle like a default form control → proper tab bar with a lit active indicator.
7. Footer as heavy as the content → lower contrast/size, compact, more distance (Riot notice and Leaguepedia attribution stay complete and legible).
8. Micro text for member counts and "Owner" → display face for titles/league names, larger metadata, an "Owner" pill.
9. Plain desktop nav → lit active indicator and icons.
Also: the general ranking table and the league page at the same level.
