# Fantasy Carry — Game Design (2027 season)

**Fantasy Carry** is an open, non-profit fan project: a League of Legends esports fantasy game built around collectible player cards and consumable items. Licensed under the AGPL.

**Status legend:** ✅ Decided · 🟡 Proposed (pending confirmation) · ❓ Open

---

## 1. Foundational rules (non-negotiable)

- ✅ Free and non-profit. **Packs, cards and items can never be bought, sold or traded.** No real-money prizes of any kind. This keeps the game out of loot-box and gambling regulation and within Riot's fan-project policy.
- ✅ Clear statement that the project has no affiliation with Riot Games; it exists to add excitement to the competitive season. The site footer and README must include Riot's "Legal Jibber Jabber" text verbatim:

  > Fantasy Carry isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

- ✅ Data comes from [Leaguepedia](https://lol.fandom.com) (CC BY-SA). Attribution is required, and derived data we publish is shared under the same license.
- ✅ Project name: **Fantasy Carry**. Riot's policy forbids registering domains or social media accounts that use its trademarks, trade names or character names, so names like "LoL Fantasy" were rejected. Generic MOBA and fantasy vocabulary (carry, draft, split, roster, pick) is fine; champion or monster names (Baron, Nashor) and "Rift" are not.
- ❓ Check that the domain and the GitHub organization/repository name are available before publishing.
- 🟡 Never the Riot Games mark; otherwise use text names and our own emblems. Team logos ([ADR 0014](adr/0014-team-logos-from-leaguepedia.md)) and competition logos LEC and LES, which identify their competition only and never appear in our brand ([ADR 0015](adr/0015-competition-logos-from-leaguepedia.md)), come from Leaguepedia by the maintainer's informed decisions of 2026-12-07.
- ✅ Register the project in the Riot Developer Portal before launch. Riot's League of Legends developer policy requires it for products that serve players, even when they don't use the official APIs.
- ✅ Code license: **AGPL**. Anyone running a modified version on a server must publish its source, so nobody can close the project or turn it into a paid product.

## 2. Competitions (leagues)

- ✅ Each league is an **isolated competition**. Users join each one separately ("Join LEC", "Join LCS").
- ✅ Cards, items, packs and lineups are scoped per **user + competition**. Nothing carries over between competitions.
- ✅ Each competition defines its own calendar, week boundaries and lineup lock time (e.g., LES locks before Wednesday, LEC before Saturday).
- 🟡 Each competition declares its **card type** based on data coverage:
  - **Player cards** when Leaguepedia has per-game player scoreboards.
  - **Team cards** when only match results exist (score on wins and series score; items such as "+5 if the team wins 2-0").
- 🟡 International events (First Stand, MSI, Worlds) are competitions of their own, with players from every region.
- 🟡 Private leagues among friends inside each competition, so small competitions still feel alive.

## 3. Player cards and tiers

- ✅ When joining a competition, every user owns **all players at the gray tier**.
- ✅ Higher tiers allow more equipped items:

  | Tier | Item slots |
  |---|---|
  | Gray | 0 |
  | Green | 1 |
  | Blue | 2 |
  | Purple / Gold | 3 |

- ✅ Tiers grant **item slots and cost only**, with no point multiplier. Base points are the same for every user: the player's real stats. This prevents veterans from compounding advantages and matches the reference game (§12).
- ✅ **Card art is the player's latest Leaguepedia portrait** (maintainer's informed decision of 2026-12-07, accepting the licence, image-rights and jersey-logo risk; kill switch and withhold list — [ADR 0013](adr/0013-player-portraits-from-leaguepedia.md)); fallback: the player's signature champion from Data Dragon ([ADR 0010](adr/0010-card-art-signature-champion.md), [0012](adr/0012-card-art-loading-screen.md)), else a role glyph.
- ✅ **Coach / team cards work like player cards:** same tiers, same item slots per tier, same cost rules. Coach items use team goals built on per-game totals (e.g., "+5 if the team takes ≥ 3 dragons"); first-objective goals are not possible (§8).
- ✅ **Lineup cost cap.** Every card has a cost that grows with its tier, equipped items add their own cost, and the lineup's total cost cannot exceed a cap. This is the main counterweight to collection size: nobody can field five max-tier cards fully loaded with items.
- 🟡 MVP uses a **fixed cost per tier** (and per item tier). Calibrated proposal ([docs/calibration/economy.md](calibration/economy.md)): cards gray 2 / green 3 / blue 5 / purple 8 / gold 12, items 1 / 2 / 3 / 4, lineup cap 48. The cap is sensitive; tune it in playtesting.
- ❓ Later: dynamic cost for non-gray cards based on how often the community picks them each week.
- 🟡 A card's role is the player's **official roster role at the start of the week**. If they play another position, their points still count.
- 🟡 Tier-up requires duplicate cards (e.g., 3 copies of the same player raise one tier).

## 4. Lineup

- ✅ Lineups are chosen for the **whole week**, not per gameday. In 2026 only 2–3 series are played per day (4–6 teams), so a per-gameday lineup would leave about 4 options per role and everyone would field the same team. Per week, 8–10 teams play (§8, schedule shape).
- ✅ One player per role: **1 top, 1 jungle, 1 mid, 1 ADC, 1 support**.
- ✅ The lineup's total cost (cards + equipped items) must stay within the cap (§3).
- ✅ At most **2 players from the same real team** (3 from semifinals onward, when few teams remain). The coach / team card does not count toward this limit.
- ✅ A 6th slot for a **coach / team card** that scores on team results and objectives (§7). In results-only competitions it scores on wins only.
- ✅ Lineups lock before the first match of the week in that competition. The lock is validated server-side.
- 🟡 The UI warns about unusual weeks where few teams play (e.g., LEC 2026 Spring weeks 5 and 7: 4 teams, 3 series each).
- 🟡 The UI flags players whose team does not play that week and prevents selecting them. It also warns when a lineup carried over from the previous week contains such players.
- 🟡 No bench slot in the MVP.
- ✅ An incomplete lineup can be saved as a draft; at lock, whatever is saved counts and empty slots score 0 (U3, decided 2026-12-04).
- ✅ The lineup is copied automatically to the next week and stays editable until that week's lock. Cards whose team does not play that week are flagged in the UI, never changed automatically (U4, decided 2026-12-04).
- ✅ A flagged card stays selected; saving any change to that lineup is rejected (`TEAM_NOT_PLAYING`) until the card is replaced (decided 2026-12-04).
- ✅ Joining a competition takes the user straight to the lineup page; the ranking requires sign-in but not membership of that competition (decided 2026-12-04).

## 5. Items

- ✅ Items come from packs and have tiers.
- ✅ Items are **consumable** and are **consumed when equipped**, whether or not the goal is met.
- ✅ Equipped items add their cost to the lineup total (§3); higher item tiers cost more.
- ✅ An item grants a bonus when the player reaches its goal (e.g., "+5 if vision score ≥ 100").
- ✅ Item goals may only use **data fields verified to exist** (see §8).
- ✅ If the player plays **0 games** that week, the item is refunded.
- ✅ The same item cannot be equipped twice on the same player.
- 🟡 Role-specific items (vision for support/jungle, CS for ADC/mid) alongside generic ones.
- 🟡 Goals are calibrated per role and per competition with historical data. For example, 100 vision is nearly free for an LEC support (sample games: 136 and 144).
- 🟡 Inventory cap (e.g., 15 items) and expiry at the end of each split, to prevent hoarding.

## 6. Packs

- ✅ Per competition there are two pack types: **player packs** and **item packs**.
- ✅ Packs are earned through logins and login streaks.
- 🟡 Welcome pack with guaranteed content (e.g., 1 blue + 2 green players + 1 item), so the new user can use items on day 1.
- 🟡 The welcome pack grows with the week of the split in which the user joins (catch-up for late joiners).
- 🟡 Streaks tolerate missing a day without a full reset.
- ✅ Recycling and forging cards (concept agreed; detailed design later).
- ✅ **Daily login:** 1 card (player or item) in each joined competition.
- ✅ **End of each week:** 1 pack for everyone, plus 1 extra pack if the user's weekly score is above the competition's average. Rewards good weeks without widening the gap the way score-scaled rewards do.
- 🟡 Which pack type (player or item) each reward grants, and pack sizes, are tuned during playtesting. Scarcity matters: generous rewards make items and tiers lose value within weeks.
- Note: the reference game gave 1 card or some gold per daily login and 1–5 free packs per gameday scaled by score (§12). Score-scaled packs were rejected because the leader gets the most packs and pulls further ahead.

## 7. Scoring

- ✅ (M2 alpha, decided 2026-12-04; recalibrate with early 2027 data) Per-role stat weights, calibrated with historical data so each role's average is comparable. Calibrated proposal ([docs/calibration/scoring-2026.md](calibration/scoring-2026.md)): kill +5, assist +2, death −3 for every role, plus Top +1 per 2,000 damage to champions, Jungle +1 per 20 vision score, Mid +1 per 100 CS, Support assists +3 instead of +2 (Bot unchanged). Role means stay within 3% of each other on 2026 data (29% with the reference values).
- ✅ (M2 alpha, decided 2026-12-04; LEC factor 0.4 decided, LES factor still a proposal) Coach / team card scoring, starting from the reference values (§12): win +5, loss −5, tower +1, dragon or herald +2, inhibitor +2, baron +3. Calibrated proposal: multiply the weekly sum by 0.4 (LEC) / 0.6 (LES), because unscaled the coach slot is worth about 2.5× / 1.7× a player slot.
- 🟡 Item bonuses by tier (calibrated proposal): green +3, blue +5, purple +9, gold +25, with goal thresholds per competition and role chosen so they are hit about 60% / 40% / 25% / 10% of weeks ([docs/calibration/scoring-2026.md](calibration/scoring-2026.md) §4).
- ✅ **Players: average per game played** over the week. A Bo3 lasts 2 or 3 games and teams play 1 or 2 series per week, so a sum would reward schedule luck instead of good picks. A player who doesn't play scores 0.
- ✅ **Coach / team card: sum** of the week's results. Playing and winning two series must be worth more than one.
- ✅ Item goals are evaluated on the weekly average, consistent with points.
- Note: the reference game summed points per gameday. That worked in 2020 because the LEC regular season was Bo1 and all 10 teams played every gameday; it no longer holds.
- ✅ Points are provisional while Leaguepedia fills in games, and become final **48 hours after the week's last match** to absorb data corrections (decided 2026-12-04).

## 8. Data

Source: Leaguepedia Cargo API (`lol.fandom.com/api.php?action=cargoquery`), queried by a scheduled ingestion job and stored in our own database. The Leaguepedia MCP is a development tool only and is never used at runtime. Respect Leaguepedia rate limits and cache aggressively.

**Verified fields** (`ScoreboardPlayers`): `Kills`, `Deaths`, `Assists`, `CS`, `Gold`, `VisionScore`, `DamageToChampions`, `Role`.

**Verified fields** (`ScoreboardGames`): `Team1`/`Team2`, `Winner`, `Gamelength`, and per team `Dragons`, `Barons`, `Towers`, `RiftHeralds`, `Inhibitors`, `VoidGrubs` (e.g. `Team1Dragons`). Enough for coach / team card scoring.

Also verified in `ScoreboardGames` (2026-12-04): `Team1Gold`/`Team2Gold`, `Team1Picks`/`Team1Bans` (comma-separated champions). `Team1Atakhans` exists but is empty in LES 2026 data.

**Not available** in `ScoreboardGames`: first-objective fields (first blood, first tower, first dragon, first herald, first baron, first inhibitor). Coach items must use per-game totals (e.g. "≥ 3 dragons", "≥ 1 baron", "≥ 9 towers"), series results ("wins 2-0") or team gold, never "first X".

**Not available** in `ScoreboardPlayers`: triple kills / multikills. Items based on them are excluded unless another source is verified.

**2026 coverage check** (checked 2026-12-03):

| Competition | Match results | Per-player scoreboards |
|---|---|---|
| LEC 2026 (all splits + playoffs) | ✅ | ✅ (30–111 games per stage) |
| LCS 2026 (all splits + playoffs) | ✅ | ✅ (29–69 games per stage) |
| LES 2026 (Spain, successor of Superliga) | ✅ | ✅ (63 games per split; kick-off, playoffs and Final Four too) |
| Equal Esports Cup 2026 (EMEA, women's) | ✅ | ✅ group stage + playoffs (64 games) |
| LGC Rising 2026 (EMEA, Game Changers) | ✅ all stages | ⚠️ playoffs (20) + part of stage 4 (8) only |
| Nova Series 2026 (EMEA, women's) | ✅ | ⚠️ playoffs only (5 games) |

- Women's competitions are not named "Women" on Leaguepedia; look for Game Changers, Equal Esports and Nova.
- The LES uses OverviewPages like `LES/2026 Season/Spring Split`; the Superliga name ends with the 2026 promotion tournament.

**2026 schedule shape** (regular splits):

| | LES | LEC |
|---|---|---|
| Teams | 8 | 10 |
| Format | Bo3 | Bo3 (Versus split: Bo1) |
| Match days | Wednesday, Thursday | Saturday, Sunday, Monday |
| Series per day | 2 | 2–3 |
| Series per team per week | exactly 1 | 1 or 2 (some weeks 3) |

Playoffs are Bo5 in both. The LCS regular splits are Bo3 as well.
- ❓ North American women's competitions: not checked yet.
- ❓ Other ERL coverage (LFL, Prime League…): to check league by league. LES is verified.
- ❓ 2027 calendar availability on Leaguepedia.
- 🟡 Use a stable player identifier, never the display name (players change nicknames and teams).
- 🟡 Invite the community to complete missing scoreboards **on Leaguepedia itself**, not in our database.

## 9. Technical direction

Stack decisions are recorded as ADRs in [docs/adr](adr/README.md); all of them are accepted. Items without ✅ below are still open.

- ✅ Node.js with Fastify, server-rendered templates and htmx. Single service, no SPA ([ADR 0003](adr/0003-server-rendered-htmx-fastify.md), accepted 2026-12-04). Template engine still open.
- ✅ PostgreSQL 17 ([ADR 0004](adr/0004-postgresql-postgres-js-migrations.md)). Production on Neon is still a proposal (Render's free Postgres expires after 30 days).
- ✅ Hosting on Render ([ADR 0002](adr/0002-hosting-render.md)). Plan still open: the free web service spins down after 15 minutes idle; the Starter plan (~7 USD/month) is recommended for the season.
- ✅ Ingestion as a separate job run by a GitHub Actions cron (an in-process scheduler would not survive spin-down) ([ADR 0006](adr/0006-scheduled-ingestion-github-actions.md), accepted 2026-12-04).
- ✅ Login with Discord and Google OAuth, no passwords ([ADR 0007](adr/0007-discord-oauth-authentication.md), accepted 2026-12-04). Own username/password accounts postponed; the identities model allows adding them later.
- Basic GDPR compliance: privacy policy, account deletion, minimal stored provider data (no email).

## 10. Roadmap (tentative)

1. **MVP:** ✅ LEC and LES (🟡 LCS if time allows) with player cards, coach cards, player and item packs, tiers and slots, weekly lineup, scoring, per-competition ranking.
2. **Next:** team-card competitions (women's leagues with results only), player-card women's competitions where scoreboards exist, recycling and forging, private leagues.
3. **Later:** international events, Discord bot (match alerts, rankings).

## 10b. M3 starting values and rules (✅ decided 2026-12-04)

The user accepted the calibrated proposals and the rules below as M3's starting point ("Aceptar todo como está"); the numbers are recalibrated with 2027 data.

| Area | Value |
|---|---|
| Card cost by tier (gray / green / blue / purple / gold) | 2 / 3 / 5 / 8 / 12 |
| Item cost by tier (green / blue / purple / gold) | 1 / 2 / 3 / 4 |
| Lineup cost cap | 48 |
| Pack | 5 cards, 35% items / 65% players, rarity weights 45 / 28 / 16 / 8 / 3 (items ignore gray) |
| Daily login card | 50% item / 50% player |
| Item bonus by tier | +3 / +5 / +9 / +25 (goals hit ~60 / 40 / 25 / 10% of weeks) |
| Welcome pack | 1 blue + 2 green players **of three different roles** (decided 2026-12-04; repeats only if the roster has fewer roles) + 1 green item |
| Tier-up | 3 duplicates at the current tier |
| Inventory | max 15 items; items expire at the end of the split **including its playoffs** (e.g. LEC Winter + Winter Playoffs; decided 2026-12-04) |

Rules:

- **U5** Role-specific items can only be equipped on a card of that role.
- **U6** An equipped item can be removed before the lock and goes back to the inventory; it is consumed when the week locks (refined reading of "consumed on equip"). The 0-games refund still applies after the week.
- **U7** Leaguepedia corrections after points become final (48 h after the week's last match) do not change final points.
- **U8** "Daily" is the UTC day; a login streak tolerates one missed day.
- **U9** The weekly "above average" extra pack compares against the members of the competition who had a lineup that week.
- **U10** When the inventory is full, the lowest-tier item is discarded.
- **U11** An identity that deletes its account and signs up again gets no second welcome pack; only a hash of the provider identity is kept for this purpose (documented in the privacy policy).

## 11. Open questions (summary)

1. Data coverage: NA women's, other ERLs, rest of the 2027 calendar (LEC Winter 2027 is published; see docs/roadmap.md) (§8).
2. Domain availability for "Fantasy Carry" (§1). GitHub: `ProphetLemon/fantasy-carry`.
3. Cost values: cap, cost per tier, cost per item tier (§3).
4. Rules surfaced while drafting the user flows (U1–U11: incomplete lineups, lineup carry-over, unequipping before lock, daily boundary, inventory cap, …): see [docs/product/user-flows.md](product/user-flows.md#undecided-rules-referenced).
5. **Riot IP inside a game (found 2026-12-04 while re-checking logos).** Riot's developer policy (General, updated 2025-05-29: https://developer.riotgames.com/policies/general) says "Do not create or develop games utilizing Riot's Intellectual Property (IP)", and Legal Jibber Jabber §3 (https://www.riotgames.com/en/legal) says "Please do not take any part of our IP (e.g., character appearance, character abilities, maps, icons, items, etc.) and use it in a game or app." ADR 0010 relied on Data Dragon being a permitted asset but did not weigh these clauses; champion icons on game cards may fall under them. Riot decides in the Developer Portal audit ("All products must be registered in, and audited by Riot Games through the Developer Portal"). Fallback ready: role glyphs instead of champion art. **2026-12-04:** product registered in the Developer Portal (Production API key type, description of the exact use, no Riot API calls); domain verification file `public/riot.txt` served from production (main 682df31); Riot's review pending (App ID 917712, status "Pending Review"). Logos stay out: Jibber Jabber §5 forbids Riot logos without a written license, the developer policy limits Press Kit logos to uses "inevitable to serve the core value of the product", and team logos are third-party IP (§4: "You may not use a third party's IP in your Project without their permission").

## 12. Reference: LVP SuperFantasy

The design is inspired by the **mechanics** of SuperFantasy, LVP's discontinued fantasy card game (Superliga beta in 2019, LEC with Riot Games in 2020, LFL with Samsung in 2021). Game mechanics are reusable; its **name, branding, card art, card layouts and texts are not** and must not be copied. Its paid shop is explicitly rejected (§1).

Mechanics as documented by press coverage:

- Rarities common (gray) → rare (blue) → epic (purple) → legendary (yellow). All players available as common for free.
- Item slots by rarity: 0 / 1 / 2 / 3.
- Card types: player, coach, item, and event (team-wide bonus).
- Lineup of 5 roles + coach, with a total cost cap (12). Rarer cards and items cost more; non-common card costs changed with popularity after each gameday.
- At most 2 players from the same real team (3 from semifinals).
- Scoring: kills +5 (LFL: +10), assists +2, deaths −3. Coach: win +5, loss −5, tower +1, dragon/herald +2, inhibitor +2, baron +3. Points summed per gameday; in playoffs each stage counted as one gameday.
- Daily login card, packs rewarded by gameday score, destroy cards into a currency to craft others, welcome gift on sign-up.
- Paid currency to buy packs (rejected for this project).

Sources:

- https://lvp.global/lvp-y-riot-games-lanzan-lec-superfantasy-el-daily-fantasy-de-la-competicion-europea-de-lol
- https://www.millenium.org/news/368746.html
- https://www.millenium.org/news/375898.html
- https://www.millenium.org/news/376112.html
- https://www.breakflip.com/guides/88249.html
- https://www.esports.net/wiki/guides/superfantasy-lec
