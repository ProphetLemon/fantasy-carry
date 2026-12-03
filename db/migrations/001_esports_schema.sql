-- Esports data ingested from Leaguepedia (Cargo API).
--
-- Conventions:
-- * Surrogate `integer generated always as identity` ids (postgres.js returns
--   int4 as a JS number; int8 would come back as a string).
-- * Every row that mirrors Leaguepedia has a unique natural key (OverviewPage,
--   MatchId, GameId, ...) so ingestion can upsert idempotently.
-- * Stats are nullable: Leaguepedia uses an empty string for "unknown".
-- * Tables are unqualified so the migration runs in whatever schema is first
--   in search_path (tests use an isolated schema per file).

-- A competition is a league users join (design doc §2).
create table competitions (
  id integer generated always as identity primary key,
  slug text not null unique,
  name text not null,
  -- Value of Tournaments.League on Leaguepedia.
  leaguepedia_league text not null unique
);

insert into competitions (slug, name, leaguepedia_league) values
  ('lec', 'LEC', 'LoL EMEA Championship'),
  ('les', 'LES', 'Liga Española de League of Legends');

-- A Leaguepedia tournament (split, playoffs, ...), identified by OverviewPage.
create table tournaments (
  id integer generated always as identity primary key,
  competition_id integer not null references competitions (id),
  overview_page text not null unique,
  name text not null,
  season integer not null,
  start_date date,
  end_date date
);

create index tournaments_competition_season_idx on tournaments (competition_id, season);

-- Teams keyed by the name the MatchSchedule/Scoreboard tables use.
create table teams (
  id integer generated always as identity primary key,
  leaguepedia_name text not null unique,
  short_name text,
  region text
);

-- Players keyed by their canonical Leaguepedia page (PlayerRedirects.OverviewPage),
-- never by display name: players change nicknames and teams.
create table players (
  id integer generated always as identity primary key,
  leaguepedia_page text not null unique,
  display_name text not null,
  real_name text,
  country text
);

-- Official roster per tournament (TournamentPlayers). The card role is taken
-- from here (design doc §3). A player may hold several roles or teams, so the
-- whole tuple is the key.
create table tournament_roster (
  tournament_id integer not null references tournaments (id) on delete cascade,
  team_id integer not null references teams (id),
  player_id integer not null references players (id),
  role text not null check (role in ('Top', 'Jungle', 'Mid', 'Bot', 'Support', 'Coach')),
  primary key (tournament_id, team_id, player_id, role)
);

create index tournament_roster_player_idx on tournament_roster (player_id);

-- A series (MatchSchedule). Teams are null while still TBD (e.g. playoffs);
-- the full schedule is kept because lineups lock before the week's first match.
create table matches (
  id integer generated always as identity primary key,
  leaguepedia_match_id text not null unique,
  tournament_id integer not null references tournaments (id) on delete cascade,
  team1_id integer references teams (id),
  team2_id integer references teams (id),
  team1_score smallint check (team1_score >= 0),
  team2_score smallint check (team2_score >= 0),
  winner smallint check (winner in (1, 2)),
  best_of smallint check (best_of > 0),
  scheduled_at timestamptz,
  -- Leaguepedia Tab, e.g. 'Week 1'.
  week_label text,
  check (team1_id is distinct from team2_id or team1_id is null)
);

create index matches_tournament_scheduled_idx on matches (tournament_id, scheduled_at);
create index matches_team1_idx on matches (team1_id);
create index matches_team2_idx on matches (team2_id);

-- A single game of a series (ScoreboardGames). The winner is stored as a side
-- (1/2, matching game_team_stats.side) so it is always one of the game's teams.
create table games (
  id integer generated always as identity primary key,
  leaguepedia_game_id text not null unique,
  match_id integer not null references matches (id) on delete cascade,
  game_number smallint not null check (game_number > 0),
  played_at timestamptz,
  winner_side smallint check (winner_side in (1, 2)),
  duration_seconds integer check (duration_seconds >= 0),
  patch text,
  unique (match_id, game_number)
);

-- Team objectives per game, one row per side (1 = Team1/blue, 2 = Team2/red).
-- Used for coach / team card scoring (design doc §7).
create table game_team_stats (
  game_id integer not null references games (id) on delete cascade,
  side smallint not null check (side in (1, 2)),
  team_id integer not null references teams (id),
  kills smallint check (kills >= 0),
  towers smallint check (towers >= 0),
  dragons smallint check (dragons >= 0),
  barons smallint check (barons >= 0),
  rift_heralds smallint check (rift_heralds >= 0),
  inhibitors smallint check (inhibitors >= 0),
  void_grubs smallint check (void_grubs >= 0),
  primary key (game_id, side),
  unique (game_id, team_id)
);

create index game_team_stats_team_idx on game_team_stats (team_id);

-- Per-game player stats (ScoreboardPlayers). Weekly points are per-game
-- averages, so lookups go by player.
create table player_game_stats (
  game_id integer not null references games (id) on delete cascade,
  player_id integer not null references players (id),
  team_id integer not null references teams (id),
  role text not null check (role in ('Top', 'Jungle', 'Mid', 'Bot', 'Support')),
  champion text not null,
  won boolean not null,
  kills smallint check (kills >= 0),
  deaths smallint check (deaths >= 0),
  assists smallint check (assists >= 0),
  cs integer check (cs >= 0),
  gold integer check (gold >= 0),
  vision_score integer check (vision_score >= 0),
  damage_to_champions integer check (damage_to_champions >= 0),
  primary key (game_id, player_id)
);

create index player_game_stats_player_idx on player_game_stats (player_id);

-- One row per ingestion of a competition + season.
create table ingestion_runs (
  id integer generated always as identity primary key,
  competition_id integer not null references competitions (id),
  season integer not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  counts jsonb,
  error text,
  check ((status = 'running') = (finished_at is null)),
  check (status = 'failed' or error is null)
);

create index ingestion_runs_competition_season_idx on ingestion_runs (competition_id, season, started_at);
