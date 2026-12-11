/**
 * Esports repository: idempotent writes of Leaguepedia data.
 *
 * Every function takes a postgres.js client (pool or transaction) as its first
 * argument. Upserts key on Leaguepedia identifiers and overwrite every column,
 * so re-running the same input yields the same state and corrections win.
 * Child collections that Leaguepedia can shrink (roster, per-game stats) are
 * replaced as a whole inside a transaction (a savepoint when already in one).
 */
import type { TransactionSql } from "postgres";
import type { Sql } from "../db/client.ts";
import type {
  Competition,
  GameInput,
  IngestionRunInput,
  IngestionRunResult,
  MatchInput,
  PlayerGameStatsInput,
  PlayerInput,
  RosterEntryInput,
  StaffChangeInput,
  TeamInput,
  TournamentInput,
} from "./types.ts";

/** A pool client or an open transaction. */
export type Db = Sql | TransactionSql;

/** Runs `fn` in a transaction, or in a savepoint when `db` is already one. */
async function transaction<T>(db: Db, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return (await (db as Sql).begin(fn)) as T;
}

/** Keeps the last item per key, so a batch never hits the same row twice. */
function lastByKey<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...new Map(items.map((item) => [key(item), item])).values()];
}

export async function getCompetitionBySlug(db: Db, slug: string): Promise<Competition | null> {
  const [row] = await db<Competition[]>`
    select id, slug, name, leaguepedia_league as "leaguepediaLeague"
    from competitions where slug = ${slug}
  `;
  return row ?? null;
}

/** Why a competition is disabled (listed but not joinable), or null when it is active; unknown slugs are active. */
export async function competitionDisabledReason(db: Db, slug: string): Promise<'rosters' | 'season' | null> {
  const [row] = await db<{ disabledReason: 'rosters' | 'season' | null }[]>`
    select disabled_reason as "disabledReason" from competitions where slug = ${slug}
  `;
  return row?.disabledReason ?? null;
}

async function competitionId(db: Db, slug: string): Promise<number> {
  const competition = await getCompetitionBySlug(db, slug);
  if (!competition) throw new Error(`Unknown competition "${slug}"`);
  return competition.id;
}

/** Upserts a tournament by OverviewPage. Returns its id. */
export async function upsertTournament(db: Db, input: TournamentInput): Promise<number> {
  const competition = await competitionId(db, input.competitionSlug);
  const [{ id }] = await db<{ id: number }[]>`
    insert into tournaments (competition_id, overview_page, name, season, start_date, end_date)
    values (${competition}, ${input.overviewPage}, ${input.name}, ${input.season},
            ${input.startDate}, ${input.endDate})
    on conflict (overview_page) do update set
      competition_id = excluded.competition_id,
      name = excluded.name,
      season = excluded.season,
      start_date = excluded.start_date,
      end_date = excluded.end_date
    returning id
  `;
  return id;
}

/** Upserts teams by Leaguepedia name. Returns leaguepediaName → id. */
export async function upsertTeams(db: Db, teams: readonly TeamInput[]): Promise<Map<string, number>> {
  const rows = lastByKey(teams, (t) => t.leaguepediaName).map((t) => ({
    leaguepedia_name: t.leaguepediaName,
    short_name: t.shortName,
    region: t.region,
  }));
  if (rows.length === 0) return new Map();
  const result = await db<{ id: number; key: string }[]>`
    insert into teams ${db(rows, "leaguepedia_name", "short_name", "region")}
    on conflict (leaguepedia_name) do update set
      short_name = excluded.short_name,
      region = excluded.region
    returning id, leaguepedia_name as key
  `;
  return new Map(result.map((r) => [r.key, r.id]));
}

/** Upserts one team by Leaguepedia name. Returns its id. */
export async function upsertTeam(db: Db, team: TeamInput): Promise<number> {
  return (await upsertTeams(db, [team])).get(team.leaguepediaName)!;
}

/** Upserts players by canonical Leaguepedia page. Returns leaguepediaPage → id. */
export async function upsertPlayers(db: Db, players: readonly PlayerInput[]): Promise<Map<string, number>> {
  const rows = lastByKey(players, (p) => p.leaguepediaPage).map((p) => ({
    leaguepedia_page: p.leaguepediaPage,
    display_name: p.displayName,
    real_name: p.realName,
    country: p.country,
  }));
  if (rows.length === 0) return new Map();
  const result = await db<{ id: number; key: string }[]>`
    insert into players ${db(rows, "leaguepedia_page", "display_name", "real_name", "country")}
    on conflict (leaguepedia_page) do update set
      display_name = excluded.display_name,
      real_name = excluded.real_name,
      country = excluded.country
    returning id, leaguepedia_page as key
  `;
  return new Map(result.map((r) => [r.key, r.id]));
}

/** Upserts one player by canonical Leaguepedia page. Returns its id. */
export async function upsertPlayer(db: Db, player: PlayerInput): Promise<number> {
  return (await upsertPlayers(db, [player])).get(player.leaguepediaPage)!;
}

/** Replaces the whole roster of a tournament; entries absent from `entries` are removed. */
export async function replaceTournamentRoster(
  db: Db,
  tournamentId: number,
  entries: readonly RosterEntryInput[],
): Promise<void> {
  const rows = lastByKey(entries, (e) => `${e.teamId}|${e.playerId}|${e.role}`).map((e) => ({
    tournament_id: tournamentId,
    team_id: e.teamId,
    player_id: e.playerId,
    role: e.role,
  }));
  await transaction(db, async (tx) => {
    await tx`delete from tournament_roster where tournament_id = ${tournamentId}`;
    if (rows.length > 0) {
      await tx`insert into tournament_roster ${tx(rows, "tournament_id", "team_id", "player_id", "role")}`;
    }
  });
}

/**
 * Replaces the `role` staff changes of `teamIds` as a whole (upstream corrections and removals apply);
 * other teams and other roles are untouched.
 */
export async function replaceStaffChanges(
  db: Db,
  teamIds: readonly number[],
  role: string,
  changes: readonly StaffChangeInput[],
): Promise<void> {
  const rows = lastByKey(changes, (c) => `${c.teamId}|${c.role}|${c.changeDate}|${c.direction}|${c.playerId}`).map((c) => ({
    team_id: c.teamId,
    player_id: c.playerId,
    role: c.role,
    direction: c.direction,
    change_date: c.changeDate,
  }));
  await transaction(db, async (tx) => {
    if (teamIds.length > 0) await tx`delete from staff_changes where role = ${role} and team_id in ${tx(teamIds)}`;
    if (rows.length > 0) {
      await tx`insert into staff_changes ${tx(rows, "team_id", "player_id", "role", "direction", "change_date")}`;
    }
  });
}

/** Upserts matches by Leaguepedia MatchId. Returns leaguepediaMatchId → id. */
export async function upsertMatches(db: Db, matches: readonly MatchInput[]): Promise<Map<string, number>> {
  const rows = lastByKey(matches, (m) => m.leaguepediaMatchId).map((m) => ({
    leaguepedia_match_id: m.leaguepediaMatchId,
    tournament_id: m.tournamentId,
    team1_id: m.team1Id,
    team2_id: m.team2Id,
    team1_score: m.team1Score,
    team2_score: m.team2Score,
    winner: m.winner,
    best_of: m.bestOf,
    scheduled_at: m.scheduledAt,
    week_label: m.weekLabel,
  }));
  if (rows.length === 0) return new Map();
  const result = await db<{ id: number; key: string }[]>`
    insert into matches ${db(
      rows,
      "leaguepedia_match_id",
      "tournament_id",
      "team1_id",
      "team2_id",
      "team1_score",
      "team2_score",
      "winner",
      "best_of",
      "scheduled_at",
      "week_label",
    )}
    on conflict (leaguepedia_match_id) do update set
      tournament_id = excluded.tournament_id,
      team1_id = excluded.team1_id,
      team2_id = excluded.team2_id,
      team1_score = excluded.team1_score,
      team2_score = excluded.team2_score,
      winner = excluded.winner,
      best_of = excluded.best_of,
      scheduled_at = excluded.scheduled_at,
      week_label = excluded.week_label
    returning id, leaguepedia_match_id as key
  `;
  return new Map(result.map((r) => [r.key, r.id]));
}

/** Upserts one match by Leaguepedia MatchId. Returns its id. */
export async function upsertMatch(db: Db, match: MatchInput): Promise<number> {
  return (await upsertMatches(db, [match])).get(match.leaguepediaMatchId)!;
}

/**
 * Upserts a game by Leaguepedia GameId and replaces both teams' stats in one
 * transaction (replace, not upsert, so a side swap correction cannot collide).
 * Returns the game id.
 */
export async function upsertGame(db: Db, input: GameInput): Promise<number> {
  const teamRows = input.teams.map((t) => ({
    side: t.side,
    team_id: t.teamId,
    kills: t.kills,
    towers: t.towers,
    dragons: t.dragons,
    barons: t.barons,
    rift_heralds: t.riftHeralds,
    inhibitors: t.inhibitors,
    void_grubs: t.voidGrubs,
  }));
  return transaction(db, async (tx) => {
    const [{ id }] = await tx<{ id: number }[]>`
      insert into games (leaguepedia_game_id, match_id, game_number, played_at, winner_side, duration_seconds, patch)
      values (${input.leaguepediaGameId}, ${input.matchId}, ${input.gameNumber}, ${input.playedAt},
              ${input.winnerSide}, ${input.durationSeconds}, ${input.patch})
      on conflict (leaguepedia_game_id) do update set
        match_id = excluded.match_id,
        game_number = excluded.game_number,
        played_at = excluded.played_at,
        winner_side = excluded.winner_side,
        duration_seconds = excluded.duration_seconds,
        patch = excluded.patch
      returning id
    `;
    const rows = teamRows.map((row) => ({ game_id: id, ...row }));
    await tx`delete from game_team_stats where game_id = ${id}`;
    await tx`
      insert into game_team_stats ${tx(
        rows,
        "game_id",
        "side",
        "team_id",
        "kills",
        "towers",
        "dragons",
        "barons",
        "rift_heralds",
        "inhibitors",
        "void_grubs",
      )}
    `;
    return id;
  });
}

/**
 * Removes the games of `matchIds` whose Leaguepedia GameId is not in `keepGameIds`
 * (renamed or deleted upstream); their team and player stats cascade. Games of
 * other matches are untouched. Returns the number of games removed.
 */
export async function deleteStaleGames(
  db: Db,
  matchIds: readonly number[],
  keepGameIds: readonly string[],
): Promise<number> {
  if (matchIds.length === 0) return 0;
  const removed =
    keepGameIds.length === 0
      ? await db`delete from games where match_id in ${db(matchIds)} returning id`
      : await db`
          delete from games
          where match_id in ${db(matchIds)} and leaguepedia_game_id not in ${db(keepGameIds)}
          returning id
        `;
  return removed.length;
}

/** Replaces every player stat row of one game; other games are untouched. */
export async function replaceGamePlayerStats(
  db: Db,
  gameId: number,
  stats: readonly PlayerGameStatsInput[],
): Promise<void> {
  const rows = lastByKey(stats, (s) => String(s.playerId)).map((s) => ({
    game_id: gameId,
    player_id: s.playerId,
    team_id: s.teamId,
    role: s.role,
    champion: s.champion,
    won: s.won,
    kills: s.kills,
    deaths: s.deaths,
    assists: s.assists,
    cs: s.cs,
    gold: s.gold,
    vision_score: s.visionScore,
    damage_to_champions: s.damageToChampions,
  }));
  await transaction(db, async (tx) => {
    await tx`delete from player_game_stats where game_id = ${gameId}`;
    if (rows.length > 0) {
      await tx`
        insert into player_game_stats ${tx(
          rows,
          "game_id",
          "player_id",
          "team_id",
          "role",
          "champion",
          "won",
          "kills",
          "deaths",
          "assists",
          "cs",
          "gold",
          "vision_score",
          "damage_to_champions",
        )}
      `;
    }
  });
}

/** Records the start of an ingestion run (status 'running'). Returns its id. */
export async function startIngestionRun(db: Db, input: IngestionRunInput): Promise<number> {
  const competition = await competitionId(db, input.competitionSlug);
  const [{ id }] = await db<{ id: number }[]>`
    insert into ingestion_runs (competition_id, season)
    values (${competition}, ${input.season})
    returning id
  `;
  return id;
}

/** Marks a running ingestion run as succeeded or failed. Throws if it is not running. */
export async function finishIngestionRun(db: Db, runId: number, result: IngestionRunResult): Promise<void> {
  const counts = result.counts === undefined ? null : db.json(result.counts);
  const error = result.status === "failed" ? result.error : null;
  const updated = await db`
    update ingestion_runs
    set status = ${result.status}, finished_at = now(), counts = ${counts}, error = ${error}
    where id = ${runId} and status = 'running'
    returning id
  `;
  if (updated.length === 0) throw new Error(`Ingestion run ${runId} is not running`);
}
