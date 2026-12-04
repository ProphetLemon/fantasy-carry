/** Shared setup for private league tests (odd/tasks/m4-public-beta.md S1). */
import assert from "node:assert/strict";
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import type { Db } from "../../src/esports/repository.ts";
import { createLeague, getLeague, type League } from "../../src/leagues/index.ts";

export const NOW = new Date("2027-01-10T12:00:00Z");

let users = 0;

/** A new user (unique identity) that is a member of the given competitions. */
export async function newUser(db: Db, name: string, competitions: readonly string[] = ["lec"]): Promise<number> {
  users += 1;
  const subject = `leagues-${process.pid}-${users}-${Math.random().toString(36).slice(2)}`;
  const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject, displayName: name, avatarUrl: null });
  for (const slug of competitions) await joinCompetition(db, user.id, slug);
  return user.id;
}

/** Creates a league that must succeed and returns it as its owner sees it. */
export async function newLeague(db: Db, ownerId: number, name = "Friends", competitionSlug = "lec", now = NOW): Promise<League> {
  const result = await createLeague(db, { userId: ownerId, competitionSlug, name, now });
  assert.equal(result.ok, true, `createLeague failed: ${JSON.stringify(result)}`);
  if (!result.ok) throw new Error("unreachable");
  return result.league;
}

/** The league as a member sees it; fails when the user cannot read it. */
export async function readAs(db: Db, userId: number, leagueId: number): Promise<League> {
  const result = await getLeague(db, { userId, leagueId });
  assert.equal(result.ok, true, `getLeague failed: ${JSON.stringify(result)}`);
  if (!result.ok) throw new Error("unreachable");
  return result.league;
}

/** Rows stored for a league, read directly (also when nobody can read it any more). */
export async function storedLeagueCount(db: Db, leagueId: number): Promise<{ leagues: number; members: number }> {
  const [row] = await db<{ leagues: number; members: number }[]>`
    select (select count(*)::int from leagues where id = ${leagueId}) as leagues,
           (select count(*)::int from league_members where league_id = ${leagueId}) as members`;
  return row;
}
