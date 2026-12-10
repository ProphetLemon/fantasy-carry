/**
 * Ingestion pipeline: Leaguepedia Cargo → Postgres for one competition season.
 *
 * Each tournament is fetched completely (network) before it is written in a
 * single transaction (no network inside), so a failure never leaves a
 * half-written tournament. Re-running yields the same state because every
 * write goes through the idempotent repository with complete rows.
 */
import type { Sql } from "../db/client.ts";
import {
  deleteStaleGames,
  finishIngestionRun,
  getCompetitionBySlug,
  isCompetitionBlocked,
  replaceGamePlayerStats,
  replaceStaffChanges,
  replaceTournamentRoster,
  startIngestionRun,
  upsertGame,
  upsertMatches,
  upsertPlayers,
  upsertTeams,
  upsertTournament,
} from "../esports/repository.ts";
import { HEAD_COACH_ROLE } from "../esports/types.ts";
import type { IngestionCounts, PlayerGameStatsInput, PlayerInput, RosterEntryInput, TeamInput } from "../esports/types.ts";
import { refreshItemExpiries } from "../items/index.ts";
import { cargoString, type CargoRow, type LeaguepediaClient } from "../leaguepedia/client.ts";
import {
  mapGame,
  mapMatch,
  mapPlayerStat,
  mapRosterEntries,
  mapStaffChange,
  mapTournament,
  type ParsedGame,
  type ParsedMatch,
  type ParsedPlayerStat,
  type ParsedRosterEntry,
  type ParsedStaffChange,
} from "./mapping.ts";

/** Names per `IN (...)` lookup; keeps the request URL comfortably short. */
const LOOKUP_BATCH_SIZE = 50;

export interface IngestOptions {
  db: Sql;
  client: LeaguepediaClient;
  /** Competition slug, e.g. "les". */
  competitionSlug: string;
  season: number;
  /** Receives progress lines; warnings start with "warning:". */
  log?: (line: string) => void;
  /** Time of the item expiry refresh after a successful run (default: when it runs). */
  now?: Date;
}

export interface IngestResult {
  runId: number;
  counts: IngestionCounts;
  /** Live items of the competition whose expiry was extended to their split's new end (S6b; not in the run's counts). */
  itemExpiriesExtended: number;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** Exact-match lookup first, then case-insensitive (Cargo's collation may fold case). */
function lookup<T>(map: Map<string, T>, folded: Map<string, T>, key: string): T | undefined {
  return map.get(key) ?? folded.get(key.toLowerCase());
}

/** Run-scoped state: lookup caches, warnings and the unresolved-link set. */
class Run {
  readonly redirects = new Map<string, string | null>();
  readonly playerData = new Map<string, CargoRow | null>();
  readonly teamData = new Map<string, CargoRow | null>();
  readonly unresolved = new Set<string>();
  warnings = 0;
  readonly client: LeaguepediaClient;
  readonly log: (line: string) => void;

  constructor(client: LeaguepediaClient, log: (line: string) => void) {
    this.client = client;
    this.log = log;
  }

  warn(message: string): void {
    this.warnings++;
    this.log(`warning: ${message}`);
  }

  /** Queries `names` in batches, keyed by `keyField`, for names missing from `cache`. */
  private async fill(
    cache: Map<string, CargoRow | null>,
    names: Iterable<string>,
    query: { tables: string; fields: string; keyField: string; whereField: string },
  ): Promise<void> {
    const missing = [...new Set(names)].filter((name) => !cache.has(name));
    for (const batch of chunk(missing, LOOKUP_BATCH_SIZE)) {
      const rows = await this.client.cargoQuery({
        tables: query.tables,
        fields: query.fields,
        where: `${query.whereField} IN (${batch.map(cargoString).join(",")})`,
        orderBy: query.whereField,
      });
      const exact = new Map(rows.map((row) => [row[query.keyField], row]));
      const folded = new Map(rows.map((row) => [row[query.keyField].toLowerCase(), row]));
      for (const name of batch) cache.set(name, lookup(exact, folded, name) ?? null);
    }
  }

  /** Canonical page per link (PlayerRedirects); unresolved links map to themselves and are counted. */
  async resolveLinks(links: Iterable<string>): Promise<Map<string, string>> {
    const wanted = [...new Set(links)];
    const cache = new Map<string, CargoRow | null>();
    await this.fill(cache, wanted.filter((link) => !this.redirects.has(link)), {
      tables: "PlayerRedirects=PR",
      fields: "PR.AllName=AllName,PR.OverviewPage=OverviewPage",
      keyField: "AllName",
      whereField: "PR.AllName",
    });
    for (const [link, row] of cache) this.redirects.set(link, row?.OverviewPage || null);
    const pages = new Map<string, string>();
    for (const link of wanted) {
      const page = this.redirects.get(link);
      if (page) {
        pages.set(link, page);
      } else {
        this.unresolved.add(link);
        pages.set(link, link);
      }
    }
    return pages;
  }

  async playersByPage(pages: Iterable<string>): Promise<Map<string, CargoRow | null>> {
    await this.fill(this.playerData, pages, {
      tables: "Players=P",
      fields: "P.OverviewPage=OverviewPage,P.ID=ID,P.Name=Name,P.Country=Country",
      keyField: "OverviewPage",
      whereField: "P.OverviewPage",
    });
    return this.playerData;
  }

  async teamsByName(names: Iterable<string>): Promise<Map<string, CargoRow | null>> {
    await this.fill(this.teamData, names, {
      tables: "Teams=T",
      fields: "T.Name=Name,T.Short=Short,T.Region=Region",
      keyField: "Name",
      whereField: "T.Name",
    });
    return this.teamData;
  }
}

/** Everything fetched and parsed for one tournament, before ids are known. */
interface TournamentData {
  matches: ParsedMatch[];
  games: ParsedGame[];
  stats: (ParsedPlayerStat & { teamName: string })[];
  roster: ParsedRosterEntry[];
  /** Every GameId Leaguepedia returned for the tournament, including rows skipped as unmappable. */
  upstreamGameIds: string[];
}

async function fetchTournamentData(run: Run, overviewPage: string): Promise<TournamentData> {
  const page = cargoString(overviewPage);
  const [matchRows, gameRows, statRows, rosterRows] = await Promise.all([
    run.client.cargoQuery({
      tables: "MatchSchedule=MS",
      fields:
        "MS.MatchId=MatchId,MS.Team1=Team1,MS.Team2=Team2,MS.Team1Score=Team1Score,MS.Team2Score=Team2Score," +
        "MS.Winner=Winner,MS.BestOf=BestOf,MS.DateTime_UTC=DateTime_UTC,MS.Tab=Tab,MS.OverviewPage=OverviewPage",
      where: `MS.OverviewPage=${page}`,
      orderBy: "MS.MatchId",
    }),
    run.client.cargoQuery({
      tables: "ScoreboardGames=SG",
      fields:
        "SG.GameId=GameId,SG.MatchId=MatchId,SG.N_GameInMatch=N_GameInMatch,SG.DateTime_UTC=DateTime_UTC," +
        "SG.Team1=Team1,SG.Team2=Team2,SG.Winner=Winner,SG.Gamelength_Number=Gamelength_Number,SG.Patch=Patch," +
        ["Team1", "Team2"]
          .flatMap((t) =>
            ["Kills", "Towers", "Dragons", "Barons", "RiftHeralds", "Inhibitors", "VoidGrubs"].map(
              (f) => `SG.${t}${f}=${t}${f}`,
            ),
          )
          .join(",") +
        ",SG.OverviewPage=OverviewPage",
      where: `SG.OverviewPage=${page}`,
      orderBy: "SG.GameId",
    }),
    run.client.cargoQuery({
      tables: "ScoreboardPlayers=SP",
      fields:
        "SP.GameId=GameId,SP.MatchId=MatchId,SP.Link=Link,SP.Name=Name,SP.Team=Team,SP.Role=Role," +
        "SP.Champion=Champion,SP.PlayerWin=PlayerWin,SP.Side=Side,SP.Kills=Kills,SP.Deaths=Deaths," +
        "SP.Assists=Assists,SP.CS=CS,SP.Gold=Gold,SP.VisionScore=VisionScore," +
        "SP.DamageToChampions=DamageToChampions,SP.OverviewPage=OverviewPage",
      where: `SP.OverviewPage=${page}`,
      orderBy: "SP.GameId,SP.Side,SP.Role,SP.Link",
    }),
    run.client.cargoQuery({
      tables: "TournamentPlayers=TP",
      fields: "TP.OverviewPage=OverviewPage,TP.Team=Team,TP.Link=Link,TP.Player=Player,TP.Role=Role",
      where: `TP.OverviewPage=${page}`,
      orderBy: "TP.Team,TP.Link,TP.Role",
    }),
  ]);

  const matches: ParsedMatch[] = [];
  for (const row of matchRows) {
    const match = mapMatch(row);
    if (match) matches.push(match);
    else run.warn(`${overviewPage}: schedule row without MatchId skipped`);
  }
  const knownMatches = new Set(matches.map((m) => m.leaguepediaMatchId));

  const games: ParsedGame[] = [];
  for (const row of gameRows) {
    const game = mapGame(row);
    if (!game) {
      run.warn(`${overviewPage}: game ${row.GameId || "?"} skipped (missing id, number or teams)`);
    } else if (!knownMatches.has(game.leaguepediaMatchId)) {
      run.warn(`${overviewPage}: game ${game.leaguepediaGameId} skipped (match ${game.leaguepediaMatchId} not in schedule)`);
    } else {
      games.push(game);
    }
  }
  const gamesById = new Map(games.map((g) => [g.leaguepediaGameId, g]));

  const stats: TournamentData["stats"] = [];
  for (const row of statRows) {
    const game = gamesById.get(row.GameId);
    if (!game) continue; // its game was skipped (and warned about) above
    const mapped = mapPlayerStat(row);
    if (!mapped.ok) {
      run.warn(`${overviewPage}: ${mapped.reason}`);
      continue;
    }
    const stat = mapped.value;
    const teamName = stat.teamName ?? game.teams.find((t) => t.side === stat.side)?.teamName ?? null;
    if (teamName === null) {
      run.warn(`${overviewPage}: ${stat.gameId}/${stat.link}: team unknown`);
      continue;
    }
    stats.push({ ...stat, teamName });
  }

  const roster: ParsedRosterEntry[] = [];
  for (const row of rosterRows) {
    const { entries, skipped } = mapRosterEntries(row);
    roster.push(...entries);
    for (const reason of skipped) run.warn(`${overviewPage}: ${reason}`);
  }

  const upstreamGameIds = gameRows.map((row) => row.GameId).filter((id) => id !== "");
  return { matches, games, stats, roster, upstreamGameIds };
}

/**
 * Head-coach joins and leaves (RosterChanges) of `teamNames`. Rows of unknown teams, directions or dates are
 * skipped with a warning; the team is matched case-insensitively because Cargo's collation may fold case.
 */
async function fetchStaffChanges(run: Run, overviewPage: string, teamNames: ReadonlySet<string>): Promise<ParsedStaffChange[]> {
  const known = new Map([...teamNames].map((name) => [name.toLowerCase(), name]));
  const staff: ParsedStaffChange[] = [];
  for (const batch of chunk([...teamNames], LOOKUP_BATCH_SIZE)) {
    const rows = await run.client.cargoQuery({
      tables: "RosterChanges=RC",
      fields: "RC.Player=Player,RC.Team=Team,RC.Role=Role,RC.Direction=Direction,RC.Date_Sort=Date_Sort",
      where: `RC.Role=${cargoString(HEAD_COACH_ROLE)} AND RC.Team IN (${batch.map(cargoString).join(",")})`,
      orderBy: "RC.Date_Sort,RC.Team,RC.Player",
    });
    for (const row of rows) {
      const mapped = mapStaffChange(row);
      if (!mapped.ok) {
        run.warn(`${overviewPage}: ${mapped.reason}`);
        continue;
      }
      const teamName = known.get(mapped.value.teamName.toLowerCase());
      if (teamName === undefined) {
        run.warn(`${overviewPage}: staff change ${mapped.value.teamName}/${mapped.value.link}: team not in the tournament`);
        continue;
      }
      staff.push({ ...mapped.value, teamName });
    }
  }
  return staff;
}

export async function ingestCompetitionSeason(options: IngestOptions): Promise<IngestResult> {
  const { db, client, competitionSlug, season } = options;
  const log = options.log ?? (() => undefined);
  const competition = await getCompetitionBySlug(db, competitionSlug);
  if (!competition || (await isCompetitionBlocked(db, competitionSlug))) throw new Error(`Unknown competition "${competitionSlug}"`);

  const runId = await startIngestionRun(db, { competitionSlug, season });
  const run = new Run(client, log);
  const totals = { tournaments: 0, matches: 0, games: 0, playerGameStats: 0, rosterEntries: 0 };
  try {
    const tournaments = await client.cargoQuery({
      tables: "Tournaments=T",
      fields: "T.OverviewPage=OverviewPage,T.Name=Name,T.DateStart=DateStart,T.Date=Date,T.Year=Year,T.League=League",
      where: `T.League=${cargoString(competition.leaguepediaLeague)} AND T.Year=${season}`,
      orderBy: "T.DateStart,T.OverviewPage",
    });
    log(`${competition.name} ${season}: ${tournaments.length} tournament(s)`);

    for (const tournamentRow of tournaments) {
      const tournament = mapTournament(tournamentRow, competitionSlug, season);
      log(`fetching ${tournament.overviewPage}`);
      const data = await fetchTournamentData(run, tournament.overviewPage);

      const teamNames = new Set<string>([
        ...data.matches.flatMap((m) => [m.team1Name, m.team2Name]).filter((n): n is string => n !== null),
        ...data.games.flatMap((g) => g.teams.map((t) => t.teamName)),
        ...data.stats.map((s) => s.teamName),
        ...data.roster.map((r) => r.teamName),
      ]);
      const staff = await fetchStaffChanges(run, tournament.overviewPage, teamNames);
      const pages = await run.resolveLinks([
        ...data.stats.map((s) => s.link),
        ...data.roster.map((r) => r.link),
        ...staff.map((s) => s.link),
      ]);
      const teamData = await run.teamsByName(teamNames);

      // Display-name fallback: the name used on the scoreboard/roster, preferring the canonical link's own.
      const fallbackNames = new Map<string, string>();
      for (const { link, name } of [...data.stats, ...data.roster, ...staff.map((s) => ({ link: s.link, name: s.link }))]) {
        const page = pages.get(link)!;
        if (!fallbackNames.has(page) || link === page) fallbackNames.set(page, name);
      }
      const playerData = await run.playersByPage(fallbackNames.keys());

      const teamInputs: TeamInput[] = [...teamNames].map((name) => {
        const row = teamData.get(name);
        return { leaguepediaName: name, shortName: row?.Short || null, region: row?.Region || null };
      });
      const playerInputs: PlayerInput[] = [...fallbackNames].map(([page, name]) => {
        const row = playerData.get(page);
        return {
          leaguepediaPage: page,
          displayName: row?.ID || name,
          realName: row?.Name || null,
          country: row?.Country || null,
        };
      });

      const written = await (db.begin(async (tx) => {
        const tournamentId = await upsertTournament(tx, tournament);
        const teamIds = await upsertTeams(tx, teamInputs);
        const playerIds = await upsertPlayers(tx, playerInputs);
        const teamId = (name: string) => teamIds.get(name)!;
        const playerId = (link: string) => playerIds.get(pages.get(link)!)!;
        const nullableTeamId = (name: string | null) => (name === null ? null : teamId(name));

        const rosterEntries: RosterEntryInput[] = data.roster.map((r) => ({
          teamId: teamId(r.teamName),
          playerId: playerId(r.link),
          role: r.role,
        }));
        await replaceTournamentRoster(tx, tournamentId, rosterEntries);
        // Head-coach events of every team of the tournament, replaced as a whole like the roster.
        await replaceStaffChanges(
          tx,
          [...teamNames].map(teamId),
          HEAD_COACH_ROLE,
          staff.map((s) => ({
            teamId: teamId(s.teamName),
            playerId: playerId(s.link),
            role: HEAD_COACH_ROLE,
            direction: s.direction,
            changeDate: s.date,
          })),
        );

        const matchIds = await upsertMatches(
          tx,
          data.matches.map((m) => ({
            leaguepediaMatchId: m.leaguepediaMatchId,
            tournamentId,
            team1Id: nullableTeamId(m.team1Name),
            team2Id: nullableTeamId(m.team2Name),
            team1Score: m.team1Score,
            team2Score: m.team2Score,
            winner: m.winner,
            bestOf: m.bestOf,
            scheduledAt: m.scheduledAt,
            weekLabel: m.weekLabel,
          })),
        );

        const statsByGame = Map.groupBy(data.stats, (s) => s.gameId);
        let playerGameStats = 0;
        for (const game of data.games) {
          const gameId = await upsertGame(tx, {
            leaguepediaGameId: game.leaguepediaGameId,
            matchId: matchIds.get(game.leaguepediaMatchId)!,
            gameNumber: game.gameNumber,
            playedAt: game.playedAt,
            winnerSide: game.winnerSide,
            durationSeconds: game.durationSeconds,
            patch: game.patch,
            teams: [
              { ...game.teams[0], teamId: teamId(game.teams[0].teamName) },
              { ...game.teams[1], teamId: teamId(game.teams[1].teamName) },
            ],
          });
          const rows: PlayerGameStatsInput[] = (statsByGame.get(game.leaguepediaGameId) ?? []).map((s) => ({
            playerId: playerId(s.link),
            teamId: teamId(s.teamName),
            role: s.role,
            champion: s.champion,
            won: s.won,
            kills: s.kills,
            deaths: s.deaths,
            assists: s.assists,
            cs: s.cs,
            gold: s.gold,
            visionScore: s.visionScore,
            damageToChampions: s.damageToChampions,
          }));
          await replaceGamePlayerStats(tx, gameId, rows);
          playerGameStats += new Set(rows.map((r) => r.playerId)).size;
        }
        // Mirror upstream: a game renamed or removed within an ingested match must not linger.
        // Keep every GameId still present upstream, even if its row was skipped this run, and
        // never prune when Leaguepedia returned no games at all for the tournament.
        if (data.upstreamGameIds.length > 0) {
          await deleteStaleGames(tx, [...matchIds.values()], data.upstreamGameIds);
        }
        return {
          matches: matchIds.size,
          games: data.games.length,
          playerGameStats,
          rosterEntries: new Set(rosterEntries.map((e) => `${e.teamId}|${e.playerId}|${e.role}`)).size,
        };
      }) as Promise<Omit<typeof totals, "tournaments">>);

      totals.tournaments++;
      totals.matches += written.matches;
      totals.games += written.games;
      totals.playerGameStats += written.playerGameStats;
      totals.rosterEntries += written.rosterEntries;
      log(
        `wrote ${tournament.overviewPage}: ${written.matches} matches, ${written.games} games, ` +
          `${written.playerGameStats} player stats, ${written.rosterEntries} roster entries`,
      );
    }

    const counts: IngestionCounts = {
      ...totals,
      unresolvedPlayers: run.unresolved.size,
      warnings: run.warnings,
    };
    // Playoffs dates published after items were granted move the split end later (odd/tasks/m4-public-beta.md S6b).
    const { extended } = await refreshItemExpiries(db, { competitionSlug, now: options.now ?? new Date() });
    await finishIngestionRun(db, runId, { status: "succeeded", counts });
    return { runId, counts, itemExpiriesExtended: extended };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishIngestionRun(db, runId, { status: "failed", error: message }).catch(() => undefined);
    throw error;
  }
}
