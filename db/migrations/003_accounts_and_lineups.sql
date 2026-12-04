-- Game accounts, competition membership and weekly lineups (M2 alpha).
--
-- * ADR 0007: a game account (`users`) with one or more provider identities
--   (`user_identities`, (provider, subject) unique). Only the subject id,
--   display name and avatar URL are stored: no email, no tokens.
-- * NFR-PRIV-3: every row tied to a user cascades from `users`, so deleting
--   the user removes its identities, memberships and lineups.
-- * Game design §2: lineups are scoped per user + competition; a week is a
--   tournament plus `matches.week_label` (src/game/weeks).

create table users (
  id integer generated always as identity primary key,
  created_at timestamptz not null default now(),
  display_name text not null check (display_name <> ''),
  avatar_url text
);

-- One account per provider identity (NFR-FAIR-4).
create table user_identities (
  provider text not null check (provider in ('discord', 'google')),
  subject text not null check (subject <> ''),
  user_id integer not null references users (id) on delete cascade,
  primary key (provider, subject)
);

create index user_identities_user_idx on user_identities (user_id);

create table competition_members (
  user_id integer not null references users (id) on delete cascade,
  competition_id integer not null references competitions (id),
  joined_at timestamptz not null default now(),
  primary key (user_id, competition_id)
);

create index competition_members_competition_idx on competition_members (competition_id);

-- One lineup per user + competition + week. Empty slots are NULL (a draft,
-- U3). Player slots hold the player; the card's team and role come from the
-- tournament roster. The coach slot holds a team. M2 only has gray cards.
create table lineups (
  id integer generated always as identity primary key,
  user_id integer not null references users (id) on delete cascade,
  competition_id integer not null references competitions (id),
  tournament_id integer not null references tournaments (id),
  week_label text not null check (week_label <> ''),
  top_player_id integer references players (id),
  jungle_player_id integer references players (id),
  mid_player_id integer references players (id),
  bot_player_id integer references players (id),
  support_player_id integer references players (id),
  coach_team_id integer references teams (id),
  card_tier text not null default 'gray' check (card_tier in ('gray', 'green', 'blue', 'purple', 'gold')),
  saved_at timestamptz not null default now(),
  -- The previous week's lineup this one was carried over from (U4).
  copied_from_lineup_id integer references lineups (id) on delete set null,
  unique (user_id, competition_id, tournament_id, week_label),
  -- Only members have lineups; leaving or deleting the account removes them.
  foreign key (user_id, competition_id) references competition_members (user_id, competition_id) on delete cascade,
  check (copied_from_lineup_id is distinct from id)
);

-- Ranking and scoring read every lineup of a competition week.
create index lineups_week_idx on lineups (competition_id, tournament_id, week_label);
create index lineups_copied_from_idx on lineups (copied_from_lineup_id);
