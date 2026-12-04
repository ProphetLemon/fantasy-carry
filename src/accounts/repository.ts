/**
 * Game accounts (ADR 0007) and competition membership (game design §2).
 * Stores only the provider subject id, display name and avatar URL (NFR-PRIV-1).
 */
import type { Sql } from "../db/client.ts";
import { getCompetitionBySlug, type Db } from "../esports/repository.ts";
import type { IdentityProfile, Membership, User } from "./types.ts";

/**
 * Returns the account of a provider identity, creating it on the first sign-in. The display name and avatar are
 * refreshed on every sign-in. One identity maps to exactly one account (NFR-FAIR-4); concurrent first sign-ins of
 * the same identity are serialized so they never create two accounts.
 *
 * With `{ allowCreate: false }` (invite-only alpha, no valid invite code) an unknown identity creates nothing and the
 * result is null; existing accounts are returned (and refreshed) as usual.
 */
export async function findOrCreateUserByIdentity(db: Db, profile: IdentityProfile): Promise<User>;
export async function findOrCreateUserByIdentity(
  db: Db,
  profile: IdentityProfile,
  options: { allowCreate: boolean },
): Promise<User | null>;
export async function findOrCreateUserByIdentity(
  db: Db,
  profile: IdentityProfile,
  options: { allowCreate: boolean } = { allowCreate: true },
): Promise<User | null> {
  const { provider, subject, displayName, avatarUrl } = profile;
  return (await (db as Sql).begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`user_identity:${provider}:${subject}`}, 0))`;
    const [existing] = await tx<{ userId: number }[]>`
      select user_id as "userId" from user_identities where provider = ${provider} and subject = ${subject}`;
    if (existing) {
      const [user] = await tx<User[]>`
        update users set display_name = ${displayName}, avatar_url = ${avatarUrl}
        where id = ${existing.userId}
        returning id, created_at as "createdAt", display_name as "displayName", avatar_url as "avatarUrl"`;
      return user;
    }
    if (!options.allowCreate) return null;
    const [user] = await tx<User[]>`
      insert into users (display_name, avatar_url) values (${displayName}, ${avatarUrl})
      returning id, created_at as "createdAt", display_name as "displayName", avatar_url as "avatarUrl"`;
    await tx`insert into user_identities (provider, subject, user_id) values (${provider}, ${subject}, ${user.id})`;
    return user;
  })) as User | null;
}

export async function getUser(db: Db, userId: number): Promise<User | null> {
  const [user] = await db<User[]>`select id, created_at as "createdAt", display_name as "displayName", avatar_url as "avatarUrl" from users where id = ${userId}`;
  return user ?? null;
}

/**
 * Deletes the account; its identities, memberships and lineups cascade (NFR-PRIV-3).
 * Returns false when the account did not exist.
 */
export async function deleteUser(db: Db, userId: number): Promise<boolean> {
  const deleted = await db`delete from users where id = ${userId} returning id`;
  return deleted.length > 0;
}

/** Joins a competition; joining again is a no-op that returns the original join time. */
export async function joinCompetition(db: Db, userId: number, competitionSlug: string): Promise<Membership> {
  const competition = await getCompetitionBySlug(db, competitionSlug);
  if (!competition) throw new Error(`Unknown competition "${competitionSlug}"`);
  const [inserted] = await db<{ joinedAt: Date }[]>`
    insert into competition_members (user_id, competition_id) values (${userId}, ${competition.id})
    on conflict (user_id, competition_id) do nothing
    returning joined_at as "joinedAt"`;
  if (inserted) return { created: true, joinedAt: inserted.joinedAt };
  const [existing] = await db<{ joinedAt: Date }[]>`
    select joined_at as "joinedAt" from competition_members
    where user_id = ${userId} and competition_id = ${competition.id}`;
  return { created: false, joinedAt: existing.joinedAt };
}

export async function isMember(db: Db, userId: number, competitionSlug: string): Promise<boolean> {
  const [row] = await db<{ member: boolean }[]>`
    select exists (
      select 1 from competition_members m
      join competitions c on c.id = m.competition_id
      where m.user_id = ${userId} and c.slug = ${competitionSlug}
    ) as member`;
  return row.member;
}
