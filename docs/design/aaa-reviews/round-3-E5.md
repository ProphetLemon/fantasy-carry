# Round 3 — E5 collection (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E5-r3/pair-a417fd.png` (ours = A: `E5/players-first-screen@1400` from `aaa/e5` f34c62b, round-7 card, real LEC roster; theirs = B: ref-07). Fresh `opus #high` reviewer.

**Verdict: ours better, overwhelming — ours 6 (materials 7, lighting 6, typography 6, composition 6, polish 6, rarity 6) vs SuperFantasy 2. Impressed: no.** (r0 2–5, r1 6–3, r2 6–3.)

Our-side defects (reviewer's words, most important first):
1. The first viewport is "a uniform wall of gold": 12 cards with the same frame, glow and bevel, no focal card. → A hero treatment for the first band (one larger featured or newest card, or a per-card sheen offset); less gold bloom at rest so hover/selected can be brighter.
2. Top shell: tiny thin nav on a flat band, the active tab only underlined, "Competitions" floating alone at the right. *(Global shell, owned by the E6 designer; the reviewer also suggests docking "Competitions" as a context selector beside the "LEC cards" title.)*
3. Filter row: the two pill groups have different internal padding; the gem counters float in empty space; the "Ready to raise" CTA is a different shape language (bright flat yellow). → One recessed tray on one baseline with a single pill radius; gem counts and CTA grouped as one "upgrade" module; the CTA a framed metal plate matching the card frames instead of a flat fill.
4. Left rarity rail: the bottom ~60% of the banner is an empty dark field with a faint watermark; "Gold" in a small low-contrast serif weaker than the card names. → Shorten it to its content or make it a sticky section header; "Gold" in the display face at card-name size with a foil fill, plus owned/total for the tier (e.g. 12/20).
5. Under each card: the sockets and the ×2 copies chip sit on the bottom bevel and partly overlap it; row 1 chips nearly touch row 2 cost badges. → The copies count as an embossed tab in the card's bottom-right corner, 8–12 px more row gap. *(Sockets inside the nameplate are card scope.)*
6. Card face: the reviewer reads the role twice (top-right roundel and nameplate icon) — the top-right is the club logo, but wordmark logos are unreadable at grid size; team line small and low-contrast. *(Card scope: E1 round 8 makes logos crisp or falls back to a monogram.)*
7. Bottom edge: Purple is cut mid-card with no fade, and its header is a flat lilac block unlike the ornate Gold rail. → A bottom scroll fade; every tier header built the same way in its own material.

Mandatory accessibility fix (parent, not reviewer): cards with spare copies became keyboard tab stops and their detail box cannot be dismissed with Escape (WCAG 2.2 SC 1.4.13 "Content on Hover or Focus"). Make it dismissible with Escape (a small handler in `public/js/app.js`, no inline script) or not a focus-revealed overlay.

Reviewer's AAA direction for ours: "Break the uniform gold wall. Give the collection a hero or focal moment, and differentiate materials within and between tiers by intensity, not only hue. Rebuild the thin web-style nav and filter bar as a single crafted game shell with consistent pill radii and an integrated upgrade module. Turn the empty rarity banner into a compact foil header with tier progress, and put copy counts and pips inside the card frame so the rows breathe."
