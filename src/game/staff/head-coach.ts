/**
 * Head coach of a team at a date (coach card, S2). Pure: replays the team's join/leave events.
 */

export interface StaffEvent {
  playerId: number;
  direction: "join" | "leave";
  /** Calendar date "YYYY-MM-DD" (Leaguepedia `Date_Sort`). */
  date: string;
}

/**
 * Replays the events up to `at` (events dated on or before its UTC calendar day); on the same date every
 * Leave is applied before every Join. The head coach is the single player left; none or several → null.
 */
export function headCoachAt(events: readonly StaffEvent[], at: Date): number | null {
  const day = at.toISOString().slice(0, 10);
  const ordered = events
    .filter((event) => event.date <= day)
    .sort((a, b) => (a.date === b.date ? rank(a) - rank(b) : a.date < b.date ? -1 : 1));
  const holders = new Set<number>();
  for (const event of ordered) {
    if (event.direction === "join") holders.add(event.playerId);
    else holders.delete(event.playerId);
  }
  return holders.size === 1 ? [...holders][0] : null;
}

function rank(event: StaffEvent): number {
  return event.direction === "leave" ? 0 : 1;
}
