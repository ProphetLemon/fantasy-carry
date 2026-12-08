# Round 4 — E7 landing (2026-12-08)

Two blind reviews of `aaa/e7` 7c7d811 (`E7/landing-first-screen@1400`, with the round-12 card), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E7-r4/pair-2762b3.png`, ours = A, theirs = ref-04): **ours 6 (materials 7, lighting 6, typography 6, composition 7, polish 6, rarity 7) vs 4, clear. Impressed: no.**
- **Head-to-head, r4 vs r3 under the same shell and card** (`~/lol-fantasy-aaa/blind/H2H-E7-r3r4/pair-174146.png`; r3 from `BASE-89a32c0`, r4 = B): **r4 7 (typography 7, composition 7) vs r3 6, slight.** r4 replaces r3 on `feat/aaa-visual`.

Recurring defects for E7 r5 (both reviewers, most important first):
1. **The CLOSED ALPHA tag is stapled across the button's top-right corner** and clips its bevel, like a leftover sticker. → Centre it under the button as a small status line, with clear spacing, or make it a real ribbon tucked behind the button's edge with its own shadow.
2. **The stage.**
   - The ellipse is a flat navy shape with one thin rim line, and the frame cuts it at both sides.
   - The cards cast no contact shadow and leave no reflection; the outer cards sit low against the rim.
   - → Fit the stage inside the frame (or crop it on purpose under a vignette), with gloss, a rim bevel and a contact shadow plus a soft reflection under every card.
   - → One shared arc pivot below the stage with constant angular steps and even gaps; the outer pair lifted so their bases rest on the stage.
3. **The light.** The lit wedge runs from the bottom of the button down to the card, so the button reads as a ceiling lamp, and a dead navy band separates the CTA from the fan. → One volumetric shaft from a source above the frame, passing behind the CTA onto the gold card: a dark gap between the button and the crown, but one visual column of headline, CTA and hero card.
4. **The arena backdrop is faint and muddy**: low-contrast rectangles, particles scattered evenly like noise. → A readable, rim-lit arena silhouette (tiers, screens glowing), depth-of-field falloff, particles clustered in the light shaft, a vignette on the outer ~15%. Our own art, within the texture budget (33.5 of 40 KB used).
5. **The outer cards look sheared in 2D**: name plates and badges slant. → A true perspective transform with one vanishing point.
6. **The ornament rules** beside the first headline line are long hairlines that fade into the background. → About 60% of their length, 2 px with a bevel, the diamonds aligned to the cap height.
7. **The brand mark is the smallest thing on screen** for a first impression. *(E0 r7 enlarges it; check it on the landing.)*
8. **Typography.** One reviewer wants a wider humanist face for the subline and nav; the r3 head-to-head wanted the subline in the condensed family. → Apply E0 r7's `--font-body` / `--font-meta` tokens once they are merged, so the landing follows the shell's type system.

Card scope: the white pips at the bottom of the centre card read as pagination. The landing already hides sockets with `--card-sockets: none`; check that the pips are gone with the round-13 card.

Reviewer's AAA direction (head-to-head, on r4): "Integrate the alpha tag into the button. Give the stage real materials: gloss, bevel, reflections, a rim that fits the frame. Make the arena backdrop a readable, rim-lit environment, not muddy rectangles. Light from above so the centre card is the clear star and the CTA stays a clean, separate object."
