# Calibration: scoring, item goals, pack economy and costs (2026 data)

Objective: replace invented numbers in the game design with values calibrated on real 2026 LEC + LES data and a seeded simulation, as reproducible scripts plus reports. Recommendations only: the user decides which values become rules.
Branch: `feat/data-ingestion` · Delivery: ask-on-risk · Runner: `node --test` (Node 26 TS) · Data: dev database (public schema, read-only), filled by the ingestion feature (LEC 2026: 186 matches / 383 games; LES 2026: 80 / 193).

## Specs

Plan step (user-approved, verbatim): "4. Simulación y calibración con los datos de 2026." Problem as stated to the user: "Los costes, las metas de los objetos y la economía de sobres son números inventados. Con los datos de 2026 que T4 está cargando ahora podemos simular temporadas enteras y calibrarlos antes de escribir la lógica del juego."

- **S1 — Role baselines.** Per competition (LEC, LES) and role (Top, Jungle, Mid, Bot, Support): per-game mean, p25, p50, p75, p90 of kills, deaths, assists, cs, gold, vision_score, damage_to_champions (regular seasons and playoffs, 2026). Only verified fields (design doc §8).
- **S2 — Player scoring weights per role.** Start from the reference values (kills +5, assists +2, deaths −3, design doc §12) and propose per-role weights using only verified fields, so that mean points per game per role are within ±10% of each other in each competition while keeping a meaningful spread (the best player of a role should clearly beat the median). Players score the **average per game** over the week (design doc §7, decided).
- **S3 — Coach scoring scale.** Coach scores the **weekly sum** of team results (design doc §7, decided) with the reference values (win +5, loss −5, tower +1, dragon or herald +2, inhibitor +2, baron +3). Measure the weekly distribution per team and compare its scale with a player's weekly average; propose an adjustment if one slot dominates.
- **S4 — Item goal thresholds.** Per role and competition, thresholds for single-stat goals on the weekly average (e.g. vision ≥ X, CS ≥ X, deaths ≤ X) such that the hit probability is about 60% / 40% / 25% / 10% for the four item tiers above gray (green, blue, purple, gold), with proposed bonus values per tier. Coach goals use per-game team totals only (no first-objective fields exist, design doc §8).
- **S5 — Pack economy simulation.** Seeded Monte Carlo over a split (7 weeks) of N users with a daily-login probability parameter, using the decided rules: all players start gray; daily login = 1 card (player or item); end of week = 1 pack for everyone + 1 extra if above the competition average; tier slots gray 0 / green 1 / blue 2 / purple-gold 3; items consumed on equip; proposed rules marked as assumptions (welcome pack 1 blue + 2 green + 1 item, tier-up with 3 duplicates, inventory cap 15, split expiry). Report per week: tier distribution, usable slots, items owned vs equippable; late joiner (week 4) vs veteran. Recommend pack sizes and rarity weights that keep items scarce (a typical user cannot fill every slot every week) and keep late joiners within reach.
- **S6 — Cost cap.** Propose costs per card tier and per item tier and a lineup cap such that a lineup with all slots maxed is impossible, while a typical simulated veteran can field about two high-tier cards with items. Validate against S5's simulated collections.
- **S7 — Reproducible outputs.** Scripts read the database read-only and write Markdown reports under `docs/calibration/`, with a fixed seed and the exact query scope in the report header. Pure functions (percentiles, scoring, simulation step) have tests.

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| C1 | S1, S2, S3, S4, S7 | delegated `gentle-ai-worker`, parallel with C2 | fable #high | done | 7a3383d |
| C2 | S5, S6, S7 | delegated `gentle-ai-worker`, parallel with C1 | sonnet #high | done | c546bcc |

Route evidence: user goal "avanza lo que puedas siguiendo ingenieria agentica y haciendo de orquestador" (L2); C1 is data analysis over the DB, C2 is a self-contained simulation; disjoint edit surfaces. The parent owns `package.json` (adds the npm scripts at the end) and the design-doc updates once the user picks values.

## Log

- L1 (2026-12-04, user, approving the plan including "4. Simulación y calibración con los datos de 2026."): "me parece bien el orden"
- L2 (2026-12-04, user goal): "avanza lo que puedas siguiendo ingenieria agentica y haciendo de orquestador"
- L5: C1 done (7a3383d). Worker: 47/47 tests, typecheck clean, report deterministic (identical runs), SQL cross-checks match. Data: 576 games (LEC 383, LES 193). Recommendations: K+5 A+2 D−3 for all roles plus role line (Top +1 per 2,000 damage; Jungle +1 per 20 vision; Mid +1 per 100 CS; Bot none; Support assists +3) → role means within 2.1% (LEC) / 2.6% (LES) vs 29.0% / 24.8% with reference values; coach weekly sum × 0.4 (LEC) / × 0.6 (LES) because unscaled coach ≈ 2.5× / 1.7× a player slot; item bonuses green +3 / blue +5 / purple +9 / gold +25; per competition × role goal thresholds in §4 (e.g. LEC Support vision ≥ 141/152/165/183). Caveats: ~200 (LEC) / 138 (LES) player-weeks per role; small playoff stages fall outside ±10%; Bo1/Bo3/Bo5 pooled; coach factor depends on games per week; re-run on early 2027 data. Parent: 47/47, scratch removed, added `calibrate:scoring` npm script. Step 4 complete pending the user's choice of values.
- L4: C2 done (c546bcc). Worker: 42/42 tests, typecheck clean, report deterministic (two runs identical, ~44 s each). Recommendations: pack size 5; 35% items per pack card; daily card 50% item; rarity 45/28/16/8/3; card cost 2/3/5/8/12; item cost 1/2/3/4; lineup cap 48 (cheapest maxed lineup 66); welcome pack kept; tier-up 3 duplicates; inventory cap 15. All S5/S6 targets met (scarcity 9.6%, hoarding 0%, late joiner 80%, maxed 0%, gray-only legal, median 2.0 high-tier with items). Caveats: cap is sensitive (44→1.38, 52→2.58); 2-per-team limit and item roles not modelled; worker added casual `lineupProb` 0.8. RED for analysis.test.ts not observed separately. Parent spot check: 42/42; scratch removed; parent added `calibrate:economy` npm script.
- L3: Data available: ingestion feature T4 (1db7b92) loaded LEC + LES 2026 into the dev database; independent verification T5 in progress.
