/**
 * The subtitle of the coach card (S3). Pure: the team name stays the card title; this decides what goes under it.
 */

export interface RosterCoach {
  playerId: number;
  name: string;
}

export type CoachSubtitle =
  | { kind: "head"; name: string; playerId: number }
  | { kind: "staff"; names: string[] }
  | { kind: "none" };

/**
 * The head coach is named only when the tournament roster also lists them as a coach; otherwise the roster's
 * coaches (in the given order); otherwise nothing.
 */
export function coachSubtitle(headCoachId: number | null, rosterCoaches: readonly RosterCoach[]): CoachSubtitle {
  const head = headCoachId === null ? undefined : rosterCoaches.find((coach) => coach.playerId === headCoachId);
  if (head) return { kind: "head", name: head.name, playerId: head.playerId };
  if (rosterCoaches.length > 0) return { kind: "staff", names: rosterCoaches.map((coach) => coach.name) };
  return { kind: "none" };
}
