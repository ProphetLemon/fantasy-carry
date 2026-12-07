# Round 0 — E0 menus and global UI shell (2026-12-07)

Added as an element after the maintainer asked: "No pones como elemento a valorar los menus/UI?" Until now the shell (header, navigation, buttons, footer) was only judged incidentally inside the E2, E5 and E6 composites.

Blind composite `~/lol-fantasy-aaa/blind/E0-r0/pair-d3a1bd.png`. Ours = A: the top 437 px of `E2/open-first-screen@1400` from `aaa/e2` c70cbb5, cropped as `~/lol-fantasy-aaa/shots/E0-r0/lineup-top@1400.png`. It shows the global shell from E6 r4 and the lineup title plaque. Theirs = B: ref-01 cropped to 800×125, the top bar with the match ticker, brand, nav, gift, notifications, currency and user, plus the page title. Fresh `opus #high` reviewer.

**Verdict: ours better, clear — ours 6 (materials 6, lighting 5, typography 6, composition 6, polish 5, rarity 5) vs SuperFantasy 4. Impressed: no.**

Our-side defects (reviewer's words, most important first):
1. The right side of the bar holds only COMPETITIONS, so the shell does not show who the player is or what they own. → A right-hand cluster: avatar/profile chip, the pack wallet, settings. **Constraints:** the game has no currency, store or purchases (non-negotiable rule), so there are no coin/gem capsules and no "+" buy buttons. There is no notification system either, so no bell unless a real feature backs it. The analogues are a profile chip (account and privacy), unopened packs, and the language switch.
2. The brushed-metal texture is strong horizontal streak noise edge to edge, "a texture fill, not a crafted bezel", and it competes with the labels. → Grain contrast −50%; a real bevel (1 px top highlight, darker bottom lip, inner shadow) and a slight vertical gradient so the bar reads as a lit plate.
3. The pack count appears three times: the PACKS tab badge, the badge on the "Unopened packs: 5. OPEN PACKS" button, and its text. → Keep the tab badge; the page CTA becomes one bold "OPEN 5 PACKS" with a glow/pulse.
4. The active tab is a gold-bordered dark pill with no connection to the page below. → A gold underline or a downward notch that bleeds into the title panel, a soft gold bloom behind the label, inactive tabs dimmed to ~60%.
5. The title "LEC lineup" is in sentence case while the nav is all caps condensed; the title slab uses the same material as the content panels. → One case rule (caps) and a title band with its own material (a darker recessed plate with an engraved headline). *(Title plaques are per page: E2, E5 and E6 adopt the rule.)*
6. Brand mark: the FC coin and wordmark sit at nav-label size and weight and do not anchor the bar. → A real lockup: a larger emblem, a two-weight or foil wordmark, a divider before the nav. *(Our own brand only; no Riot or competition marks.)*
7. Tab icons are thin generic glyphs next to heavy condensed labels. → Custom filled icons at the labels' stroke weight, or no icons.
8. The "?" circle, COMPETITIONS and the title-row CTA use different radii and borders. → One button family: primary gold, secondary outlined, round icon.

Reviewer's AAA direction for ours: "Calm the brushed-metal noise into a properly bevelled, top-lit plate. Add the missing right-hand cluster (avatar, currency or pack wallet, notifications, settings). Merge the duplicated pack counts into one pulsing primary CTA. Build a branded logo lockup. Link the active tab to the page with a notch or glow. Give the title band its own recessed material and a consistent uppercase display type rule."

Scope of E0 for its writer: `base.css`, `layout.eta`, shared button, tab and segmented components, the phone bottom bar, the footer, and the shared dialog, toast and empty/error states. The blind comparison is the desktop top strip against ref-01's. Phone and components are self-checked, because the references have no equivalent.
