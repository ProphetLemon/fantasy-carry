-- M3 packs and rewards (odd/tasks/m3-cards-packs.md S4; game design §6,
-- §10b U8, U9, U11).
--
-- Every grant is a row here, and the unique (user, competition, source,
-- period) key makes a second grant of the same reward impossible, also
-- under concurrent requests from several app instances: the losing insert
-- waits for the winner's transaction and then conflicts.
--
-- * source 'welcome': period 'welcome' (one per user and competition; the
--   identity-level U11 check is welcome_pack_claims, migration 007).
-- * source 'daily': the daily login card (U8), period = the UTC day
--   (YYYY-MM-DD). One card, opened when claimed; streak is the login streak
--   that day (one missed day tolerated).
-- * source 'weekly' / 'extra': end-of-week packs (U9), period =
--   '<tournament id>:<week label>'.
--
-- seed is generated server-side (crypto.randomBytes, an unsigned 32-bit
-- integer) when the pack is granted. Contents are drawn from the seed when
-- the pack is opened (src/packs) and stored in contents for audit: the cards
-- and items granted, and the inventory items discarded by the cap (U10).
-- Opening sets opened_at and contents once, under a row lock.
create table packs (
  id integer generated always as identity primary key,
  user_id integer not null,
  competition_id integer not null,
  source text not null check (source in ('welcome', 'daily', 'weekly', 'extra')),
  period text not null check (period <> ''),
  seed bigint not null check (seed between 0 and 4294967295),
  streak integer check (streak >= 1),
  created_at timestamptz not null,
  opened_at timestamptz,
  contents jsonb,
  check ((opened_at is null) = (contents is null)),
  check ((source = 'daily') = (streak is not null)),
  check (source <> 'daily' or opened_at is not null),
  unique (user_id, competition_id, source, period),
  foreign key (user_id, competition_id) references competition_members (user_id, competition_id) on delete cascade
);

-- Unopened packs of a user (UI) and the latest daily claim (streak).
create index packs_owner_idx on packs (user_id, competition_id, source, created_at);

-- U9. One row per competition week whose weekly packs were granted. The
-- grant inserts it in the same transaction as the packs, so a week is
-- granted once: a re-run (or a concurrent run) grants nothing new, even if
-- the week's scores changed afterwards. average is the mean weekly score of
-- the members with a lineup that week (audit of the extra packs).
create table weekly_pack_grants (
  competition_id integer not null references competitions (id),
  tournament_id integer not null references tournaments (id),
  week_label text not null check (week_label <> ''),
  members_with_lineup integer not null check (members_with_lineup >= 0),
  average double precision,
  granted_at timestamptz not null,
  primary key (competition_id, tournament_id, week_label)
);
