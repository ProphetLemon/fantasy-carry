/**
 * Coach card subtitles (S3): head-coach events plus the tournament roster's coaches. Read-only.
 */
import type { Db } from "../../esports/repository.ts";
import { HEAD_COACH_ROLE } from "../../esports/types.ts";
import { headCoachAt, type StaffEvent } from "./head-coach.ts";
import { coachSubtitle, type CoachSubtitle, type RosterCoach } from "./subtitle.ts";

export interface CoachSubtitlesInput {
  tournamentId: number;
  teamIds: readonly number[];
  /** The week's lock time, or the current time when the week has no lock. */
  at: Date;
}

/** The subtitle of each requested team's coach card at `at`. */
export async function loadCoachSubtitles(db: Db, input: CoachSubtitlesInput): Promise<Map<number, CoachSubtitle>> {
  const teamIds = [...new Set(input.teamIds)];
  const result = new Map<number, CoachSubtitle>();
  if (teamIds.length === 0) return result;

  const events = await db<{ teamId: number; playerId: number; direction: "join" | "leave"; date: string }[]>`
    select team_id as "teamId", player_id as "playerId", direction, change_date::text as date
    from staff_changes
    where role = ${HEAD_COACH_ROLE} and team_id in ${db(teamIds)}`;
  const coaches = await db<{ teamId: number; playerId: number; name: string }[]>`
    select r.team_id as "teamId", r.player_id as "playerId", p.display_name as name
    from tournament_roster r join players p on p.id = r.player_id
    where r.tournament_id = ${input.tournamentId} and r.role = 'Coach' and r.team_id in ${db(teamIds)}
    order by p.display_name, r.player_id`;

  const eventsByTeam = Map.groupBy(events, (e): number => e.teamId);
  const coachesByTeam = Map.groupBy(coaches, (c): number => c.teamId);
  for (const teamId of teamIds) {
    const teamEvents: StaffEvent[] = eventsByTeam.get(teamId) ?? [];
    const rosterCoaches: RosterCoach[] = coachesByTeam.get(teamId) ?? [];
    result.set(teamId, coachSubtitle(headCoachAt(teamEvents, input.at), rosterCoaches));
  }
  return result;
}
