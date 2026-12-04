# Fantasy Carry — User flows and screen sketches

**Status: Proposed** — pending confirmation by the project owner.
Game rules are in [`docs/game-design.md`](../game-design.md) (cited as §N); cross-cutting requirements are in [`requirements.md`](requirements.md) (cited as `NFR-…`).
This file introduces **no new game rules**. Where a flow needs a rule that is not decided, it points to an entry in [Undecided rules](#undecided-rules-referenced) (`U1`, `U2`, …).

Rule status markers follow game-design: ✅ decided · 🟡 proposed · ❓ open.

| Flow | Name | Entry point |
|---|---|---|
| F1 | Sign in with Discord or Google | Landing page |
| F2 | Join a competition + welcome pack | Competitions list |
| F3 | Build the weekly lineup | Competition home → Lineup |
| F4 | Equip items | Lineup builder → card |
| F5 | Follow the week (provisional → final points) | Competition home → Results |
| F6 | Daily card and end-of-week packs | Competition home → Packs |
| F7 | Account and privacy | Footer / avatar menu → Account |

---

## F1 — Sign in with Discord or Google

**Entry:** "Sign in with Discord" or "Sign in with Google" on the landing page, or any protected URL while signed out.
**Enforces:** one account per provider identity (NFR-FAIR-4); minimal data (NFR-PRIV-1); §9 login with Discord and Google OAuth (ADR 0007).

> The steps below describe Discord; Google follows the same flow with Google's consent screen and the `openid profile` scopes.

**Happy path — first visit**
1. User opens the landing page (what the game is, free/non-profit, Riot notice in the footer — §1).
2. User selects **Sign in with Discord**. Server creates a random `state` and redirects to Discord with scope `identify` (NFR-SEC-1, NFR-PRIV-1).
3. User approves on Discord. Discord redirects back with `code` and `state`.
4. Server verifies `state`, exchanges the code, reads Discord id, username and avatar.
5. No account exists for that Discord id → server creates it (id, username, avatar only).
6. Server starts a session (secure, HttpOnly cookie — NFR-SEC-2) and shows the **Competitions list** (F2). The privacy policy link is visible on this first screen.

**Happy path — returning**
1–4 as above. 5. Account exists → username/avatar are refreshed from Discord. 6. User lands on the page they asked for, else the Competitions list.

**Edge cases**
- User denies access on Discord → back to the landing page with a plain-text message; nothing is stored.
- `state` missing/mismatched/reused → request rejected, user sees "Sign-in failed, try again"; no session is created.
- Discord unavailable or token exchange fails → error page with retry; no partial account.
- Username or avatar changed on Discord → updated at next sign-in; player ids and card ownership are keyed by internal user id, not username.
- Return-to link after sign-in accepts same-site paths only.
- Signed-out user hits a protected page → redirected to sign-in, then back.

---

## F2 — Join a competition (LEC, LES) + welcome pack

**Entry:** Competitions list (first sign-in, or later to join another competition).
**Enforces:** §2 each league is an isolated competition, joined separately; cards/items/packs/lineups scoped per user + competition; §3 all players owned at gray on join; §6 welcome pack.

**Happy path**
1. User sees the list of open competitions (MVP: LEC and LES; 🟡 LCS if time allows — §10), each with status ("Joined" / "Join") and its next lock time with timezone (NFR-I18N-3).
2. User selects **Join LEC**. A confirmation states what they get: all players at gray tier, plus a welcome pack.
3. Server creates the membership, grants every player of that competition at **gray** (✅ §3), and creates the welcome pack (🟡 §6; contents e.g. 1 blue + 2 green players + 1 item; 🟡 grows with the week of the split when joining late).
4. User is sent to **Pack opening** (sketch below) and opens the welcome pack (server-side random, NFR-FAIR-2/3).
5. Result screen lists the cards/items with tier text + icon and a **Go to lineup** button (F3).
6. Joining a second competition (e.g. LES) repeats 1–5; nothing carries over between competitions (✅ §2).

**Edge cases**
- User joins mid-season → welcome pack size follows 🟡 §6 catch-up rule (exact sizes: [U1](#u1)).
- Double-click or reload on Join/Open → idempotent: one membership, one welcome pack, one set of results (NFR-FAIR-3).
- User leaves the pack unopened → pack stays in the Packs screen; lineup is still buildable with gray cards (all players are owned at gray).
- Competition with no scoreboards (team cards, 🟡 §2) → list shows "Team cards" so the user knows what they will collect.
- Already joined → button is replaced by **Open competition**.

---

## F3 — Build the weekly lineup

**Entry:** Competition home → **Lineup** (bottom tab on mobile).
**Enforces:** §4 lineup rules; §3 cost cap; §2 per-competition lock.

**Rules applied (all validated server-side on every save — NFR-SEC-5)**
- One player per role: top, jungle, mid, ADC, support (✅ §4) + one coach/team card (✅ §4).
- Total cost = cards + equipped items ≤ cap (✅ §3, §4; cap value ❓ [U2](#u2)).
- At most **2** players from the same real team; **3** from semifinals on; coach does not count (✅ §4).
- A card's role is the player's official roster role at the start of the week (🟡 §3).
- Players whose team does not play that week are flagged and cannot be selected (🟡 §4).
- Lock before the first match of the week in that competition; validated server-side (✅ §2, §4, NFR-AVAIL-2).
- No bench slot in the MVP (🟡 §4).

**Happy path**
1. User opens Lineup. Header shows the week, **lock time with timezone** and a countdown, and a cost meter (`used / cap`).
2. Six slots are listed: TOP, JGL, MID, ADC, SUP, COACH. Empty slots show **Choose**.
3. User selects a slot → a card picker lists their cards for that role with tier (text + icon), cost, real team and that week's opponent(s). Ineligible cards are shown disabled with the reason (e.g. "Team doesn't play this week", "Over team limit", "Over cost cap").
4. User picks a card; the slot, cost meter and team-limit counter update in place (htmx). Optionally equips items (F4).
5. User selects **Save lineup**. Server re-validates every rule, stores the lineup and confirms "Saved — locks Sat 17:00 CET".
6. Until the lock, user can reopen and change the lineup as often as they like.

**Edge cases**
- Lineup carried over from the previous week contains a player whose team doesn't play → warning banner naming the slots (🟡 §4); that slot is blocked from saving until replaced ([U3](#u3) whether a partial lineup may be saved).
- Unusual week (few teams play, e.g. 4 teams — 🟡 §4) → informational notice at the top.
- Cost cap exceeded by adding a card or item → the change is refused with the exact overage; stored lineup is unchanged.
- Third player from one team (or fourth in semifinals+) → refused with the team named; coach card is never counted.
- A player's role differs from the slot (role change/standing swap) → eligibility follows the official roster role at week start (🟡 §3); their points count wherever they play.
- Lock passes while the user is editing → Save returns "Lineup locked at …"; the previously saved lineup stands; the page switches to read-only.
- Two tabs/devices → last *valid* save wins; each save is validated as a whole.
- Not signed in / session expired during edit → redirected to sign-in; unsaved changes are not stored.
- After lock: lineup is read-only (shows what will be scored — NFR-FAIR-1).
- Whether equipped items carry over with a carried-over lineup: [U4](#u4).

---

## F4 — Equip items

**Entry:** a lineup slot → **Items** (opens the item equip panel).
**Enforces:** §3 slots by tier; §5 items.

**Rules applied**
- Slots by tier: gray 0 · green 1 · blue 2 · purple/gold 3 (✅ §3). Coach/team cards use the same table (✅ §3).
- Items are **consumed when equipped**, whether or not the goal is met (✅ §5).
- If the player plays **0 games** that week, the item is **refunded** (✅ §5).
- The same item cannot be equipped twice on the same player (✅ §5).
- Equipped items add their cost to the lineup total; higher item tiers cost more (✅ §3, §5).
- Goals use only verified data fields (✅ §5, §8); item goals are evaluated on the weekly average (✅ §7).

**Happy path**
1. User opens the Items panel for a slot. It shows "Slots 1 / 2 used" for the card's tier (text, not color only — NFR-A11Y-5) and the items already equipped.
2. The panel lists owned items with goal text (e.g. "+5 if vision score ≥ 100"), item tier and cost.
3. User selects an item → a confirmation states that the item is **consumed on equip**.
4. User confirms → item moves to the slot; cost meter updates; confirmation announced to screen readers (NFR-A11Y-7).
5. Repeat until slots are full; save the lineup (F3).

**Edge cases**
- Gray card → panel says "Gray cards have no item slots" (no equip button).
- All slots used → remaining items disabled with "No free slots".
- Item already equipped on this player → disabled with "Already equipped on this player" (other players may hold a copy).
- Equipping would exceed the cost cap → refused with the overage; item stays in inventory.
- Role-specific items (🟡 §5) on another role → restriction not decided ([U5](#u5)).
- Lock passed → panel is read-only.
- Player has 0 games that week → after the week is finalized the item returns to inventory (✅ §5); the Results screen says so.
- Swapping out a player that has items equipped before lock → what happens to the items is [U6](#u6).
- Unequipping an item before lock → not decided ([U6](#u6)).

---

## F5 — Follow the week: provisional and final points

**Entry:** Competition home → **Results** (current week), or the weekly ranking.
**Enforces:** §7 scoring and provisional/final rule; NFR-DATA-1.

**Rules applied**
- Players: **average per game played** over the week; a player who doesn't play scores 0 (✅ §7).
- Coach/team card: **sum** of the week's results (✅ §7); scoring values 🟡 §7 (win +5, loss −5, tower +1, …).
- Item goals use the weekly average (✅ §7); refunded if 0 games (✅ §5).
- Points are **provisional** while Leaguepedia fills in games and become **final** on a fixed day (🟡 §7, e.g. Tuesday).
- Per-role stat weights 🟡 §7.

**Happy path**
1. During the week the Results screen shows the user's lineup, each card's points so far and the total, all marked **Provisional** (text + icon) with the last-updated time.
2. As ingestion adds games (NFR-DATA-2), points update on next visit; the ranking reflects provisional totals.
3. On the finalization day totals switch to **Final**; the label, timestamp and ranking update.
4. User can open a card to see the breakdown (stats × weights, item bonuses, coach events).

**Edge cases**
- Games not yet in Leaguepedia → "No data yet", not 0 (NFR-DATA-4).
- Player played 0 games → 0 points; equipped items refunded and listed as such.
- User had no lineup saved at lock → how that week scores: [U3](#u3).
- Provisional rank moves after corrections → expected; final ranking is shown only after finalization.
- Leaguepedia corrections after the final day → whether they are applied: [U7](#u7).
- Different cards played different numbers of series (Bo3 = 2 or 3 games) → averages, not sums, are used for players (✅ §7); copy explains this.
- Public ranking shows username + avatar only (NFR-PRIV-6).

---

## F6 — Daily card and end-of-week packs

**Entry:** Competition home → **Packs**; a "Daily card ready" prompt on the competition home.
**Enforces:** §6 packs; §1 packs/cards/items can never be bought, sold or traded.

**Rules applied**
- Daily login: **1 card (player or item)** in each joined competition (✅ §6).
- End of each week: **1 pack for everyone**, plus **1 extra pack** if the weekly score is **above the competition's average** (✅ §6). Not scaled by score (§6 note).
- Packs are earned through logins and login streaks (✅ §6); streaks tolerate a missed day (🟡 §6).
- Which pack type each reward grants and pack sizes: tuned in playtesting (🟡 §6).
- Inventory cap and expiry (🟡 §5).

**Happy path — daily card**
1. User signs in and opens a competition; a **Claim daily card** button shows if not yet claimed today.
2. User claims it; server draws the card (NFR-FAIR-2/3); the reveal uses the pack-opening component.
3. Card is added to that competition's collection; the button becomes "Come back tomorrow".

**Happy path — weekly packs**
1. When the week is finalized (F5), the server grants 1 pack to every member of the competition and 1 extra to those above the average.
2. User sees "New packs" on the competition home and opens them from **Packs** (sketch below).
3. Results are added to the collection (cards) and inventory (items).

**Edge cases**
- Day boundary for "daily" (timezone/UTC) → [U8](#u8).
- Missing a day → streak behavior 🟡 §6 (tolerant); exact rule not decided.
- Double claim / double open (reload, two tabs) → exactly one grant (NFR-FAIR-3).
- Average is computed from which users (all members vs. those with a lineup) → [U9](#u9).
- User did not play (no lineup) this week → whether they still receive the "everyone" pack: [U3](#u3).
- Inventory cap reached (🟡 §5) → pack opens but over-cap behavior is not decided ([U10](#u10)).
- Rewards are granted without the user being online (NFR-AVAIL-4); the user sees them on next sign-in.
- There is no way to buy, gift or trade packs — no such control exists (NFR-LEGAL-3).

---

## F7 — Account and privacy

**Entry:** avatar menu → **Account**; **Privacy** link in the footer of every page.
**Enforces:** GDPR (§9 "privacy policy, account deletion, minimal stored Discord data"), NFR-PRIV-1…7.

**Happy path — export data**
1. User opens Account → **Download my data**.
2. Server builds a JSON file (profile, per-competition cards/items/packs/lineups/scores) and returns it as a download (NFR-PRIV-4).

**Happy path — delete account**
1. User opens Account → **Delete my account**.
2. A page lists exactly what is removed (profile, sessions, cards, items, packs, lineups, ranking entries) and states it cannot be undone. User can export first (link).
3. User types a confirmation phrase and submits (CSRF-protected, NFR-SEC-3).
4. Server removes personal and game data, ends all sessions, and shows a confirmation page signed out (NFR-PRIV-3).
5. Signing in again with the same Discord user creates a **new** account (F1).

**Edge cases**
- Export/deletion requested while signed out → redirected to sign-in first (identity must be proven).
- Rate limit hit on export/deletion → 429 with retry-after (NFR-SEC-4).
- Delete during a locked week → data is removed; rankings recompute without the user. Effect on other users' *average* for the "above average" reward: [U9](#u9).
- Delete then re-join to obtain another welcome pack (F2) → possible abuse; handling not decided ([U11](#u11)).
- Language/timezone preferences are first-party cookies and are not part of the stored profile (NFR-I18N-3, NFR-PRIV-5).
- Privacy policy page is public and available in English and Spanish (NFR-PRIV-2).

---

## Screen sketches (low fidelity, 360 px wide)

Tier indicators always pair an icon with text: ○ Gray · ▲ Green · ■ Blue · ◆ Purple · ★ Gold (NFR-A11Y-5). `<cap>` = ❓ [U2](#u2).

### Lineup builder (F3)

```
┌────────────────────────────────────┐
│ ≡  LEC · Week 3            [EN▾]   │
├────────────────────────────────────┤
│ Locks Sat 28 Mar, 17:00 CET        │
│ in 1d 18h                          │
│ Cost  9 / <cap>  ███████░░░        │
│ ⚠ Slot MID: team doesn't play      │
│   this week                        │
├────────────────────────────────────┤
│ TOP   Player A · Team X            │
│       ▲ Green · cost 2             │
│       Items 1/1       [Change]     │
├────────────────────────────────────┤
│ JGL   Player B · Team Y            │
│       ○ Gray · cost 1              │
│       Items 0/0       [Change]     │
├────────────────────────────────────┤
│ MID   ( empty )                    │
│                       [Choose]     │
├────────────────────────────────────┤
│ ADC   …            SUP   …         │
├────────────────────────────────────┤
│ COACH Team X                       │
│       ■ Blue · cost 3              │
│       Items 0/2       [Change]     │
├────────────────────────────────────┤
│ Team limit: X 2/2 · Y 1/2          │
│        [   Save lineup   ]         │
├────────────────────────────────────┤
│ Lineup │ Cards │ Packs │ Results   │
└────────────────────────────────────┘
```

### Item equip panel (F4) — bottom sheet over the lineup

```
┌────────────────────────────────────┐
│ Items · TOP · Player A       [Close]│
│ ▲ Green card — slots 1/1 used      │
├────────────────────────────────────┤
│ Equipped                           │
│  Vision Hunter (Blue, cost 2)      │
│  +5 if vision score ≥ 100          │
├────────────────────────────────────┤
│ Your items                         │
│  CS Master (Green, cost 1)         │
│  +3 if CS ≥ 300                    │
│  [ No free slots ]                 │
│  Damage Dealer (Green, cost 1)     │
│  [ Already equipped on player ]    │
├────────────────────────────────────┤
│ Items are consumed when equipped,  │
│ even if the goal is not met.       │
│ Refunded if the player plays 0     │
│ games.                             │
└────────────────────────────────────┘
```

### Pack opening (F2, F6)

```
┌────────────────────────────────────┐
│ ≡  LEC · Welcome pack              │
├────────────────────────────────────┤
│                                    │
│            ┌──────────┐            │
│            │  PACK    │            │
│            │  ? ? ?   │            │
│            └──────────┘            │
│                                    │
│       [   Open pack   ]            │
│       [ Skip animation ]           │
├────────────────────────────────────┤
│  (after opening, announced to      │
│   screen readers)                  │
│  1. Player A · Mid  ■ Blue         │
│  2. Player B · Top  ▲ Green        │
│  3. Player C · Sup  ▲ Green        │
│  4. Item: Vision Hunter ▲ Green    │
│                                    │
│       [  Go to lineup  ]           │
├────────────────────────────────────┤
│ Lineup │ Cards │ Packs │ Results   │
└────────────────────────────────────┘
```

With `prefers-reduced-motion`, the list appears immediately after **Open pack** (NFR-A11Y-4).

### Weekly results (F5)

```
┌────────────────────────────────────┐
│ ≡  LEC · Week 3 results            │
├────────────────────────────────────┤
│ ◔ PROVISIONAL · updated Mon 20:15  │
│ Total            41.5 pts          │
│ Rank             #128 of 1,042     │
├────────────────────────────────────┤
│ TOP   Player A  ▲ Green     8.5    │
│       avg of 3 games        [▸]    │
│       Item: Vision Hunter +5 ✓     │
│ JGL   Player B  ○ Gray      6.0    │
│       avg of 2 games        [▸]    │
│ MID   Player C  ■ Blue      No data│
│ …                                  │
│ COACH Team X    ■ Blue     12.0    │
│       sum of 2 series       [▸]    │
├────────────────────────────────────┤
│ Final on Tue (🟡)  ·  After final: │
│ packs for the week are granted     │
├────────────────────────────────────┤
│ Lineup │ Cards │ Packs │ Results   │
└────────────────────────────────────┘
```

After finalization the badge reads `● FINAL · <date>`.

---

## Screen inventory

Routes are proposals; navigation on mobile is a bottom tab bar (Lineup, Cards, Packs, Results) inside a competition, with a competition switcher in the header.

| Screen | Route (proposed) | Purpose | Flows |
|---|---|---|---|
| Landing | `/` | Explain the game, sign in, footer notices | F1 |
| Sign-in callback | `/auth/discord/callback` | Handle OAuth redirect (no UI, redirects) | F1 |
| Competitions list | `/competitions` | Join and switch competitions | F2 |
| Competition home | `/c/:competition` | Week status, lock time, claim daily card, new packs | F2, F3, F5, F6 |
| Lineup builder | `/c/:competition/lineup` | Build and save the weekly lineup | F3 |
| Card picker | (sheet on lineup) | Choose a card for a slot with eligibility reasons | F3 |
| Item equip panel | (sheet on lineup) | Equip items by slot | F4 |
| Cards / collection | `/c/:competition/cards` | Browse owned cards and items | F2, F4, F6 |
| Packs | `/c/:competition/packs` | List unopened packs, claim daily card | F2, F6 |
| Pack opening | `/c/:competition/packs/:id` | Open a pack, reveal results | F2, F6 |
| Weekly results | `/c/:competition/week/:n` | Points per card, provisional/final | F5 |
| Ranking | `/c/:competition/ranking` | Per-competition ranking, paginated | F5 |
| Drop rates | `/drop-rates` | Published pack odds | F6 |
| Account | `/account` | Preferences, export, delete | F7 |
| Delete account | `/account/delete` | Confirmation for irreversible deletion | F7 |
| Privacy policy | `/privacy` | Data use and rights | F1, F7 |
| About / credits | `/about` | Leaguepedia attribution, license, source code | all (footer) |
| Error / locked states | — | Sign-in failed, lineup locked, rate limited | F1, F3 |

---

## Undecided rules referenced

These come from game-design items marked 🟡 or ❓, or from gaps in it. Flows do not decide them; each needs an owner decision.

| ID | Question | Where it matters | Related game-design |
|---|---|---|---|
| <a id="u1"></a>U1 | Welcome pack exact contents and late-join growth | F2 | ✅ decided 2026-12-04: 1 blue + 2 green players + 1 green item (game-design §10b). |
| <a id="u2"></a>U2 | Lineup cost cap and cost per card/item tier | F3, F4 | ✅ decided 2026-12-04: cards 2/3/5/8/12, items 1/2/3/4, cap 48 (§10b). |
| <a id="u3"></a>U3 | Can an incomplete lineup be saved? How is an empty/missing lineup scored, and does it still get the weekly pack? | F3, F5, F6 | ✅ decided 2026-12-04: yes, saved as a draft; at lock whatever is saved counts and empty slots score 0. Weekly pack eligibility still open (packs are M3). |
| <a id="u4"></a>U4 | Are lineups carried over week to week, and do equipped items carry over (items are consumed on equip)? | F3, F4 | ✅ decided 2026-12-04: the lineup is copied to the next week and stays editable until lock; cards whose team does not play are flagged, never changed automatically. Item carry-over still open (items are M3). |
| <a id="u5"></a>U5 | Can role-specific items be equipped on other roles? | F4 | ✅ decided 2026-12-04: role items only on cards of that role (§10b). |
| <a id="u6"></a>U6 | Can an equipped item be unequipped or returned when the card is swapped before lock? | F4 | ✅ decided 2026-12-04: removable before lock, consumed at lock; 0-games refund after the week (§10b). |
| <a id="u7"></a>U7 | Are Leaguepedia corrections after the final day applied? | F5 | ✅ decided 2026-12-04: corrections after final do not change final points (§10b). |
| <a id="u8"></a>U8 | What defines "daily" (UTC vs user timezone) and the streak rule | F6 | ✅ decided 2026-12-04: UTC day; streak tolerates one missed day (§10b). |
| <a id="u9"></a>U9 | Which users form the "competition average" (all members or those with a lineup; effect of deleted accounts) | F6, F7 | ✅ decided 2026-12-04: members with a lineup that week (§10b). |
| <a id="u10"></a>U10 | Behavior when the inventory cap is reached | F6 | ✅ decided 2026-12-04: discard the lowest-tier item (§10b). |
| <a id="u11"></a>U11 | Preventing delete-and-rejoin to farm welcome packs without retaining personal data | F7, F2 | ✅ decided 2026-12-04: no second welcome pack; keep only a hash of the provider identity (§10b). |

Also still open in game-design and affecting these flows: which competitions ship at MVP beyond LEC and LES (🟡 LCS — §10), and coach item goals (❓ §11.4).
