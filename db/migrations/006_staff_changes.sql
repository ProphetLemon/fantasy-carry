-- Staff changes ingested from Leaguepedia RosterChanges (coach card, odd/tasks/coach-card.md).
--
-- One row per join/leave event of a staff member in a team (today only the
-- 'Head Coach' role; the role text is kept so other roles can be added). The
-- players are identified by their canonical page, like everywhere else.
--
-- The natural key makes re-ingestion idempotent. A team's events of a role are
-- replaced as a whole on every run (like the tournament roster), so upstream
-- corrections and removals apply.
create table staff_changes (
  team_id integer not null references teams (id),
  player_id integer not null references players (id),
  role text not null,
  direction text not null check (direction in ('join', 'leave')),
  change_date date not null,
  primary key (team_id, role, change_date, direction, player_id)
);

create index staff_changes_player_idx on staff_changes (player_id);
