-- Private leagues (M4, odd/tasks/m4-public-beta.md S1, rules L1–L8).
--
-- * A league belongs to one competition (L1). Its members are competition
--   members: league_members carries competition_id and references
--   competition_members, so deleting the account (NFR-PRIV-3, L7) or leaving
--   the competition removes the league memberships by cascade.
-- * The owner is not stored: it is the member with the lowest join_order
--   (the first to join; the creator joins first). When the owner leaves or
--   deletes the account, the oldest remaining member owns the league (L6, L7)
--   with no extra write. join_order is an identity assigned under the league's
--   row lock (src/leagues), so it is the exact join order even when two joins
--   carry the same timestamp or come from app instances with skewed clocks.
-- * invite_code is random (crypto.randomBytes, 96 bits, base64url) and is
--   replaced on regeneration, so the old link stops working (L2).
-- * A league never stays without members (L6, L7): the statement trigger
--   below deletes every league left empty by a delete on league_members,
--   whether it comes from leaving, removing a member or a cascade from
--   deleting the account. It locks the leagues first (in id order), the same
--   lock a join takes before inserting, so a join either commits first and
--   keeps the league alive or waits and then finds the league gone.
-- * Leagues grant nothing (L4) and their names are only shown to members
--   (L5, L8), so they are not moderated.

create table leagues (
  id integer generated always as identity primary key,
  competition_id integer not null references competitions (id),
  name text not null check (char_length(name) between 3 and 40),
  invite_code text not null unique check (invite_code ~ '^[A-Za-z0-9_-]{16}$'),
  created_at timestamptz not null default now(),
  unique (id, competition_id)
);

create table league_members (
  league_id integer not null,
  competition_id integer not null,
  user_id integer not null,
  joined_at timestamptz not null default now(),
  join_order bigint generated always as identity,
  primary key (league_id, user_id),
  foreign key (league_id, competition_id) references leagues (id, competition_id) on delete cascade,
  foreign key (user_id, competition_id) references competition_members (user_id, competition_id) on delete cascade
);

-- The owner lookup (lowest join_order) and the per-league member count.
create index league_members_order_idx on league_members (league_id, join_order);
-- The per-user cap (L3), "my leagues" and the cascade from competition_members.
create index league_members_user_idx on league_members (user_id, competition_id);

create function delete_empty_leagues() returns trigger
language plpgsql as $$
begin
  perform 1 from leagues
  where id in (select league_id from removed_league_members)
  order by id
  for update;
  delete from leagues l
  where l.id in (select league_id from removed_league_members)
    and not exists (select 1 from league_members m where m.league_id = l.id);
  return null;
end;
$$;

create trigger league_members_delete_empty_leagues
  after delete on league_members
  referencing old table as removed_league_members
  for each statement execute function delete_empty_leagues();
