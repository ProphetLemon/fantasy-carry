/**
 * Game accounts (ADR 0007) and competition membership (game design §2).
 * Stores only the provider subject id, display name and avatar URL (NFR-PRIV-1).
 */
import type { TransactionSql } from "postgres";
import type { Sql } from "../db/client.ts";
import { getCompetitionBySlug, type Db } from "../esports/repository.ts";
import type { IdentityProfile, Membership, Provider, User } from "./types.ts";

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

/** The providers of the account's identities, in (provider) order. */
export async function listLinkedProviders(db: Db, userId: number): Promise<Provider[]> {
  const rows = await db<{ provider: Provider }[]>`
    select distinct provider from user_identities where user_id = ${userId} order by provider`;
  return rows.map((row) => row.provider);
}

/** What happened when an identity was linked to an account (spec S5-S8). */
export type LinkResult =
  | { status: 'linked' }
  /** The identity is already on this account (S6). */
  | { status: 'already-linked' }
  /** The account already has another identity of this provider (S7). */
  | { status: 'provider-taken' }
  /** The identity belongs to another account; linking it needs a confirmation (S8). */
  | { status: 'other-account'; otherUserId: number };

/** Serializes every change to one identity's owner (the same lock as `findOrCreateUserByIdentity`). */
async function lockIdentity(tx: TransactionSql, provider: Provider, subject: string): Promise<number | null> {
  await tx`select pg_advisory_xact_lock(hashtextextended(${`user_identity:${provider}:${subject}`}, 0))`;
  const [row] = await tx<{ userId: number }[]>`
    select user_id as "userId" from user_identities where provider = ${provider} and subject = ${subject}`;
  return row?.userId ?? null;
}

async function hasProvider(tx: TransactionSql, userId: number, provider: Provider): Promise<boolean> {
  const [row] = await tx<{ found: boolean }[]>`
    select exists (select 1 from user_identities where user_id = ${userId} and provider = ${provider}) as found`;
  return row?.found === true;
}

/**
 * Links a provider identity to an existing account (ADR 0007 amendment). Never creates an account and never changes
 * the account's display name or avatar. An identity without an account is attached; any other case changes nothing
 * and is reported.
 */
export async function linkIdentity(db: Db, userId: number, identity: Pick<IdentityProfile, 'provider' | 'subject'>): Promise<LinkResult> {
  const { provider, subject } = identity;
  return (await (db as Sql).begin(async (tx) => {
    const owner = await lockIdentity(tx, provider, subject);
    if (owner === userId) return { status: 'already-linked' };
    if (owner !== null) return { status: 'other-account', otherUserId: owner };
    if (await hasProvider(tx, userId, provider)) return { status: 'provider-taken' };
    await tx`insert into user_identities (provider, subject, user_id) values (${provider}, ${subject}, ${userId})`;
    return { status: 'linked' };
  })) as LinkResult;
}

/**
 * Confirms a link to an identity of another account (spec S8): in one transaction, deletes `otherUserId` with
 * `deleteUser` (exactly as account deletion does) and attaches the identity to `userId`. Changes nothing and returns
 * false when the identity no longer belongs to `otherUserId` or `userId` now has another identity of the provider.
 */
export async function moveIdentityDeletingOwner(
  db: Db,
  input: { userId: number; otherUserId: number; provider: Provider; subject: string },
): Promise<boolean> {
  const { userId, otherUserId, provider, subject } = input;
  if (userId === otherUserId) return false;
  return (await (db as Sql).begin(async (tx) => {
    if ((await lockIdentity(tx, provider, subject)) !== otherUserId) return false;
    if (await hasProvider(tx, userId, provider)) return false;
    if (!(await deleteUser(tx, otherUserId))) return false;
    await tx`insert into user_identities (provider, subject, user_id) values (${provider}, ${subject}, ${userId})`;
    return true;
  })) as boolean;
}

/** What an account holds, shown before it is deleted by a link confirmation (spec S8). */
export interface AccountSummary {
  displayName: string;
  competitions: number;
  /** Card copies in the collection. */
  cards: number;
  leagues: number;
  lineups: number;
  unopenedPacks: number;
}

export async function getAccountSummary(db: Db, userId: number): Promise<AccountSummary | null> {
  const [row] = await db<AccountSummary[]>`
    select u.display_name as "displayName",
           (select count(*) from competition_members where user_id = u.id)::int as competitions,
           (select coalesce(sum(copies), 0) from collection_cards where user_id = u.id)::int as cards,
           (select count(*) from league_members where user_id = u.id)::int as leagues,
           (select count(*) from lineups where user_id = u.id)::int as lineups,
           (select count(*) from packs where user_id = u.id and opened_at is null)::int as "unopenedPacks"
    from users u where u.id = ${userId}`;
  return row ?? null;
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
