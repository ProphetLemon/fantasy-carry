# M3: cards, tiers, items and packs

Objective: implement the card collection (tiers and item slots), consumable items with goals, the lineup cost cap with tier and item costs, and the pack economy (welcome pack, daily card, weekly packs, tier-up), per docs/game-design.md §3–§7 and the M3 values and rules decided in §10b.
Branch: `feat/m3-cards-packs` (from `main`) · Delivery: ask-on-risk (forecast ~3,000 authored lines; chained PRs or direct pushes per the user) · Runner: `node --test`. Target: before LEC Winter Playoffs 2027-02-27 (roadmap M3).

## Specs

User decisions (verbatim): "dale" (ADR 0010 card art), "Aceptar todo como está" (M3 values and rules U1, U2, U5–U11 as written in game-design §10b), plus the earlier decided rules in game-design §3–§7 (tiers grant item slots and cost only, gray 0 / green 1 / blue 2 / purple 3 / gold 3; items tiered and consumable; refund when the player plays 0 games; no duplicate item on the same card; daily login 1 card; end of week 1 pack + 1 extra above the average; coach cards like player cards; never purchasable or tradeable).

- **S1 — Collection.** Per user and competition: every player and coach card of the competition's rosters starts gray (implicit); owned copies per tier; tier-up consumes 3 duplicates at the current tier and raises one tier (max gold). The lineup uses the card's current tier for slots and cost.
- **S2 — Item catalog.** Item definitions per competition, role (null = any role; U5 role items only on that role) and verified stat (`docs/game-design.md` §8), with goal thresholds per tier from the calibration (`docs/calibration/scoring-2026.md` §4) and bonuses +3/+5/+9/+25 from `src/game/config.ts`. Generated reproducibly from data (script), not hand-typed.
- **S3 — Inventory.** Items owned per user and competition; max 15 (U10: discard the lowest tier when full); expire at the end of the split; U6: equipped items can be removed before the lock and return to the inventory; they are consumed at the lock; refunded after the week if the card's player played 0 games.
- **S4 — Packs and rewards.** Server-side seeded randomness stored for audit; pack = 5 cards, 35% items, rarity weights 45/28/16/8/3 (items ignore gray); welcome pack on join (1 blue + 2 green players + 1 green item; U11: never twice for the same provider identity, even after deleting the account — keep only a hash); daily card per UTC day (U8), 50% item, streak tolerates one missed day; weekly packs when the week becomes final: 1 for every member with a lineup + 1 extra if above the average of members with a lineup (U9). Claims and openings are idempotent under concurrency (double clicks, two tabs, two instances): unique constraints, no double grants.
- **S5 — Lineup integration.** Per-slot card tier from the collection; equip/unequip items (slots by tier, role restriction, no duplicate item on a card); `validateLineup` with the decided costs and cap 48 (card + item costs); scoring with item bonuses via the existing scoring engine; consumption at lock and refunds after the week materialize idempotently (like carry-over), without a scheduler dependency.
- **S6 — UI** (after the visual direction A/B is chosen): collection, pack opening (with reduced-motion alternative), inventory, equip panel, cost meter, daily card and weekly pack notifications, card-list pickers with champion art.

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| M3-1 | S1, S2, S3 (data model + catalog generation + repositories) | delegated `gentle-ai-worker` (foundation for the rest) | opus #high | done (30 new tests; suite 545/545) | see L3 |
| M3-2 | S4 (packs, rewards, tier-up) | delegated after M3-1, parallel with M3-3 (Risk: item 4 concurrency) | opus #high | in progress | |
| M3-3 | S5 (lineup integration) | delegated after M3-1, parallel with M3-2 | sonnet #high | in progress | |
| M3-4 | S6 (UI) | delegated after the visual direction is chosen | sonnet #high | pending | |
| M3-5 | S1–S6 | `gentle-ai-verify` independent verification (item 4 concurrency, item 1 persisted economy) | opus #high | pending | |

## Log

- L1 (2026-12-04, user): "en el artifact diferencíame las 2 claramente. luego sigue con el bloqueo y luego m3"
- L3: M3-1 done. Migration 007: `collection_cards` (copy counts per tier; gray implicit), `item_definitions` (threshold in the key; recalibration deactivates instead of mutating), `inventory_items` (documented status transitions; unique `refunded_from_id`), `lineup_slots` + `lineup_items` (an item in at most one lineup; the same definition not twice on one card), `welcome_pack_claims` (hash only, per competition, not tied to the account); `lineups.card_tier` deprecated. APIs in `src/collection` and `src/items` (`getCollection`, `getCardTiers`, `addCardCopies`, `tierUp` under an advisory lock, `hashProviderIdentity`, `hasWelcomeClaim`, `recordWelcomeClaim`, `buildItemCatalog`, `replaceItemCatalog`, `listItemDefinitions`, `addInventoryItems` with cap 15, `listInventory`, `expireInventoryItems`). `npm run items:generate`: LEC 135 definitions, LES 139 (29 player items per tier; coach items 5/5/3/6 LEC, 6/6/5/6 LES), matching calibration §4. Parent edited the privacy guard `test/accounts/accounts.test.ts:119` (two new user tables, both cascade; adjudicated as necessary). Suite 545/545, typecheck clean. Accepted worker choices: only the current (highest) tier can tier up; generic "any role" items only for deaths; Support kills/CS have no items; the new item itself may be the one discarded at the cap; equipped items count toward the cap and are never discarded or expired; welcome claims per competition; the identity hash needs a dedicated stable secret (not `SESSION_SECRET`), chosen in M3-2.
- L2 (2026-12-04, user, question tool): M3 values and rules → "Aceptar todo como está (Recommended)"; migrate lock → "Sí, subilo a main" (pushed 8648aa0).
