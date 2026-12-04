-- M3 foundation: card collection, item catalog, inventory, per-slot lineup
-- tiers and equipped items, welcome-pack identity hashes
-- (odd/tasks/m3-cards-packs.md S1-S4; game design §3, §5, §6, §10b).
--
-- Every user-owned row references competition_members (user_id,
-- competition_id) with ON DELETE CASCADE, like lineups: only members own
-- cards and items, and deleting the account removes them (NFR-PRIV-3).
-- Tier names and order come from src/game/config.ts (TIERS, ITEM_TIERS).

-- S1. Owned card copies, one row per user + competition + card + tier.
--
-- A card is a player card (players.id) or a coach card (teams.id): exactly
-- one of the two is set. Gray is implicit: every card of the competition's
-- rosters is owned at gray without a row here; rows only exist for copies
-- received from packs and rewards (gray duplicates included).
--
-- Counts, not a ledger: each copy's origin is audited where it is granted
-- (pack openings and rewards store their seeded contents, M3-2), so the
-- collection only needs how many copies exist per tier. The current tier of
-- a card is its highest tier with copies > 0 (gray when there is none).
-- Tier-up (S1) subtracts 3 copies at the current tier and adds 1 copy at the
-- next tier in one transaction; rows reaching 0 copies are kept.
create table collection_cards (
  user_id integer not null,
  competition_id integer not null,
  player_id integer references players (id),
  team_id integer references teams (id),
  tier text not null check (tier in ('gray', 'green', 'blue', 'purple', 'gold')),
  copies integer not null check (copies >= 0),
  check (num_nonnulls(player_id, team_id) = 1),
  -- NULLS NOT DISTINCT: with exactly one card column set, this is one row per
  -- card and tier, and it can be an ON CONFLICT target.
  unique nulls not distinct (user_id, competition_id, player_id, team_id, tier),
  foreign key (user_id, competition_id) references competition_members (user_id, competition_id) on delete cascade
);

-- S2. Item definitions (catalog), generated from data by
-- scripts/generate-item-catalog.ts, never hand-typed.
--
-- * target 'player': stat is a verified ScoreboardPlayers field; role is the
--   only role that may equip it (U5) or NULL for any role.
-- * target 'coach': stat is a verified per-game team total; role is NULL.
-- * The goal is "weekly average per game <op> threshold" (game design §7),
--   the shape of src/game/scoring's ItemGoal. The bonus is not stored: it
--   comes from the tier (config scoring.itemBonus).
-- * season is the season of the data the threshold was calibrated on.
-- * key is the natural key (competition, season, target/role, stat, op,
--   threshold, tier). The threshold is part of it, so a definition never
--   changes once an item points to it: a recalibration creates new
--   definitions and deactivates the old ones (active = false), and items
--   already owned keep their goal.
-- * Thresholds are multiples of 0.5, 1, 5 or 500: exact in double precision.
create table item_definitions (
  id integer generated always as identity primary key,
  key text not null unique,
  competition_id integer not null references competitions (id),
  season integer not null,
  target text not null check (target in ('player', 'coach')),
  role text check (role in ('Top', 'Jungle', 'Mid', 'Bot', 'Support')),
  stat text not null,
  op text not null check (op in ('>=', '<=')),
  threshold double precision not null check (threshold >= 0),
  tier text not null check (tier in ('green', 'blue', 'purple', 'gold')),
  active boolean not null,
  check (target = 'player' or role is null),
  check (
    (target = 'player' and stat in ('kills', 'deaths', 'assists', 'cs', 'gold', 'vision_score', 'damage_to_champions'))
    or (target = 'coach' and stat in ('kills', 'towers', 'dragons', 'barons', 'rift_heralds', 'inhibitors', 'void_grubs'))
  )
);

create index item_definitions_competition_season_idx on item_definitions (competition_id, season);

-- S3. Items owned per user + competition (max 15 owned, U10; enforced by
-- src/items addInventoryItems, which discards the lowest tier, then the
-- oldest).
--
-- Status transitions:
--   available -> equipped     equipped on a lineup card before the lock (M3-3)
--   equipped  -> available    removed before the lock, back to the inventory (U6)
--   equipped  -> consumed     the week locked (U6)
--   consumed  -> refunded     the card's player played 0 games that week; a new
--                             'available' row with source 'refund' and
--                             refunded_from_id = this row is added (§5)
--   available -> discarded    the inventory was full (U10)
--   available -> expired      expires_at (end of the split) has passed
-- consumed, refunded, discarded and expired are final. Equipped items do not
-- expire here: they are consumed at the lock, so equipping must reject items
-- that expire before that week's lock (M3-3).
-- "Owned" (counted against the cap) = available + equipped.
create table inventory_items (
  id integer generated always as identity primary key,
  user_id integer not null,
  competition_id integer not null,
  definition_id integer not null references item_definitions (id),
  status text not null default 'available'
    check (status in ('available', 'equipped', 'consumed', 'discarded', 'expired', 'refunded')),
  source text not null check (source in ('welcome', 'daily', 'weekly', 'extra', 'refund')),
  acquired_at timestamptz not null,
  expires_at timestamptz not null,
  status_changed_at timestamptz not null,
  -- The consumed item this one refunds; unique, so a refund is granted once.
  refunded_from_id integer unique references inventory_items (id) on delete cascade,
  check ((source = 'refund') = (refunded_from_id is not null)),
  unique (id, definition_id),
  foreign key (user_id, competition_id) references competition_members (user_id, competition_id) on delete cascade
);

create index inventory_items_owner_idx on inventory_items (user_id, competition_id, status);
create index inventory_items_expiry_idx on inventory_items (expires_at) where status = 'available';

-- S1/S5. The card tier of each lineup slot, frozen per lineup (the collection
-- can change after the lock). A slot without a row is gray.
create table lineup_slots (
  lineup_id integer not null references lineups (id) on delete cascade,
  slot text not null check (slot in ('Top', 'Jungle', 'Mid', 'Bot', 'Support', 'Coach')),
  tier text not null check (tier in ('gray', 'green', 'blue', 'purple', 'gold')),
  primary key (lineup_id, slot)
);

-- S5. Items equipped on a lineup slot. An inventory item is in at most one
-- lineup (unique). The same definition cannot be equipped twice on the same
-- card (game design §5); definition_id is copied from the inventory item and
-- kept consistent by the composite foreign key. Slots per tier, role
-- restrictions (U5), ownership and the cost cap are checked by the service.
create table lineup_items (
  lineup_id integer not null,
  slot text not null,
  inventory_item_id integer not null unique,
  definition_id integer not null,
  primary key (lineup_id, slot, inventory_item_id),
  unique (lineup_id, slot, definition_id),
  foreign key (lineup_id, slot) references lineup_slots (lineup_id, slot) on delete cascade,
  foreign key (inventory_item_id, definition_id) references inventory_items (id, definition_id) on delete cascade
);

-- M3 replaces the single lineup tier with lineup_slots.
comment on column lineups.card_tier is
  'Deprecated (M3): per-slot tiers live in lineup_slots. Kept for M2 compatibility; do not read it in new code.';

-- U11. Provider identities that already received a welcome pack in a
-- competition. Only a keyed hash (HMAC-SHA-256 of provider + subject, see
-- src/collection/welcome.ts) is stored, never the identity itself, and the
-- row does not reference users: it survives account deletion on purpose so a
-- deleted-and-recreated account gets no second welcome pack (documented in
-- the privacy policy).
create table welcome_pack_claims (
  identity_hash text not null check (identity_hash ~ '^[0-9a-f]{64}$'),
  competition_id integer not null references competitions (id),
  claimed_at timestamptz not null default now(),
  primary key (identity_hash, competition_id)
);
