# Fantasy Carry — Roadmap (2026-12 → 2027 season)

**Status:** M2 (closed alpha during LEC Winter, with the 2027-01-10 fallback) was **confirmed by the maintainer on 2026-12-04**. M1 is done. M3, M4 and Later stay `Proposed` until confirmed (see [Decisions needed](#decisions-needed-from-the-user)). Written 2026-12-04.

**Summary:** six weeks separate today from the first LEC 2027 Winter match (2027-01-15). The plan uses Winter as a closed alpha with the minimum game core (M2), adds cards, packs and items before Winter Playoffs (M3), and opens publicly for Spring (M4). **M2 is aggressive**; a fallback is defined below.

Game rules live in [game-design.md](game-design.md); this document only schedules them.

## Timeline at a glance

| Milestone | Target | Status |
|---|---|---|
| M0 Foundations | Dec 2026 | Done (ingestion, CI, AGENTS.md, ADRs, NFRs, flows, calibration) |
| M1 Game core offline | by ~2027-01-10 | **Done 2026-12-04** (`feat/game-core`; see odd/tasks/game-core.md) |
| M2 Closed alpha (LEC Winter) | 2027-01-15 → 2027-02-08 | **Confirmed**; code complete, verified and **deployed 2026-12-04** at https://fantasy-carry.onrender.com |
| M3 Cards, packs and items | by 2027-02-27 | **Done and deployed 2026-12-04**, ahead of plan (see odd/tasks/m3-cards-packs.md) |
| M4 Public beta (LEC + LES Spring) | dates TBD | Proposed |
| Later | after M4 | Proposed |

## Key dates

Source: Leaguepedia Cargo API, checked 2026-12-04. "OverviewPage" is the Leaguepedia tournament key.

| Event | Date | OverviewPage | Notes |
|---|---|---|---|
| LEC 2027 Winter Season | 2027-01-15 16:00 UTC → 2027-02-08 18:15 UTC | `LEC/2027 Season/Winter Season` | Bo3, 41 series. Week 1: 8 series (Jan 15–18); weeks 2–4: 11 series each (Thu–Mon) |
| LEC 2027 Winter Playoffs | starts 2027-02-27 | `LEC/2027 Season/Winter Playoffs` | |
| LEC 2027 Spring, Spring Playoffs, Summer, Summer Playoffs | no dates yet | pages exist | Wait for Leaguepedia |
| LES 2027 Winter, Spring and Summer Split | no dates yet (`2027-??-??`) | `LES/2027 Season/Winter Split`, `.../Spring Split`, `.../Summer Split` | Pages exist since December 2026. Winter: 8 teams (7 fixed and 1 guest), three-round Swiss stage in Bo3, then playoffs with format to be confirmed. Rosters almost empty (see Risks) |
| 2026 reference: LEC | Versus 01-17 → 02-08; Spring 03-28 → 05-10; Summer 07-24 → 08-30 | `LEC/2026 Season/...` | Use only as a guess for 2027 |
| 2026 reference: LES | Kick-off started 02-13; Spring 04-08 → 05-21; Summer 07-14 → 08-13; Final Four 09-01 | `LES/2026 Season/...` | Use only as a guess for 2027 |

## M0 — Foundations (Dec 2026)

**Status:** Done (2026-12-04).
**Goal:** a reliable data and documentation base before any game logic.

| | |
|---|---|
| In scope | Data ingestion (LEC + LES from Leaguepedia into Postgres), CI, `AGENTS.md`, ADRs, non-functional requirements, user flows |
| Out of scope | Any game rule, web app, scheduled ingestion |
| Exit criteria | Ingestion acceptance checks pass on 2026 data (`LES/2026 Season/Spring Split`: 28 matches, 63 games; `LEC/2026 Season/Spring Season`: 45 matches, 111 games); CI green on first push; `docs/adr/` and `docs/product/` reviewed by the user |
| Dependencies | None |
| Main risks | CI workflow has never run on GitHub; Leaguepedia field gaps found late |

## M1 — Game core offline (by ~2027-01-10)

**Status:** Done (2026-12-04): weeks and locks, lineup validation, scoring engine and config on `feat/game-core` (270 tests). Calibration reports in `docs/calibration/`.
**Goal:** the rules engine works and is calibrated on real data, with no UI.

| | |
|---|---|
| In scope | Scoring engine (per-role weights; per-game average for players, weekly sum for the coach card); lineup validation (5 roles, cost cap, max 2 per real team, coach slot); simulation over 2026 data to calibrate costs, item goals and pack economy |
| Out of scope | UI, login, persistence of user data, real packs |
| Exit criteria | Tests pass for scoring and every lineup rule; the simulation runs end to end on 2026 LEC and LES data and produces documented per-role averages, a proposed cost cap and tier costs |
| Dependencies | M0 ingestion data; game-design §3–§5, §7 |
| Main risks | Calibration takes longer than planned; weights need tuning that only real weeks reveal |

## M2 — Closed alpha during LEC 2027 Winter (2027-01-15 → 2027-02-08)

**Status:** Confirmed by the maintainer on 2026-12-04 — **aggressive: about 6 weeks for a usable web app (M1 is already done).**
**Goal:** invited friends play real weeks and we measure the real-world unknowns.

| | |
|---|---|
| In scope | Invited users only; Discord and Google login (ADR 0007); join LEC; weekly lineups with all players at gray tier plus coach card; provisional then final points; ranking; ingestion run on a schedule |
| Out of scope | Packs, items, tier-ups, LES, private leagues, public sign-up |
| Exit criteria | At least one full Winter week played end to end by invited users; weekly lock enforced server-side; points shown as provisional and then final; measured Leaguepedia latency (time from game end to complete scoreboard) recorded in the repo |
| Dependencies | M1 done; hosting decision; Discord OAuth app and Google OAuth client (created by the maintainer); scheduled ingestion (GitHub Actions cron) |
| Main risks | M1 slips; Leaguepedia fills games late and breaks provisional points; free-tier hosting spin-down |

**Fallback:** if M1 is not done by ~2027-01-10, M2 moves to LEC Winter Playoffs (starts 2027-02-27) and M3 moves to Spring. Decide on 2027-01-10; do not ship a half-validated lineup lock.

## M3 — Cards, packs and items (by LEC Winter Playoffs, 2027-02-27)

**Status:** Done — values accepted by the maintainer on 2026-12-04 (game-design §10b), built, independently verified and deployed on 2026-12-04 (odd/tasks/m3-cards-packs.md). Alpha users get it from the first Winter week.
**Goal:** the collection loop exists, so the game is the one described in the design document.

| | |
|---|---|
| In scope | Tiers and item slots; lineup cost cap with tier costs; consumable items with verified-field goals; daily login card; weekly packs (one for all, one extra above the average); welcome pack |
| Out of scope | Recycling and forging, dynamic costs, private leagues, public launch |
| Exit criteria | Alpha users receive welcome packs, open weekly packs, equip items and see item bonuses in final points; items are refunded when a player plays 0 games; no way to buy, sell or trade anything |
| Dependencies | M2 running; M1 calibration of costs and item goals |
| Main risks | Pack economy inflates (items lose value within weeks); item goals need data fields that are not verified |

## M4 — Public beta (LEC 2027 Spring + LES 2027)

**Status:** Confirmed by the maintainer on 2026-12-05 ("Confirmar M4 tal cual"); in progress on `feat/m4-public-beta` (odd/tasks/m4-public-beta.md).

**Public-launch checklist** (public sign-up = removing `ALPHA_INVITE_CODE` in Render; do it only when every box is ticked):

- [ ] Riot approved the product (Developer Portal App ID 917712; "Pending Review" since 2026-12-04).
- [x] Privacy policy live with the contact address and the data export working (S2, S3) — deployed 2026-12-06 (main 5f1442d): `/privacy` shows one `mailto:` contact and no pending notice; `/account/export.json` requires sign-in.
- [x] Private leagues deployed and verified (S1) — independent verification with no blockers (odd/tasks/m4-public-beta.md L5), deployed 2026-12-06.
- [ ] LEC Spring and LES 2027 tournaments, dates and rosters on Leaguepedia, ingested; item catalog generated for both (workflow "Item catalog").
- [x] Web service on a paid compute plan (decided 2026-12-05; switched by the maintainer the same day).
- [x] Footer shows the Riot legal notice and the Leaguepedia attribution — re-checked on production 2026-12-06 after the M4 deploy (notice complete, Leaguepedia + CC BY-SA present). Re-check after later deploys that touch the layout.
**Goal:** open the game to the public for the Spring splits.

| | |
|---|---|
| Target dates | TBD when Leaguepedia publishes them. 2026 references: LEC Spring started 2026-03-28; LES Kick-off 2026-02-13 and Spring 2026-04-08 |
| In scope | Public sign-up; join LEC and LES; private leagues among friends; privacy policy and account deletion; Riot Developer Portal registration **before** public launch |
| Out of scope | Recycling and forging, women's leagues, international events |
| Exit criteria | Public users can join LEC and LES and play a full week in each; Riot Developer Portal registration submitted; legal notice and Leaguepedia attribution visible in the footer |
| Dependencies | M3 stable; LES 2027 pages on Leaguepedia; hosting plan decided |
| Main risks | LES 2027 dates unknown; load and cost on free tiers; solo maintainer support load |

## Later (not scheduled)

- Recycling and forging cards.
- Team-card competitions for women's leagues (results only).
- International events (First Stand, MSI, Worlds).
- Discord bot (match alerts, rankings).
- LCS (verified data coverage in 2026).

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| **6-week runway to Winter** | M1 + M2 may not fit | Decide on 2027-01-10; fallback moves M2 to Winter Playoffs |
| **LES 2027 dates unknown** | M4 cannot be dated | Watch Leaguepedia; use 2026 dates only as a guess |
| **Incomplete 2027 rosters on Leaguepedia** | On 2026-12-04, `LEC/2027 Season/Winter Season` had 41 scheduled series but full rosters (5 players) for only 3 of 10 teams (G2, Karmine Corp, Movistar KOI); players missing from `TournamentPlayers` cannot be picked | Scheduled ingestion refreshes rosters every 3 h; at the 2027-01-10 go/no-go, check that all 10 teams have 5 players and a coach; if not, contribute the missing rosters on Leaguepedia or add a fallback to the teams' current rosters. **2026-12-05 check:** still 3/10 complete (G2, KC, MKOI; TH 1 player; GIANTX coaches only; FNC, NAVI, SHFT, SK, VIT none), and the `Players.Team` field is just as incomplete (e.g. Fnatic 2 players, Vitality 0): teams have not announced their 2027 rosters yet, so a current-roster fallback would not help now. LES 2027 has no tournaments on Leaguepedia yet (only the 2026-09 Promotion). Automated read-only checks (OpenCode automations, requested by the maintainer): every Monday 09:00 Europe/Madrid until 2027-01-10, reporting only changes, and a final go/no-go report on 2027-01-10 09:00. **2026-12-14 check:** still 3/10 complete (G2, KC, MKOI); Team Heretics 2/5 (Tracyn, Razork); GIANTX and Team Vitality have coaches only, and Team Vitality now appears in `TournamentPlayers` with its coach (it was absent in the previous snapshot); FNC, NAVI, SHFT and SK are still absent; LES 2027 unchanged (only the 2026-09 Promotion). **2026-12-21 check:** 6/10 complete (G2, GIANTX, KC, MKOI, SK, VIT; GIANTX, SK and VIT are new); coaches for G2, GIANTX, MKOI, SK, TH and VIT; Team Heretics 2/5; FNC, NAVI and SHFT have no players; the LES 2027 Winter, Spring and Summer Split pages now exist. **2026-12-23 check (on request):** 7/10 complete, Team Heretics is new (Tracyn, Razork, Jackies, Hype, Jun). KC has 5 players but still no coach, so 6 teams have both. Shifters 3/5 (Daglas, Kamiloo, Fleshy; no top, bot or coach), Natus Vincere coaches only (Gaax, Tython), Fnatic still absent. The ingestion of that day wrote the same 56 roster entries. LES 2027 Winter Split: Kawaii Kiwis and Melilla Titans took the two TBD slots (Spring and Summer still have two TBD), and only UCAM Esports lists people (Kozi, ANDARIEL and two coaches). LGC Rising has no 2027 season on Leaguepedia. **2026-12-25 check (on request):** 8/10 complete, Shifters is new (Adam, Daglas, Kamiloo, SamD, Fleshy) and has coaches (Edward as head coach, Karot), so 7 teams have both; KC still has no coach, Natus Vincere has coaches only and Fnatic is absent. LES 2027: Kawaii Kiwis is now in Spring and Summer too (one TBD left in each) and still only UCAM Esports lists people. LGC Rising unchanged. **2026-12-27 check (on request):** 9/10 complete, Natus Vincere is new (Zest, Rhilech, Karis, Supa, Parus, with TheRock as head coach), so 8 teams have both; KC still has no coach and Fnatic is still absent, with no head coach on Leaguepedia since 2026-12-07. LES 2027 and LGC Rising unchanged. |
| **Leaguepedia latency** | Provisional points stay incomplete for too long | Measure in M2; keep provisional/final design; ask community to complete scoreboards on Leaguepedia |
| **Solo maintainer capacity** | Scope slips | Keep M2 and M3 minimal; no work outside this plan |
| **Render / Neon free-tier limits** | Spin-down after 15 min idle; Render free Postgres expires after 30 days | Neon for Postgres; Starter plan (~7 USD/month) for the season; cron for ingestion |

## Decisions needed from the user

- [x] Confirm the M2 alpha scope and date (Winter, gray tier only, invited friends) — confirmed 2026-12-04, with the 2027-01-10 fallback.
- [x] Confirm the M4 target (public beta on Spring splits) and that M3 may slip to Spring if needed — confirmed 2026-12-05 ("Confirmar M4 tal cual"); M3 shipped on 2026-12-04, so no slip.
- [x] Decide who hosts and pays the Render Starter plan (~7 USD/month) for the season — decided 2026-12-05: the maintainer moves the web service to Render's smallest paid compute plan for the alpha (before 2027-01-15). Facts checked on https://render.com/docs/free the same day: Free web services spin down after 15 min idle (~1 min to wake), run on 0.1 CPU / 512 MB, may restart at any time, get 750 instance hours per workspace per month, and Render says not to use them for production.
