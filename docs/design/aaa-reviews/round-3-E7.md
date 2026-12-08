# Round 3 — E7 landing (2026-12-08)

Two blind reviews of `aaa/e7` 765a3b1 (`E7/landing-first-screen@1400`), each by a fresh `opus #high` reviewer:
- **vs SuperFantasy** (`~/lol-fantasy-aaa/blind/E7-r3/pair-1d5769.png`, ours = B): **ours 6 (materials 6, lighting 7, typography 6, composition 7, polish 6, rarity 7) vs 4. Impressed: no.** (r2 was 7–4.)
- **Head-to-head, r3 vs r2 under the same shell** (`~/lol-fantasy-aaa/blind/H2H-E7-r2r3/pair-70fd17.png`; r2 re-captured from `feat/aaa-visual` 749ef0a in the clean `aaa-base` worktree, r3 = A): **r3 7 (composition 8, rarity 8) vs r2 6, clear.** The vs-SuperFantasy drop is reviewer variance. r3 replaces r2 on `feat/aaa-visual`.

**Flagged by both reviewers and the designer (card scope, already sent to E1 r12): the card name face's "S" reads as "8" or "9"** ("8HEO", "9OBORO", "8KEWMOND") next to the numeral cost badges.

Recurring defects for E7 r4 (both reviewers, most important first):
1. **The fan is flat 2D sprites around one pivot**: no perspective, no per-step scaling, no overlap shadows, weak floor. → Real 3D yaw with perspective, cards ~4–6% smaller per step from the centre, soft contact shadows where cards overlap, a glossy stage plane with a faint falloff reflection, the fan lifted ~30 px; outer cards progressively darker and defocused; the centre card rim-lit from behind.
2. **The headline's gold line is a plain gradient with a heavy dark drop shadow; the dashes read as a template flourish.** → A logo-grade treatment (inner shadow, specular top edge, dark outline, tight rim highlight with a soft bloom instead of the drop shadow), and a custom ornament echoing the card frames instead of the dashes.
3. **The CTA cluster crowds the hero card**: the crown's rays sit within ~40 px of the alpha pill and the privacy link, and the button's glow bleeds into the halo. → 24–32 px more separation; a tighter button glow; the alpha chip as a small tag on the button's corner; the privacy link moved out of the hero (to the footer or below the fold, still reachable before sign-in).
4. **The button is still flat**: a thin outline, no pressed depth. → A bevelled metal edge, an inner glow, a hover sheen.
5. **The subtitle is generic web body text.** → A narrow companion sans with tracking, 1–2 sizes larger, stronger contrast.
6. **The background is stock god-rays with even intensity and empty navy thirds.** → One focused cone onto the centre card, particles, a subtle arena floor texture, crowd bokeh or an arena silhouette (our own art).
7. **Team plates**: one reviewer misses them on the fan, earlier ones called them illegible. Principle: no team line on the fan (assistive text kept); the team crest in the card's corner roundel carries the team. *(Card scope: the roundel must read at fan size.)*
8. **Portraits graded inconsistently** across cards. *(Card scope, E1 r12.)*
9. **The nav brand mark is small** for a first impression. *(E0 scope.)*
