/**
 * Rich, deterministic fixture for the visual harness: one full competition (10 teams x 5 players + a head coach each,
 * 6 weeks, played weeks with box scores), an item catalog, a signed-in user with a collection at every tier, items,
 * packs of every source, a lineup near the cost cap and past lineups with final results, a ranking of 20 users and
 * two private leagues.
 *
 * Everything goes through the project's own public functions (repositories and services), never hand-written rows,
 * with three narrow exceptions inside the throw-away test schema, each commented where it happens:
 *   - `packs.seed` of packs chosen for the captures is set to a seed picked for a rich draw (draws are pure
 *     functions of the seed, `src/packs/draw.ts`);
 *   - `crypto.randomBytes` is replaced while the daily card / a league is created, so the otherwise random seed and
 *     invite code are fixed;
 *   - a few reads (user ids, identities) are plain selects.
 *
 * Who plays is real when it can be: the teams, players, roles and head coaches of the latest complete LEC roster of
 * the local development database (`public` schema, read in a READ ONLY transaction, never written), so the portraits
 * (ADR 0013) and logos (ADR 0014) match the person, the role and the team. Without one the cast is fictional. Stats,
 * schedule, users, lineups, packs and leagues are always synthetic.
 *
 * The clock of the fixture is {@link NOW}: weeks 1-4 are played and final, week 5 is open (lock in 76 h), week 6 is
 * upcoming. Run it twice and you get the same pages (the manifest of the capture records the page hashes).
 */
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { joinCompetition } from '../../src/accounts/index.ts';
import { mulberry32, type Rng } from '../../src/calibration/economy/prng.ts';
import { addCardCopies, getCollection, hashProviderIdentity } from '../../src/collection/index.ts';
import type { CardCopies } from '../../src/collection/index.ts';
import type { Sql } from '../../src/db/client.ts';
import {
  replaceGamePlayerStats,
  replaceStaffChanges,
  replaceTournamentRoster,
  upsertGame,
  upsertMatches,
  upsertPlayers,
  upsertTeams,
  upsertTournament,
} from '../../src/esports/repository.ts';
import { HEAD_COACH_ROLE } from '../../src/esports/types.ts';
import type { MatchInput, PlayerGameStatsInput, Role, Side } from '../../src/esports/types.ts';
import { defaultConfig, ITEM_TIERS, TIERS } from '../../src/game/config.ts';
import type { ItemTier, Tier } from '../../src/game/config.ts';
import { addInventoryItems, listInventory, listItemDefinitions, replaceItemCatalog } from '../../src/items/index.ts';
import type { ItemDefinition, ItemDefinitionInput, ItemSource } from '../../src/items/index.ts';
import { createLeague, joinLeagueByCode } from '../../src/leagues/index.ts';
import { competitionRanking, equipItem, getLineupForWeek, materializeItemSettlement, saveLineup } from '../../src/lineups/index.ts';
import type { SlotName, WeekRef } from '../../src/lineups/index.ts';
import {
  claimDailyCard,
  drawDailyCard,
  drawPack,
  grantFinalWeeklyPacks,
  grantWelcomePack,
  listPacks,
  loadPackPool,
  openPack,
} from '../../src/packs/index.ts';
import type { Pack, PackPool } from '../../src/packs/index.ts';
import { findOrCreateUserByIdentity } from '../../src/accounts/index.ts';

// --- The fixed world ----------------------------------------------------------------------------------------------

/** "Now" of every capture: 76 h before the lock of week 5. Seconds are 30 so countdown minutes are stable for ±30 s. */
export const NOW_ISO = '2027-02-17T11:59:30Z';
export const NOW = new Date(NOW_ISO);
export const SLUG = 'lec';
export const SEASON = 2027;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Lock of week 1; later weeks follow every 7 days (Saturday 16:00 UTC). */
const FIRST_LOCK = Date.UTC(2027, 0, 23, 16);
/** Matches of a week, in hours after its lock. */
const MATCH_OFFSETS_H = [0, 2, 4, 24, 26];
/** End of the split: items granted now live until the day after. */
export const SPLIT_END = new Date(Date.UTC(2027, 2, 15));
const PLAYED_WEEKS = 4;
const WEEKS = 6;
const CURRENT_WEEK = 5;

const ROLES: readonly Role[] = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

/** Fictional teams (name, short name) of the fallback cast: no real organisation, no logos. */
const TEAMS: readonly (readonly [string, string])[] = [
  ['Aurora Wolves', 'AUW'],
  ['Crimson Tide', 'CRT'],
  ['Nova Syndicate', 'NVS'],
  ['Iron Vanguard', 'IRV'],
  ['Silent Harbor', 'SLH'],
  ['Ember Forge', 'EMF'],
  ['Lunar Pact', 'LNP'],
  ['Stormcallers', 'STC'],
  ['Verdant Order', 'VRD'],
  ['Obsidian Crown', 'OBC'],
];

const NICKS = [
  'Kestrel', 'Maelo', 'Nyx', 'Corvin', 'Talos', 'Ember', 'Quill', 'Drift', 'Sable', 'Rook',
  'Vesper', 'Atlas', 'Brindle', 'Cinder', 'Dusk', 'Elowen', 'Fenwick', 'Garnet', 'Halcyon', 'Isolde',
  'Jovian', 'Kaito', 'Lyra', 'Marrow', 'Nimbus', 'Orin', 'Pyre', 'Quorra', 'Riven_', 'Solene',
  'Tamsin', 'Umbra', 'Valen', 'Wisp', 'Xander', 'Yarrow', 'Zephyr', 'Aldric', 'Bramble', 'Caspian',
  'Dagny', 'Eldon', 'Fable', 'Gideon', 'Hollis', 'Indigo', 'Juno', 'Knox', 'Lucan', 'Mirth',
];
const COACH_NAMES = ['Harlan', 'Odette', 'Bastian', 'Ingrid', 'Soren', 'Matilda', 'Rafferty', 'Livia', 'Anselm', 'Greta'];
const OTHER_USERS = [
  'Pixel Pilgrim', 'Nina Okoye', 'Tomás Rivera', 'Saffron', 'DraftDemon', 'Mei Lin', 'Bruno Keller', 'Zoë Andersson',
  'Lucky Seven', 'Farah Haddad', 'ColdBrew', 'Oskar Nyberg', 'Priya Nair', 'Gilded Owl', 'Jonas Weber', 'Aiko Mori',
  'Rhea Castillo', 'Big Tilt',
];

/** Champions per role (Data Dragon display names); only those in the local manifest are used. */
const CHAMPION_POOLS: Record<Role, readonly string[]> = {
  Top: ['Aatrox', 'Camille', 'Fiora', 'Gnar', 'Jax', 'Ornn', 'Renekton', 'Sett', 'Gwen', 'K\'Sante', 'Jayce', 'Malphite'],
  Jungle: ['Lee Sin', 'Viego', 'Vi', 'Nidalee', 'Elise', 'Sejuani', 'Rell', 'Kindred', 'Maokai', 'Xin Zhao', 'Nocturne', 'Hecarim'],
  Mid: ['Ahri', 'Syndra', 'Orianna', 'Azir', 'Viktor', 'Taliyah', 'Akali', 'Sylas', 'Ryze', 'Corki', 'Zoe', 'Cassiopeia'],
  Bot: ['Jinx', 'Kai\'Sa', 'Ezreal', 'Caitlyn', 'Varus', 'Lucian', 'Ashe', 'Xayah', 'Aphelios', 'Sivir', 'Draven', 'Tristana'],
  Support: ['Thresh', 'Nautilus', 'Rakan', 'Alistar', 'Lulu', 'Karma', 'Braum', 'Leona', 'Nami', 'Renata Glasc', 'Soraka', 'Bard'],
};

/** Base box-score per game by role: kills, deaths, assists, cs, gold, vision, damage. */
const BASE: Record<Role, readonly [number, number, number, number, number, number, number]> = {
  Top: [2.8, 2.4, 4.5, 270, 12400, 28, 17000],
  Jungle: [2.6, 2.4, 7.0, 190, 11200, 44, 12000],
  Mid: [3.8, 2.2, 5.5, 290, 13200, 30, 20500],
  Bot: [4.4, 2.0, 5.0, 310, 13800, 28, 23000],
  Support: [1.2, 2.8, 9.5, 40, 8200, 92, 7000],
};

// --- Public shapes ------------------------------------------------------------------------------------------------

export interface SeededPlayer {
  id: number;
  name: string;
  role: Role;
  teamIndex: number;
  teamId: number;
  /** 0.6 .. 1.4: how well the player scores in the played weeks. */
  skill: number;
  champion: string;
  /** Leaguepedia page stored for the player (portraits are looked up by it). */
  page: string;
}

export interface SeededUser {
  id: number;
  name: string;
  /** Discord subject of the fake sign-in. */
  subject: string;
}

export interface WeekInfo {
  index: number;
  label: string;
  tournamentId: number;
  lockAt: Date;
  /** Path of the results page. */
  resultsPath: string;
}

export interface World {
  now: Date;
  slug: string;
  season: number;
  main: SeededUser;
  casual: SeededUser;
  weeks: WeekInfo[];
  /** The open week (week 5). */
  current: WeekInfo;
  players: SeededPlayer[];
  teamIds: number[];
  packs: {
    /** Unopened pack pages of the main user, by source. */
    welcome: number;
    weekly: number[];
    extra: number[];
    /** An opened pack with a rich draw (no discards). */
    opened: number;
    /** An opened pack with several items that overflowed the inventory (shows the discard notice). */
    openedDiscard: number;
    /** Unopened welcome pack of the casual user. */
    casualWelcome: number;
  };
  /** League ids and the invite code (not secret: the fixture is throw-away) of the owned one. */
  leagues: { owned: number; joined: number; ownedCode: string };
  /** A player card of the main user that can be tiered up now. */
  tierUpPlayerId: number;
  /** What the fixture holds, for the manifest. */
  summary: Record<string, unknown>;
}

export interface SeedOptions {
  main: { name: string };
  casual: { name: string };
  identityHashSecret: string;
  log?: (message: string) => void;
}

// --- Determinism helpers ------------------------------------------------------------------------------------------

/**
 * Runs `fn` with `crypto.randomBytes` answering from `generator` (ESM named imports of the builtin are live, so
 * `src/packs/draw.ts` and `src/leagues/service.ts` see it). Restored afterwards, also on failure.
 */
async function withRandomBytes<T>(generator: (size: number) => Buffer, fn: () => Promise<T>): Promise<T> {
  const original = crypto.randomBytes;
  (crypto as { randomBytes: unknown }).randomBytes = (size: number, callback?: unknown) =>
    callback === undefined ? generator(size) : original(size, callback as never);
  syncBuiltinESMExports();
  try {
    return await fn();
  } finally {
    (crypto as { randomBytes: unknown }).randomBytes = original;
    syncBuiltinESMExports();
  }
}

/** A deterministic byte stream. */
function byteStream(seed: number): (size: number) => Buffer {
  const rng = mulberry32(seed);
  return (size) => Buffer.from(Array.from({ length: size }, () => Math.floor(rng() * 256)));
}

const seedBytes = (seed: number): Buffer => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(seed >>> 0);
  return bytes;
};

/** The first seed (from `from`) whose draw satisfies `wanted`; throws when none is found, so a rule change is loud. */
function findSeed(label: string, wanted: (seed: number) => boolean, from = 1): number {
  for (let seed = from; seed < from + 600_000; seed += 1) if (wanted(seed)) return seed;
  throw new Error(`No pack seed found for "${label}"`);
}

function loadChampionNames(): string[] {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../../public/champions/manifest.json', import.meta.url), 'utf8')) as {
      champions: Record<string, unknown>;
    };
    return Object.keys(manifest.champions).sort();
  } catch {
    return [];
  }
}

// --- Who plays ----------------------------------------------------------------------------------------------------

/** The teams, players and head coaches of the fixture. `players` is grouped by team, in the order of `ROLES`. */
interface Cast {
  /** Where it comes from, for the log and the manifest. */
  source: string;
  teams: { name: string; short: string | null }[];
  players: { teamIndex: number; role: Role; name: string; page: string }[];
  /** One head coach per team, in team order. */
  coaches: { name: string; page: string }[];
}

const TEAM_COUNT = 10;

function fictionalCast(): Cast {
  return {
    source: 'fictional',
    teams: TEAMS.map(([name, short]) => ({ name, short })),
    players: TEAMS.flatMap((_, teamIndex) =>
      ROLES.map((role, roleIndex) => {
        const name = NICKS[teamIndex * ROLES.length + roleIndex] as string;
        return { teamIndex, role, name, page: name };
      }),
    ),
    coaches: COACH_NAMES.map((name) => ({ name, page: `${name} (coach)` })),
  };
}

/**
 * The newest LEC tournament of the development database whose roster is complete (ten teams, exactly one player per
 * role and at least one coach each), or null. Read only.
 */
async function loadRealCast(sql: Sql): Promise<Cast | null> {
  return sql.begin('read only', async (tx) => {
    const [schema] = await tx<{ ready: boolean }[]>`
      select to_regclass('public.tournament_roster') is not null and to_regclass('public.staff_changes') is not null as ready`;
    if (!schema?.ready) return null;
    const rows = await tx<
      { tournament: string; team: string; short: string | null; role: Role | 'Coach'; name: string; page: string; headSince: string | null }[]
    >`
      select t.overview_page as tournament, tm.leaguepedia_name as team, tm.short_name as short, r.role,
             p.display_name as name, p.leaguepedia_page as page,
             (select max(s.change_date)::text from public.staff_changes s
              where s.team_id = r.team_id and s.player_id = r.player_id and s.role = ${HEAD_COACH_ROLE} and s.direction = 'join') as "headSince"
      from public.tournament_roster r
      join public.tournaments t on t.id = r.tournament_id
      join public.competitions c on c.id = t.competition_id
      join public.teams tm on tm.id = r.team_id
      join public.players p on p.id = r.player_id
      where c.slug = ${SLUG}
      order by t.season desc, t.start_date desc nulls last, t.id desc, tm.leaguepedia_name collate "C", p.leaguepedia_page collate "C"`;
    // A Map keeps the query order: newest tournament first.
    const tournaments = Map.groupBy(rows, (row) => row.tournament);
    for (const [tournament, roster] of tournaments) {
      const teams = [...Map.groupBy(roster, (row) => row.team).values()];
      if (teams.length !== TEAM_COUNT) continue;
      const cast: Cast = { source: `public schema, ${tournament}`, teams: [], players: [], coaches: [] };
      const playing = new Set(roster.filter((row) => row.role !== 'Coach').map((row) => row.page));
      for (const [teamIndex, members] of teams.entries()) {
        const lineup = ROLES.map((role) => members.filter((row) => row.role === role));
        // The head coach: the coach with the latest head-coach appointment, else the first by page.
        const coach = members
          .filter((row) => row.role === 'Coach' && !playing.has(row.page))
          .sort((a, b) => (b.headSince ?? '').localeCompare(a.headSince ?? ''))[0];
        if (!coach || lineup.some((candidates) => candidates.length !== 1)) break;
        cast.teams.push({ name: coach.team, short: coach.short });
        cast.players.push(...lineup.map(([row]) => ({ teamIndex, role: row!.role as Role, name: row!.name, page: row!.page })));
        cast.coaches.push({ name: coach.name, page: coach.page });
      }
      if (cast.coaches.length === TEAM_COUNT && new Set(cast.players.map((p) => p.page)).size === cast.players.length) return cast;
    }
    return null;
  }) as Promise<Cast | null>;
}

// --- Esports data -------------------------------------------------------------------------------------------------

interface Esports {
  tournamentId: number;
  teamIds: number[];
  players: SeededPlayer[];
  weeks: WeekInfo[];
  /** See {@link Cast.source}. */
  cast: string;
}

async function seedEsports(sql: Sql, rng: Rng, log: (m: string) => void): Promise<Esports> {
  const available = loadChampionNames();
  const usable = new Set(available);
  const pools = Object.fromEntries(
    ROLES.map((role) => {
      const wanted = CHAMPION_POOLS[role].filter((name) => usable.has(name));
      // A missing manifest or a renamed champion must not stop the harness: fill with whatever exists.
      const fill = available.filter((name) => !wanted.includes(name));
      return [role, [...wanted, ...fill].slice(0, 14)];
    }),
  ) as Record<Role, string[]>;
  if (available.length === 0) log('warning: public/champions/manifest.json is missing (run `npm run assets:champions`): cards will have no art');

  const lecId = await upsertTournament(sql, {
    competitionSlug: SLUG,
    overviewPage: 'LEC/2027 Season/Winter Season',
    name: 'LEC 2027 Winter',
    season: SEASON,
    startDate: '2027-01-23',
    endDate: '2027-03-14',
  });
  await upsertTournament(sql, {
    competitionSlug: 'les',
    overviewPage: 'LES/2027 Season/Spring Split',
    name: 'LES 2027 Spring',
    season: SEASON,
    startDate: '2027-03-06',
    endDate: '2027-05-09',
  });
  const cast = (await loadRealCast(sql)) ?? fictionalCast();
  log(`cast: ${cast.source}`);
  const teamMap = await upsertTeams(sql, cast.teams.map(({ name, short }) => ({ leaguepediaName: name, shortName: short, region: 'EMEA' })));
  const teamIds = cast.teams.map(({ name }) => teamMap.get(name)!);

  const players: SeededPlayer[] = cast.players.map(({ teamIndex, role, name, page }) => {
    const roleIndex = ROLES.indexOf(role);
    return {
      id: 0,
      name,
      role,
      teamIndex,
      teamId: teamIds[teamIndex] as number,
      // About one player in seven is a star.
      skill: (teamIndex * 3 + roleIndex * 5) % 7 === 0 ? 1.25 + rng() * 0.15 : 0.62 + rng() * 0.6,
      champion: pools[role][(teamIndex * 5 + roleIndex * 3 + teamIndex) % pools[role].length] as string,
      page,
    };
  });
  const playerIds = await upsertPlayers(
    sql,
    [
      ...players.map((p) => ({ leaguepediaPage: p.page, displayName: p.name, realName: null, country: null })),
      ...cast.coaches.map(({ name, page }) => ({ leaguepediaPage: page, displayName: name, realName: null, country: null })),
    ],
  );
  for (const player of players) player.id = playerIds.get(player.page)!;
  const coachIds = cast.coaches.map(({ page }) => playerIds.get(page)!);

  await replaceTournamentRoster(sql, lecId, [
    ...players.map((p) => ({ teamId: p.teamId, playerId: p.id, role: p.role })),
    ...teamIds.map((teamId, index) => ({ teamId, playerId: coachIds[index] as number, role: 'Coach' as const })),
  ]);
  await replaceStaffChanges(
    sql,
    teamIds,
    HEAD_COACH_ROLE,
    teamIds.map((teamId, index) => ({ teamId, playerId: coachIds[index] as number, role: HEAD_COACH_ROLE, direction: 'join' as const, changeDate: '2027-01-02' })),
  );

  // Round-robin (circle method): week k plays round k.
  const rounds: [number, number][][] = [];
  const ring = teamIds.map((_, index) => index);
  for (let round = 0; round < WEEKS; round += 1) {
    rounds.push(Array.from({ length: 5 }, (_, i) => [ring[i] as number, ring[9 - i] as number] as [number, number]));
    ring.splice(1, 0, ring.pop() as number);
  }

  const weeks: WeekInfo[] = [];
  const matches: MatchInput[] = [];
  const fixtures: { id: string; week: number; home: number; away: number; at: Date }[] = [];
  for (let week = 0; week < WEEKS; week += 1) {
    const lockAt = new Date(FIRST_LOCK + week * 7 * DAY);
    const label = `Week ${week + 1}`;
    weeks.push({ index: week + 1, label, tournamentId: lecId, lockAt, resultsPath: `/c/${SLUG}/weeks/${lecId}/${encodeURIComponent(label)}` });
    (rounds[week] as [number, number][]).forEach(([home, away], slot) => {
      const id = `viz-w${week + 1}-${slot + 1}`;
      const at = new Date(lockAt.getTime() + (MATCH_OFFSETS_H[slot] as number) * HOUR);
      fixtures.push({ id, week, home, away, at });
      matches.push({
        leaguepediaMatchId: id,
        tournamentId: lecId,
        team1Id: teamIds[home] as number,
        team2Id: teamIds[away] as number,
        team1Score: null,
        team2Score: null,
        winner: null,
        bestOf: 1,
        scheduledAt: at,
        weekLabel: label,
      });
    });
  }
  const matchIds = await upsertMatches(sql, matches);

  const strength = teamIds.map(() => 0.6 + rng() * 0.8);
  for (const fixture of fixtures.filter((f) => f.week < PLAYED_WEEKS)) {
    const homeWins = rng() < (strength[fixture.home] as number) / ((strength[fixture.home] as number) + (strength[fixture.away] as number));
    const winnerSide: Side = homeWins ? 1 : 2;
    const team = (index: number, won: boolean, side: Side) => ({
      side,
      teamId: teamIds[index] as number,
      kills: Math.round((won ? 17 : 8) * (0.8 + rng() * 0.5)),
      towers: Math.round(won ? 8 + rng() * 3 : 2 + rng() * 3),
      dragons: Math.round(won ? 2.2 + rng() * 2 : rng() * 2),
      barons: won ? Math.round(rng() * 1.6) : 0,
      riftHeralds: Math.round(rng() * 2),
      inhibitors: won ? 1 + Math.round(rng() * 2) : 0,
      voidGrubs: Math.round(rng() * 6),
    });
    const gameId = await upsertGame(sql, {
      leaguepediaGameId: `${fixture.id}-g1`,
      matchId: matchIds.get(fixture.id)!,
      gameNumber: 1,
      playedAt: fixture.at,
      winnerSide,
      durationSeconds: 1500 + Math.round(rng() * 900),
      patch: '27.4',
      teams: [team(fixture.home, homeWins, 1), team(fixture.away, !homeWins, 2)],
    });
    const lines: PlayerGameStatsInput[] = [];
    for (const [index, won] of [[fixture.home, homeWins], [fixture.away, !homeWins]] as const) {
      for (const player of players.filter((p) => p.teamIndex === index)) {
        const [k, d, a, cs, gold, vision, damage] = BASE[player.role];
        const form = player.skill * (won ? 1.18 : 0.84) * (0.72 + rng() * 0.56);
        const alt = pools[player.role][(pools[player.role].indexOf(player.champion) + 5) % pools[player.role].length] as string;
        lines.push({
          playerId: player.id,
          teamId: player.teamId,
          role: player.role,
          // Signature champion three weeks out of four, another one in the last played week.
          champion: fixture.week === PLAYED_WEEKS - 1 ? alt : player.champion,
          won,
          kills: Math.round(k * form),
          deaths: Math.max(0, Math.round((d / form) * (0.6 + rng() * 0.8))),
          assists: Math.round(a * form),
          cs: Math.round(cs * (0.9 + form * 0.1)),
          gold: Math.round(gold * (0.85 + form * 0.15)),
          visionScore: Math.round(vision * (0.8 + rng() * 0.4)),
          damageToChampions: Math.round(damage * form),
        });
      }
    }
    await replaceGamePlayerStats(sql, gameId, lines);
  }
  log(`esports: ${teamIds.length} teams, ${players.length} players, ${matches.length} matches (${PLAYED_WEEKS} played weeks)`);
  return { tournamentId: lecId, teamIds, players, weeks, cast: cast.source };
}

// --- Items --------------------------------------------------------------------------------------------------------

/** A hand-written catalog (not calibrated): every role, the generic deaths item and the coach, in all four tiers. */
function itemCatalog(): ItemDefinitionInput[] {
  const tiered = (
    target: 'player' | 'coach',
    role: Role | null,
    stat: ItemDefinitionInput['stat'],
    op: '>=' | '<=',
    thresholds: readonly [number, number, number, number],
  ): ItemDefinitionInput[] =>
    ITEM_TIERS.map((tier, index) => ({ target, role, stat, op, threshold: thresholds[index] as number, tier }));
  return [
    ...tiered('player', 'Top', 'kills', '>=', [1.5, 2.5, 3.5, 4.5]),
    ...tiered('player', 'Top', 'damage_to_champions', '>=', [14000, 17000, 20000, 23000]),
    ...tiered('player', 'Jungle', 'assists', '>=', [5, 7, 9, 11]),
    ...tiered('player', 'Jungle', 'vision_score', '>=', [35, 45, 55, 65]),
    ...tiered('player', 'Mid', 'kills', '>=', [2.5, 3.5, 4.5, 5.5]),
    ...tiered('player', 'Mid', 'cs', '>=', [260, 290, 320, 350]),
    ...tiered('player', 'Bot', 'damage_to_champions', '>=', [18000, 21000, 24000, 27000]),
    ...tiered('player', 'Bot', 'gold', '>=', [11500, 13000, 14500, 16000]),
    ...tiered('player', 'Support', 'assists', '>=', [7, 9, 11, 13]),
    ...tiered('player', 'Support', 'vision_score', '>=', [70, 85, 100, 115]),
    ...tiered('player', null, 'deaths', '<=', [3.5, 2.5, 1.5, 0.5]),
    ...tiered('coach', null, 'dragons', '>=', [1.5, 2, 2.5, 3]),
    ...tiered('coach', null, 'towers', '>=', [6, 7.5, 9, 10.5]),
    ...tiered('coach', null, 'kills', '>=', [11, 14, 17, 20]),
  ];
}

const SOURCES: readonly ItemSource[] = ['welcome', 'daily', 'weekly', 'extra', 'daily', 'weekly'];

interface ItemWish {
  tier: ItemTier;
  /** A role, 'coach' or 'any' (the generic deaths item). */
  slot: Role | 'coach' | 'any';
  /** Which of the several definitions with that tier and slot (cycles). */
  variant?: number;
}

function definitionFor(definitions: readonly ItemDefinition[], wish: ItemWish): ItemDefinition {
  const matching = definitions.filter(
    (d) =>
      d.tier === wish.tier &&
      (wish.slot === 'coach' ? d.target === 'coach' : wish.slot === 'any' ? d.target === 'player' && d.role === null : d.target === 'player' && d.role === wish.slot),
  );
  if (matching.length === 0) throw new Error(`No item definition for ${JSON.stringify(wish)}`);
  return matching[(wish.variant ?? 0) % matching.length] as ItemDefinition;
}

// --- Seeding ------------------------------------------------------------------------------------------------------

export async function seedWorld(sql: Sql, options: SeedOptions): Promise<World> {
  const log = options.log ?? (() => undefined);
  const rng = mulberry32(20270217);
  const esports = await seedEsports(sql, rng, log);
  const { players, teamIds, weeks } = esports;
  const week = (index: number): WeekInfo => weeks[index - 1] as WeekInfo;
  const ref = (index: number): WeekRef => ({ tournamentId: esports.tournamentId, weekLabel: week(index).label });
  const before = (index: number, hours = 24) => new Date(week(index).lockAt.getTime() - hours * HOUR);

  // Users: the two personas were created by the real (fake-provider) sign-in; the others are created directly.
  const userByName = async (name: string): Promise<SeededUser> => {
    const [row] = await sql<{ id: number; subject: string }[]>`
      select u.id, i.subject from users u join user_identities i on i.user_id = u.id
      where u.display_name = ${name} and i.provider = 'discord' limit 1`;
    if (!row) throw new Error(`The persona "${name}" is not signed in`);
    return { id: row.id, name, subject: row.subject };
  };
  const main = await userByName(options.main.name);
  const casual = await userByName(options.casual.name);
  for (const user of [main, casual]) await joinCompetition(sql, user.id, SLUG);
  const others: SeededUser[] = [];
  for (const [index, name] of OTHER_USERS.entries()) {
    const user = await findOrCreateUserByIdentity(sql, { provider: 'discord', subject: `viz-${index + 1}`, displayName: name, avatarUrl: null });
    await joinCompetition(sql, user.id, SLUG);
    others.push({ id: user.id, name, subject: `viz-${index + 1}` });
  }

  // Item catalog.
  await replaceItemCatalog(sql, { competitionSlug: SLUG, season: SEASON }, itemCatalog());
  const definitions = await listItemDefinitions(sql, { competitionSlug: SLUG });

  // --- The main user's collection: every tier of every role, players and coaches ----------------------------------
  const tierOfPlayer = (p: SeededPlayer): Tier => TIERS[(p.teamIndex + ROLES.indexOf(p.role)) % 5] as Tier;
  const coachTier = (teamIndex: number): Tier => TIERS[teamIndex % 5] as Tier;
  const copies: CardCopies[] = [];
  const copiesOf = (card: CardCopies['card'], tier: Tier, ordinal: number) => {
    if (tier === 'gray') return;
    // 1..3 copies at the current tier (3 = ready to tier up, except gold); some spare copies one tier below.
    copies.push({ card, tier, count: tier === 'gold' ? 1 + (ordinal % 2) : 1 + (ordinal % 3) });
    const below = TIERS[TIERS.indexOf(tier) - 1] as Tier;
    if (below !== 'gray' && ordinal % 2 === 0) copies.push({ card, tier: below, count: 1 + (ordinal % 2) });
  };
  players.forEach((p, i) => copiesOf({ kind: 'player', playerId: p.id }, tierOfPlayer(p), i));
  teamIds.forEach((teamId, i) => copiesOf({ kind: 'coach', teamId }, coachTier(i), i));
  await addCardCopies(sql, { userId: main.id, competitionSlug: SLUG }, copies);
  // The casual user owns a handful of cards only.
  await addCardCopies(sql, { userId: casual.id, competitionSlug: SLUG }, [
    { card: { kind: 'player', playerId: (players[2] as SeededPlayer).id }, tier: 'green', count: 2 },
    { card: { kind: 'player', playerId: (players[7] as SeededPlayer).id }, tier: 'blue' },
    { card: { kind: 'coach', teamId: teamIds[3] as number }, tier: 'green' },
  ]);
  // A player card of the main user that can be raised right now (3 copies at purple).
  const tierUpPlayer = players.find((p) => tierOfPlayer(p) === 'purple' && p.role === 'Mid') as SeededPlayer;
  await addCardCopies(sql, { userId: main.id, competitionSlug: SLUG }, [{ card: { kind: 'player', playerId: tierUpPlayer.id }, tier: 'purple', count: 3 }]);

  const mainScope = { userId: main.id, competitionSlug: SLUG };
  const mainTiers = async (): Promise<Map<string, Tier>> => {
    const collection = await getCollection(sql, { ...mainScope, season: SEASON });
    return new Map(collection.map((entry) => [entry.card.kind === 'player' ? `player:${entry.card.playerId}` : `coach:${entry.card.teamId}`, entry.tier]));
  };

  /** Players of a lineup chosen by `score` (higher first), at most 2 per team, under the cap for the user's tiers. */
  const chooseLineup = (tiers: Map<string, Tier>, score: (p: SeededPlayer) => number, coachIndex: number) => {
    const perTeam = new Map<number, number>();
    const slots: Partial<Record<Role, number>> = {};
    let cost = defaultConfig.cardCost[tiers.get(`coach:${teamIds[coachIndex]}`) ?? 'gray'];
    for (const [i, role] of ROLES.entries()) {
      const rest = (ROLES.length - i - 1) * defaultConfig.cardCost.gray;
      const choice = players
        .filter((p) => p.role === role && (perTeam.get(p.teamIndex) ?? 0) < 2)
        .sort((a, b) => score(b) - score(a))
        .find((p) => cost + defaultConfig.cardCost[tiers.get(`player:${p.id}`) ?? 'gray'] + rest <= defaultConfig.lineupCap - 6);
      if (!choice) throw new Error(`No ${role} fits the lineup`);
      slots[role] = choice.id;
      perTeam.set(choice.teamIndex, (perTeam.get(choice.teamIndex) ?? 0) + 1);
      cost += defaultConfig.cardCost[tiers.get(`player:${choice.id}`) ?? 'gray'];
    }
    return { slots, coachTeamId: teamIds[coachIndex] as number };
  };
  const mustSave = async (userId: number, index: number, input: ReturnType<typeof chooseLineup>, at: Date) => {
    const result = await saveLineup(sql, userId, SLUG, ref(index), input, at);
    if (!result.ok) throw new Error(`saveLineup failed for user ${userId}, week ${index}: ${JSON.stringify(result)}`);
  };

  // --- Past lineups of every user (weeks 1-4) ---------------------------------------------------------------------
  const mainTiersAtStart = await mainTiers();
  const byStars = (p: SeededPlayer) => p.skill;
  const byLuck = (p: SeededPlayer) => ((p.id * 2654435761) % 997) / 997;
  await mustSave(main.id, 1, chooseLineup(mainTiersAtStart, byLuck, 4), before(1));
  await mustSave(main.id, 2, chooseLineup(mainTiersAtStart, byStars, 1), before(2));
  await mustSave(main.id, 3, chooseLineup(mainTiersAtStart, (p) => byLuck(p) + p.skill * 0.4, 6), before(3));
  await mustSave(main.id, 4, chooseLineup(mainTiersAtStart, (p) => ((p.id * 40503) % 991) / 991, 8), before(4));
  const gray = new Map<string, Tier>();
  for (const [index, user] of others.entries()) {
    for (let w = 1; w <= PLAYED_WEEKS; w += 1) {
      // Everyone saves week 1; later weeks are partly carried over from the previous one.
      if (w > 1 && (index + w) % 3 === 0) continue;
      const luck = mulberry32(index * 31 + w);
      // The first three are the sharp ones: they pick by form (with a little noise), the rest by luck.
      const score = index < 3 ? (p: SeededPlayer) => p.skill + luck() * 0.15 : () => luck();
      await mustSave(user.id, w, chooseLineup(gray, score, Math.floor(luck() * teamIds.length)), before(w, 20 + (index % 5)));
    }
  }
  // The casual user: a draft of three cards (the board shows empty slots).
  const casualDraft = { slots: { Top: (players[10] as SeededPlayer).id, Mid: (players[12] as SeededPlayer).id, Bot: (players[18] as SeededPlayer).id }, coachTeamId: null };
  await saveLineup(sql, casual.id, SLUG, ref(4), casualDraft, before(4));

  // --- Items: batch A, then the equips of week 4 (consumed at its lock) -------------------------------------------
  const batchA: ItemWish[] = [
    { tier: 'gold', slot: 'Top' },
    { tier: 'purple', slot: 'Jungle' },
    { tier: 'blue', slot: 'Mid' },
    { tier: 'blue', slot: 'Bot' },
    { tier: 'green', slot: 'Support' },
    { tier: 'gold', slot: 'coach' },
    { tier: 'purple', slot: 'any' },
    { tier: 'green', slot: 'Top', variant: 1 },
    { tier: 'green', slot: 'any' },
    { tier: 'blue', slot: 'coach', variant: 1 },
    { tier: 'purple', slot: 'Mid', variant: 1 },
  ];
  const grant = async (userId: number, wishes: readonly ItemWish[], at: Date, expiresAt = SPLIT_END) =>
    addInventoryItems(
      sql,
      { userId, competitionSlug: SLUG, now: at },
      wishes.map((wish, i) => ({ definitionId: definitionFor(definitions, wish).id, source: SOURCES[i % SOURCES.length] as ItemSource, expiresAt })),
    );
  await grant(main.id, batchA, new Date(Date.UTC(2027, 1, 1, 10)));

  /** Equips items (best tier first) on the slots they fit, until `max` succeeded; the lineup cost never passes `ceiling`. */
  const equipGreedily = async (index: number, at: Date, max: number, ceiling: number): Promise<number> => {
    let equipped = 0;
    const slotOrder: SlotName[] = ['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'Coach'];
    const available = (await listInventory(sql, mainScope)).filter((item) => item.status === 'available');
    available.sort((a, b) => ITEM_TIERS.indexOf(b.definition.tier) - ITEM_TIERS.indexOf(a.definition.tier) || a.id - b.id);
    for (const item of available) {
      if (equipped >= max) break;
      const current = await getLineupForWeek(sql, main.id, SLUG, ref(index), at);
      if (current && current.cost + defaultConfig.itemCost[item.definition.tier] > ceiling) continue;
      for (const slot of slotOrder) {
        if (item.definition.target === 'coach' ? slot !== 'Coach' : slot === 'Coach' || (item.definition.role !== null && item.definition.role !== slot)) continue;
        const result = await equipItem(sql, main.id, SLUG, ref(index), slot, item.id, at);
        if (result.ok) {
          equipped += 1;
          break;
        }
      }
    }
    return equipped;
  };
  const week4Items = await equipGreedily(4, before(4, 6), 3, defaultConfig.lineupCap);

  // --- Settle the played weeks, grant their packs, claim the daily cards ------------------------------------------
  for (let w = 1; w <= PLAYED_WEEKS; w += 1) await materializeItemSettlement(sql, SLUG, ref(w), NOW);
  // Only up to week 4: the carry-over of week 5 would copy a lineup onto the main user before they save their own.
  await competitionRanking(sql, SLUG, SEASON, ref(PLAYED_WEEKS), NOW);
  await grantFinalWeeklyPacks(sql, { competitionSlug: SLUG, season: SEASON, now: NOW });

  // Welcome packs, the way the sign-in flow would grant them (the pages then find the claim and grant nothing).
  for (const user of [main, casual]) {
    const result = await grantWelcomePack(sql, {
      userId: user.id,
      competitionSlug: SLUG,
      identityHash: hashProviderIdentity('discord', user.subject, options.identityHashSecret),
      now: new Date(Date.UTC(2027, 0, 22, 9)),
    });
    if (!result.granted) throw new Error(`The welcome pack of ${user.name} was not granted: ${result.reason}`);
  }

  const pool: PackPool = await loadPackPool(sql, SLUG);
  const dailySeeds = [
    findSeed('daily day -2', (s) => drawDailyCard(s, pool).kind === 'card', 11),
    findSeed('daily day -1', (s) => { const d = drawDailyCard(s, pool); return d.kind === 'item' && d.tier !== 'green'; }, 5000),
    findSeed('daily today', (s) => { const d = drawDailyCard(s, pool); return d.kind === 'card' && d.card.kind === 'player' && d.tier === 'gold'; }, 9000),
  ];
  for (const [i, seed] of dailySeeds.entries()) {
    const at = new Date(NOW.getTime() - (2 - i) * DAY);
    const result = await withRandomBytes((size) => (size === 4 ? seedBytes(seed) : byteStream(seed)(size)), () =>
      claimDailyCard(sql, { ...mainScope, now: at }),
    );
    if (!result.granted) throw new Error('The daily card was not granted');
  }

  // Packs of the main user: unopened ones keep a fixed seed; two are opened with seeds picked for a rich draw.
  const mainPacks = await listPacks(sql, mainScope);
  const weeklyPacks = mainPacks.filter((p) => p.source === 'weekly');
  const cleanSeed = findSeed(
    'opened pack',
    (s) => {
      const cards = drawPack(s, pool);
      const items = cards.filter((c) => c.kind === 'item').length;
      const tiers = new Set(cards.map((c) => c.tier));
      return items === 1 && tiers.size >= 4 && cards.some((c) => c.kind === 'card' && c.tier === 'gold' && c.card.kind === 'player') && cards.filter((c) => c.kind === 'card' && c.card.kind === 'coach').length <= 1;
    },
    100,
  );
  const overflowSeed = findSeed(
    'overflow pack',
    (s) => {
      const cards = drawPack(s, pool);
      const items = cards.filter((c) => c.kind === 'item');
      return items.length >= 3 && items.some((c) => c.tier === 'gold' || c.tier === 'purple') && cards.some((c) => c.kind === 'card' && c.tier !== 'gray');
    },
    100,
  );
  const first = weeklyPacks[0] as Pack;
  const second = weeklyPacks[1] as Pack;
  // Scenario tuning in the throw-away schema: the seed of a pack is only read when it is opened.
  await sql`update packs set seed = (id::bigint * 2654435761) % 4294967296 where opened_at is null`;
  await sql`update packs set seed = ${cleanSeed} where id = ${first.id}`;
  await sql`update packs set seed = ${overflowSeed} where id = ${second.id}`;
  const opened = await openPack(sql, { ...mainScope, packId: first.id, now: NOW });
  if (!opened.ok) throw new Error('Could not open the first pack');

  // Batch B fills the inventory up to 13; the overflow pack then discards the cheapest available items.
  const owned = (await listInventory(sql, mainScope)).length;
  const batchB: ItemWish[] = [
    { tier: 'gold', slot: 'Top', variant: 1 },
    { tier: 'purple', slot: 'Top' },
    { tier: 'purple', slot: 'Jungle', variant: 1 },
    { tier: 'blue', slot: 'Jungle' },
    { tier: 'gold', slot: 'Bot' },
    { tier: 'blue', slot: 'Support' },
    { tier: 'purple', slot: 'coach' },
    { tier: 'green', slot: 'Mid' },
    { tier: 'green', slot: 'Bot', variant: 1 },
    { tier: 'green', slot: 'Jungle' },
    { tier: 'green', slot: 'coach' },
    { tier: 'blue', slot: 'any' },
  ];
  const fillTo = Math.max(2, 13 - owned);
  await grant(main.id, batchB.slice(0, fillTo), NOW);
  // One item expires within a day: the inventory shows an expiring item.
  const [soonest] = await sql<{ id: number }[]>`
    select i.id from inventory_items i join item_definitions d on d.id = i.definition_id
    where i.user_id = ${main.id} and i.status = 'available' and d.tier = 'blue' order by i.id desc limit 1`;
  if (soonest) {
    // Scenario tuning in the throw-away schema: no public function shortens an expiry (they only extend it).
    await sql`update inventory_items set expires_at = ${new Date(NOW.getTime() + 20 * HOUR)} where id = ${soonest.id}`;
  }

  // --- The open week: a lineup of high tiers close to the cost cap, with items ------------------------------------
  const openedOverflow = await openPack(sql, { ...mainScope, packId: second.id, now: NOW });
  if (!openedOverflow.ok) throw new Error('Could not open the second pack');

  const tiers = await mainTiers();
  const want: Record<string, Tier> = { Top: 'gold', Jungle: 'purple', Mid: 'blue', Bot: 'green', Support: 'green', Coach: 'blue' };
  const perTeam = new Map<number, number>();
  const slots: Partial<Record<Role, number>> = {};
  for (const role of ROLES) {
    const candidates = players.filter((p) => p.role === role && (perTeam.get(p.teamIndex) ?? 0) < 2);
    const distance = (p: SeededPlayer) => Math.abs(TIERS.indexOf(tiers.get(`player:${p.id}`) ?? 'gray') - TIERS.indexOf(want[role] as Tier));
    const choice = candidates.sort((a, b) => distance(a) - distance(b) || b.skill - a.skill)[0] as SeededPlayer;
    slots[role] = choice.id;
    perTeam.set(choice.teamIndex, (perTeam.get(choice.teamIndex) ?? 0) + 1);
  }
  const wantedCoach = teamIds.findIndex((id) => (tiers.get(`coach:${id}`) ?? 'gray') === want.Coach);
  await mustSave(main.id, CURRENT_WEEK, { slots, coachTeamId: teamIds[wantedCoach >= 0 ? wantedCoach : 3] as number }, NOW);
  const week5Items = await equipGreedily(CURRENT_WEEK, NOW, 8, defaultConfig.lineupCap - 1);

  // The casual user plays a partial draft in the open week too.
  await saveLineup(sql, casual.id, SLUG, ref(CURRENT_WEEK), casualDraft, NOW);

  // --- Leagues ----------------------------------------------------------------------------------------------------
  const owned1 = await withRandomBytes(byteStream(77), () => createLeague(sql, { userId: main.id, competitionSlug: SLUG, name: 'Friday Draft Club', now: NOW }));
  if (!owned1.ok) throw new Error(`createLeague failed: ${owned1.reason}`);
  const owned2 = await withRandomBytes(byteStream(78), () => createLeague(sql, { userId: (others[4] as SeededUser).id, competitionSlug: SLUG, name: 'Nightshift Crew', now: NOW }));
  if (!owned2.ok) throw new Error(`createLeague failed: ${owned2.reason}`);
  for (const user of [others[0], others[1], others[5], others[8], others[11], casual]) {
    await joinLeagueByCode(sql, { userId: (user as SeededUser).id, code: owned1.league.inviteCode as string, now: NOW });
  }
  for (const user of [main, others[2], others[3], others[9], others[12], others[15], others[16]]) {
    await joinLeagueByCode(sql, { userId: (user as SeededUser).id, code: owned2.league.inviteCode as string, now: NOW });
  }

  // Materialize everything at NOW once more (carry-over of week 5, item settlement) so the pages only read.
  const ranking = await competitionRanking(sql, SLUG, SEASON, undefined, NOW);
  const inventory = await listInventory(sql, mainScope);
  const finalPacks = await listPacks(sql, mainScope);
  const finalTiers = [...(await mainTiers()).values()];
  const lineup5 = await getLineupForWeek(sql, main.id, SLUG, ref(CURRENT_WEEK), NOW);
  const casualPack = (await listPacks(sql, { userId: casual.id, competitionSlug: SLUG })).find((p) => p.source === 'welcome') as Pack;
  const unopened = finalPacks.filter((p) => p.openedAt === null);
  const world: World = {
    now: NOW,
    slug: SLUG,
    season: SEASON,
    main,
    casual,
    weeks,
    current: week(CURRENT_WEEK),
    players,
    teamIds,
    packs: {
      welcome: (unopened.find((p) => p.source === 'welcome') as Pack).id,
      weekly: unopened.filter((p) => p.source === 'weekly').map((p) => p.id),
      extra: unopened.filter((p) => p.source === 'extra').map((p) => p.id),
      opened: first.id,
      openedDiscard: second.id,
      casualWelcome: casualPack.id,
    },
    leagues: { owned: owned1.league.id, joined: owned2.league.id, ownedCode: owned1.league.inviteCode as string },
    tierUpPlayerId: tierUpPlayer.id,
    summary: {
      competition: SLUG,
      cast: esports.cast,
      now: NOW_ISO,
      teams: teamIds.length,
      players: players.length,
      users: 2 + others.length,
      rankingRows: ranking.length,
      mainRank: ranking.find((r) => r.userId === main.id)?.rank,
      collectionTiers: Object.fromEntries(TIERS.map((tier) => [tier, finalTiers.filter((t) => t === tier).length])),
      inventory: {
        owned: inventory.length,
        cap: 15,
        byTier: Object.fromEntries(ITEM_TIERS.map((tier) => [tier, inventory.filter((i) => i.definition.tier === tier).length])),
        equipped: inventory.filter((i) => i.status === 'equipped').length,
        week4Equips: week4Items,
        week5Equips: week5Items,
      },
      lineupWeek5: lineup5 ? { cost: lineup5.cost, cap: defaultConfig.lineupCap, tiers: lineup5.slotTiers } : null,
      packs: {
        unopenedBySource: Object.fromEntries(['welcome', 'daily', 'weekly', 'extra'].map((s) => [s, finalPacks.filter((p) => p.source === s && p.openedAt === null).length])),
        openedBySource: Object.fromEntries(['welcome', 'daily', 'weekly', 'extra'].map((s) => [s, finalPacks.filter((p) => p.source === s && p.openedAt !== null).length])),
        discardedByOverflowPack: openedOverflow.pack.contents.discarded.length,
      },
      leagues: { owned: owned1.league.name, joined: owned2.league.name },
    },
  };
  log(`seed done: ${JSON.stringify(world.summary)}`);
  return world;
}
