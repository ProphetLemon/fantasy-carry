# Round 2 — E7 landing (2026-12-08)

Blind composite `~/lol-fantasy-aaa/blind/E7-r2/pair-12286c.png` (ours = A: `E7/landing-first-screen@1400` from `aaa/e7` 5b3c40a; theirs = B: ref-04). Fresh `opus #high` reviewer.

**Verdict: ours better, clear — ours 7 (materials 7, lighting 7, typography 6, composition 7, polish 6, rarity 7) vs SuperFantasy 4. Impressed: no.** This is the first 7 for the landing (r0 lost 4–6, r1 6–4).

Our-side defects (reviewer's words, most important first):
1. The nine cards stand in a flat, evenly spaced row, "a product lineup, not a hand being shown". → An arc (about ±12° rotation; centre card raised and scaled ~1.15×; outer cards lower and slightly defocused) so the gold centre card is a true hero. *(Keep every name readable: r1 penalised fragments.)*
2. The floor reflection is almost as opaque as the cards and cut hard by the viewport. → Fade to 0 within ~25% of card height with a gradient mask, a soft contact shadow, ~24 px of room above the fold.
3. Headline: both lines in the stock condensed face; the white line a plain fill; no shared lockup. → A subtle cool gradient and inner shadow on the white line, tighter leading, a custom touch (an angled cut on a letter, or a small gold rule) so it reads as a logotype.
4. "PLAY FREE" undersized next to the headline; dark-brown label on gold with low contrast and weight. → ~1.25× scale, a heavier near-black label, an idle sheen or glow pulse (static under reduced motion), a stronger bloom from the stage light.
5. The sub-CTA row (CLOSED ALPHA pill and privacy link) is ~9–10 px, off the button's axis, on mismatched baselines. → Centred under the button, matched baselines, ≥ 12 px (the privacy link may move to the footer only if it stays reachable before sign-in).
6. Team names on the fan cards ~6 px; rarity glyphs almost invisible. → On the landing fan, hide the team line and show the large name and the rarity crest, or scale the cards up. *(Use the card's own switches. Ask the card designer for a `--card-team` switch rather than overriding card internals.)*
7. Top bar: COMPETITIONS, EN ES and SIGN IN use three chip styles; the gold SIGN IN competes with the main CTA; the lockup is small. → E0 scope: one chip height and radius; SIGN IN secondary on the landing. *(The E7 designer had already flagged the second gold button.)*
8. The background curtain and shafts are generic and slightly muddy; the beams do not land on the cards. → Aim the main spotlight cone onto the gold card, dust motes in the beams, a darker outer vignette.

Reviewer's AAA direction for ours: "Turn the flat card row into a cinematic arced hand with depth of field and a single spotlight landing on the rare gold hero card, fading reflections and contact shadows; build the headline into a true logotype-grade lockup with material on both lines; give the CTA real presence (bigger, idle sheen, bloom); and enforce one chip system and legible minimum type across the nav and sub-CTA row."
