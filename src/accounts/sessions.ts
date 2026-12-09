/**
 * Server-side sessions and single-use OAuth sign-in attempts (NFR-SEC-2, migration 004).
 *
 * Session ids and OAuth `state` values are 32 random bytes handed to the browser; the database
 * keeps only their SHA-256 hash, so reading the tables never yields a usable cookie or state.
 * Every function takes `now` so callers (and tests) control the clock; validity is decided by
 * comparing with it, never with the database clock.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "../db/client.ts";
import type { Db } from "../esports/repository.ts";
import type { Provider, User } from "./types.ts";

/** SHA-256 of an opaque token, as stored in `sessions.id_hash` and `oauth_states.state_hash`. */
export function tokenHash(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

/** 32 random bytes, base64url (43 characters). */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface NewSession {
  /** The opaque id for the cookie. Never log or store it. */
  id: string;
  expiresAt: Date;
}

export interface ActiveSession {
  user: User;
  provider: Provider;
  expiresAt: Date;
}

/**
 * Starts a session for `userId` with a new random id. When `replaces` is given (the id from the
 * browser's previous session cookie), that session is revoked in the same transaction, so a sign-in
 * always rotates the id and the old cookie stops working.
 */
export async function createSession(
  db: Db,
  input: { userId: number; provider: Provider; now: Date; ttlMs: number; replaces?: string | null },
): Promise<NewSession> {
  const id = randomToken();
  const expiresAt = new Date(input.now.getTime() + input.ttlMs);
  await (db as Sql).begin(async (tx) => {
    if (input.replaces) {
      await tx`update sessions set revoked_at = ${input.now} where id_hash = ${tokenHash(input.replaces)} and revoked_at is null`;
    }
    await tx`
      insert into sessions (id_hash, user_id, provider, created_at, expires_at)
      values (${tokenHash(id)}, ${input.userId}, ${input.provider}, ${input.now}, ${expiresAt})`;
  });
  return { id, expiresAt };
}

/** The signed-in user of a session id, or null when it is unknown, revoked or expired. */
export async function findSession(db: Db, id: string, now: Date): Promise<ActiveSession | null> {
  const [row] = await db<(User & { provider: Provider; expiresAt: Date })[]>`
    select u.id, u.created_at as "createdAt", u.display_name as "displayName", u.avatar_url as "avatarUrl",
           s.provider, s.expires_at as "expiresAt"
    from sessions s join users u on u.id = s.user_id
    where s.id_hash = ${tokenHash(id)} and s.revoked_at is null and s.expires_at > ${now}`;
  if (!row) return null;
  const { provider, expiresAt, ...user } = row;
  return { user, provider, expiresAt };
}

/** Revokes one session (sign-out). Returns false when it was unknown or already revoked. */
export async function revokeSession(db: Db, id: string, now: Date): Promise<boolean> {
  const rows = await db`update sessions set revoked_at = ${now} where id_hash = ${tokenHash(id)} and revoked_at is null returning 1`;
  return rows.length > 0;
}

/** Signs a user out on every device. Returns the number of sessions revoked. */
export async function revokeAllSessions(db: Db, userId: number, now: Date = new Date()): Promise<number> {
  const rows = await db`update sessions set revoked_at = ${now} where user_id = ${userId} and revoked_at is null returning 1`;
  return rows.length;
}

/** Deletes expired and revoked sessions (called opportunistically, no scheduler). */
export async function deleteStaleSessions(db: Db, now: Date): Promise<number> {
  const rows = await db`delete from sessions where expires_at <= ${now} or revoked_at is not null returning 1`;
  return rows.length;
}

/**
 * Records a sign-in attempt; only the hash of `state` is stored. `invited` is whether the browser presented a valid
 * invite code (migration 005); the code itself is never stored. Default false. `linkUserId` makes it a link attempt
 * (migration 010): the account that started it, which the callback requires to still be signed in. Default null.
 */
export async function saveOAuthState(
  db: Db,
  input: { state: string; provider: Provider; codeVerifier: string; expiresAt: Date; invited?: boolean; linkUserId?: number | null },
): Promise<void> {
  await db`
    insert into oauth_states (state_hash, provider, code_verifier, expires_at, invited, link_user_id)
    values (${tokenHash(input.state)}, ${input.provider}, ${input.codeVerifier}, ${input.expiresAt}, ${input.invited ?? false},
            ${input.linkUserId ?? null})`;
}

/**
 * Consumes a sign-in attempt: the row is deleted whatever the outcome, so a state is accepted at
 * most once, across every app instance sharing the database. Returns null when the state is
 * unknown, already used or expired.
 */
export async function consumeOAuthState(
  db: Db,
  state: string,
  now: Date,
): Promise<{ provider: Provider; codeVerifier: string; invited: boolean; linkUserId: number | null } | null> {
  const [row] = await db<{ provider: Provider; codeVerifier: string; expiresAt: Date; invited: boolean; linkUserId: number | null }[]>`
    delete from oauth_states where state_hash = ${tokenHash(state)}
    returning provider, code_verifier as "codeVerifier", expires_at as "expiresAt", invited, link_user_id as "linkUserId"`;
  if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
  return { provider: row.provider, codeVerifier: row.codeVerifier, invited: row.invited, linkUserId: row.linkUserId };
}

/**
 * A pending confirmation to link an identity that belongs to another account (migration 010, spec S8). Confirming
 * deletes `otherUserId` and moves the identity to `userId`.
 */
export interface PendingLink {
  userId: number;
  otherUserId: number;
  provider: Provider;
  subject: string;
  expiresAt: Date;
}

/** Records a pending link confirmation; only the hash of `token` is stored. */
export async function savePendingLink(db: Db, input: PendingLink & { token: string }): Promise<void> {
  await db`
    insert into account_link_confirmations (token_hash, user_id, other_user_id, provider, subject, expires_at)
    values (${tokenHash(input.token)}, ${input.userId}, ${input.otherUserId}, ${input.provider}, ${input.subject}, ${input.expiresAt})`;
}

/** Reads (never consumes) the unexpired pending confirmation of `token` that belongs to `userId`, or null. */
export async function findPendingLink(db: Db, token: string, userId: number, now: Date): Promise<PendingLink | null> {
  const [row] = await db<PendingLink[]>`
    select user_id as "userId", other_user_id as "otherUserId", provider, subject, expires_at as "expiresAt" from account_link_confirmations
    where token_hash = ${tokenHash(token)} and user_id = ${userId} and expires_at > ${now}`;
  return row ?? null;
}

/**
 * Consumes the pending confirmation of `token` when it belongs to `userId` (another user's request leaves it in
 * place): the row is deleted whatever happens next, so it is accepted at most once. Null when it is unknown, someone
 * else's, already used or expired.
 */
export async function consumePendingLink(db: Db, token: string, userId: number, now: Date): Promise<PendingLink | null> {
  const [row] = await db<PendingLink[]>`
    delete from account_link_confirmations where token_hash = ${tokenHash(token)} and user_id = ${userId}
    returning user_id as "userId", other_user_id as "otherUserId", provider, subject, expires_at as "expiresAt"`;
  if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
  return row;
}

/** Deletes abandoned link confirmations (called opportunistically). */
export async function deleteExpiredPendingLinks(db: Db, now: Date): Promise<number> {
  const rows = await db`delete from account_link_confirmations where expires_at <= ${now} returning 1`;
  return rows.length;
}

/** Deletes abandoned sign-in attempts (called opportunistically). */
export async function deleteExpiredOAuthStates(db: Db, now: Date): Promise<number> {
  const rows = await db`delete from oauth_states where expires_at <= ${now} returning 1`;
  return rows.length;
}
