# Round 5 — E3 item cards (2026-12-07)

Blind composite `~/lol-fantasy-aaa/blind/E3-r5/pair-305217.png` (ours = A: inventory top row from `aaa/e3` e92b47b; theirs = B: ref-09 top row). Fresh `opus #high` reviewer.

**Verdict: ours better, slight — ours 6 (materials 6, lighting 6, typography 6, composition 5, polish 6, rarity 7) vs SuperFantasy 5. Impressed: no.** (r0 2–6, r1–r4 6–5.)

For the fifth round in a row, the #1 defect is the emblems ("flat vector clip-art with one bevel step … app icons pasted onto a metal hex"). That holds through r4–r5 even with faceted, mid-tone, geometry-only SVG medals; the reviewer again calls the opponent's painted medallions "the panel's strongest asset". The maintainer's decision (L12) keeps the emblems as SVG.

Our-side defects (reviewer's words, most important first):
1. Emblems read as flat vector clip-art with one bevel step. → Sculpted objects (forged metal or enamel with a specular highlight, an ambient-occlusion seat in the socket and a tier-tinted rim light); at minimum an inner shadow where the icon sits in the hex.
2. Information density: points tab, crown, cost coin, medallion, stat ribbon, role badge, threshold panel and a two-part footer — ~8 competing elements; nothing wins after the +PTS tab. → Drop the COST micro-label (the coin is enough), merge the role into the threshold panel's label row, the threshold the only large number below the medallion, 10–15% more air around the medallion.
3. Micro-type ~6–7 px: "COST", "/ GAME" and the role tag text. → ≥ ~9 px cap height at display size, or remove; "/ GAME" as a small slash glyph on the number's baseline.
4. Stat ribbon: long labels (DAMAGE TO CHAMPIONS, CREEP SCORE (CS)) touch the bullets while TOWERS floats. → Fixed inner padding, tighter tracking or auto-fit for long labels; drop "(CS)".
5. Footer markers inconsistent: a filled gem for EQUIPPED, a thin hollow ring with a gap for AVAILABLE, on different baselines from the clock and "25d". → One icon family (same diameter and stroke), filled vs outlined, on one baseline with the clock.
6. Purple is a hue swap of gold (same frame and grid; only the crown is removed). → Gold its own material (brushed and engraved gold, a foil sweep, filigree corners), distinct from purple's satin enamel.
7. The perspective grid inside each card makes moiré-like noise behind the medallion. → A soft radial glow behind the medallion and subtle grain.
8. The +PTS tab sits flush against the frame corner with no shadow on the face. → A drop shadow and a fold or notch where it overlaps the frame.

Reviewer's AAA direction for ours: "Keep the strong points hierarchy and the clear tiering, but cut the information load: one big reward and one big goal, with everything else reduced or merged. Replace the clip-art icons with sculpted, lit 3D-style objects seated in the hex socket, and give gold and purple distinct physical materials instead of a palette swap. Unify the footer iconography and baselines, and swap the noisy grid for a lit radial backdrop and fine grain."
