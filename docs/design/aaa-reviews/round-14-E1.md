# Round 14 — E1 card (2026-12-08)

Two blind reviews of `aaa/e1` d9089c7 (`E1/tier-ladder@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E1-r14/pair-0a2a62.png`, ours = A, theirs = ref-07 top row): **ours 6 (materials 6, lighting 6, typography 5, composition 6, polish 5, rarity 7) vs 2, overwhelming. Impressed: no.**
- **Head-to-head, r14 vs r13** (`~/lol-fantasy-aaa/blind/H2H-E1-r13r14/pair-9c897f.png`; r13 from `BASE-a4ef099`, r14 = B): **r14 6 vs r13 5, clear**: materials 7, rarity 7, every axis ahead. "B already has tier-colored backdrops, larger role badges in the tier color and richer gold filigree." r14 replaces r13 on `feat/aaa-visual`.

Recurring defects for E1 r15 (both reviewers, most important first):
1. **The portrait sits in the window like a sticker**: a hard-edged rectangle with no inner shadow, no varnish and no frame lip, and the jerseys are sliced at chest level. → A 2–3 px inner shadow and a top-edge specular strip, the frame's inner bevel overlapping the photo by a few pixels, and a 10–15% dark fade into the name plate below the engraved rail. On the highest tiers, consider letting the head or shoulders break the frame.
2. **One controlled backdrop system.**
   - Gold's sunburst rays and purple's diagonal stripes are high-contrast and fight the head silhouettes, and gold's white jersey still blows out.
   - The common tier's backdrop is still near-black, with dark hair on a dark field.
   - → A soft radial in the tier colour behind every head, with any geometry (rings, streaks, rays) kept at or below ~15% opacity, and a darker centre behind the shoulders.
   - → A rim light on hair and shoulders in every tier.
   - → A cool steel-grey brushed gradient with a cold rim light for the common tier.
3. **The team plates are generic rounded web pills**, identical on every tier, with text too small to read. → Angular engraved plaques that match the frame geometry, with a tier-metal rim. Text about 20% larger; foil lettering on purple and gold.
4. **The name lettering does not escalate.** Both reviewers see the same flat fill on common and legendary, so r14's foil sweep is too faint. → A visible metal gradient per tier with a 1 px inner highlight; real gold foil on the legendary.
5. **Gold's "12" is cramped** against the hexagon's inner edge, with a stroke weight unlike the single digits. → A condensed digit set for two digits, optically centred, with the stroke matched.
6. **Portrait scale is inconsistent**: CAPS is larger and off-centre. → Normalise every crop to the same eye distance and centre line, with consistent headroom.
7. **Sockets and slots.** The sockets read as holes, not gem settings (inner shadow, rim highlight and a faint empty-gem refraction needed). Empty socket tabs on the common and green tiers look like a missing asset. → A tab only where the card has slots, or greyed slots on every tier; never an empty tab.
8. **Silhouette and badges.**
   - Silhouette escalation is still weak below purple.
   - The badges' size and stroke vary by tier: one badge component, with only the material per tier.
   - The divider terminals beside the gem are thin noise at card size: a simpler, symmetrical bevelled flourish.

Reviewer's AAA direction (head-to-head, on r14): "To ship at AAA it needs disciplined portraits (one consistent crop and scale, rim light, a calmer legendary burst), a lit backdrop for the common tier too, a faded portrait-to-plate transition, tactile sockets and team plaques, and foil or embossed lettering that escalates with rarity, so the gold card feels like a holo chase card and not a recolor."
