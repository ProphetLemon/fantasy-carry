/** Staff seed on top of `seedLec`: roster coaches and head-coach events written through the esports repository. */
import { replaceStaffChanges, replaceTournamentRoster, upsertPlayers } from "../../../src/esports/repository.ts";
import type { Db } from "../../../src/esports/repository.ts";
import { HEAD_COACH_ROLE } from "../../../src/esports/types.ts";
import type { Seed, TeamName } from "../../lineups/seed.ts";

const HEAD_COACH = HEAD_COACH_ROLE;

/** Adds `names` as roster coaches of `team` (keeping the existing roster) and returns their player ids by name. */
export async function addRosterCoaches(db: Db, seed: Seed, team: TeamName, names: readonly string[]): Promise<Map<string, number>> {
  const ids = await upsertPlayers(
    db,
    names.map((name) => ({ leaguepediaPage: `Coach ${name}`, displayName: name, realName: null, country: null })),
  );
  const existing = await db<{ teamId: number; playerId: number; role: "Top" | "Jungle" | "Mid" | "Bot" | "Support" | "Coach" }[]>`
    select team_id as "teamId", player_id as "playerId", role from tournament_roster where tournament_id = ${seed.tournamentId}`;
  await replaceTournamentRoster(db, seed.tournamentId, [
    ...existing,
    ...names.map((name) => ({ teamId: seed.team[team], playerId: ids.get(`Coach ${name}`)!, role: "Coach" as const })),
  ]);
  return new Map(names.map((name) => [name, ids.get(`Coach ${name}`)!]));
}

/** Writes the head-coach events of `team`; people are created by display name if missing. */
export async function setHeadCoachEvents(
  db: Db,
  seed: Seed,
  team: TeamName,
  events: readonly { name: string; direction: "join" | "leave"; date: string }[],
): Promise<void> {
  const ids = await upsertPlayers(
    db,
    [...new Set(events.map((e) => e.name))].map((name) => ({ leaguepediaPage: `Coach ${name}`, displayName: name, realName: null, country: null })),
  );
  await replaceStaffChanges(
    db,
    [seed.team[team]],
    HEAD_COACH,
    events.map((e) => ({ teamId: seed.team[team], playerId: ids.get(`Coach ${e.name}`)!, role: HEAD_COACH, direction: e.direction, changeDate: e.date })),
  );
}
