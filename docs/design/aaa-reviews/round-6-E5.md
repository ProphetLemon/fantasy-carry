# Round 6 — E5 collection (2026-12-08)

Blind composite `~/lol-fantasy-aaa/blind/E5-r6/pair-f0f087.png` (ours = A: `E5/players-first-screen@1400` from `aaa/e5` f4e0e90, with the round-11 card and the E0 shell; theirs = B: ref-07). Fresh `opus #high` reviewer.

**Verdict: ours better, clear — ours 6 (materials 7, lighting 6, typography 6, composition 7, polish 6, rarity 7) vs SuperFantasy 3. Impressed: no.** (r1–r5 6–3/6–2.) The score is unchanged, with no regression, so it is merged.

**Recurring across E5 reviewers (r2, r3, r4, r6): the bottom strip of each small card is crammed** (sockets, the ×N copies chip, a corner glyph, under the team plate). Most of it is card scope. → Ask the card for a `--card-sockets` switch and a compact grid mode. The collection then shows one copies badge (a single notch badge, top-left or bottom-right, never colliding with the bevel) and hides the sockets in tier sections, where they carry no information.

Our-side defects (reviewer's words, most important first):
1. The gold grid is "wallpaper, not treasure": one frame and the same flat warm-grey portrait backdrop, a dozen times. → A per-card specular sweep that shifts across the grid; a subtle team-colour wash or light-burst behind each portrait (a card-level option the collection can switch on); a richer frame on the featured card (filigree, inner glow). *(The portrait backdrop and dimness are card scope, being reworked in E1 r12.)*
2. The bottom strip is crammed. *(See the recurring note.)*
3. Small-card nameplates stack three decorative tiers; team names ~7 px at review scale; the per-card star repeats as noise. → Hide the divider gem in tier sections (ask the card for a `--card-divider` switch); team plate ≥ 10 px at review scale; more room for the name.
4. The "READY TO BECOME GOLD: 3" placeholder looks like a debug or empty state; the copy wraps awkwardly. → A ghosted silhouette in a dimmed gold frame with a progress ring ("3 ready") and a clear "Raise" affordance; copy that fits on one line.
5. The featured DAGLAS card: flat-lit portrait on a muddy gradient, head cropped close; the "MOST COPIES" ribbon overlaps the corner without a fold; the empty lower half underused. → A rim light and backlit halo *(card)*; a ribbon with a folded tail and drop shadow; the base used for a copies or stat callout.
6. Flat indigo background without texture or vignette; the filter capsule ends at ~70% width, leaving a dead slab. → Subtle grain or a hex pattern with a radial vignette; stretch the bar (sort or search on the right) or end the container with the chips.
7. The yellow "60 CARDS, 15 OF 15 ITEMS" tag and the "READY TO RAISE 12" button share one saturated yellow. → The count as a neutral outlined chip; saturated gold only for the call to action.
8. Section headers: the progress bar is a hairline; "of your 50 cards" in lowercase against condensed caps. → A thicker bar with an engraved track and value label, one type style.

Reviewer's AAA direction for ours: "Cut the per-card decoration (stars, pips, copy chips) down to one clear badge, and spend that budget on lighting: animated specular sweeps on the gold frames, rim-lit portraits on per-team light backdrops, and a textured, vignetted shell. Give the featured card a distinctly premium frame and lighting so it reads as the hero. Restyle the empty or progress tile and the section bars as crafted in-world objects, and reserve the saturated gold for the single primary call to action."
