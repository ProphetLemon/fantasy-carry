/**
 * Welcome pack identity hashes (U11, game design §10b): a provider identity gets one welcome pack per competition,
 * even after deleting its account. Only a keyed hash of the identity is stored (`welcome_pack_claims`), never the
 * provider subject, and the row is not tied to the account.
 */
import { createHmac } from "node:crypto";
import type { Provider } from "../accounts/types.ts";
import type { Db } from "../esports/repository.ts";
import { competitionIdOf } from "./repository.ts";

/**
 * HMAC-SHA-256 (hex) of the provider identity. `secret` must stay the same for the lifetime of the data: a new
 * secret makes every recorded identity look new again.
 */
export function hashProviderIdentity(provider: Provider, subject: string, secret: string): string {
  if (secret === "") throw new Error("The identity hash secret must not be empty");
  return createHmac("sha256", secret).update(`${provider}\u0000${subject}`).digest("hex");
}

/** True when the identity already received the competition's welcome pack. */
export async function hasWelcomeClaim(db: Db, identityHash: string, competitionSlug: string): Promise<boolean> {
  const competitionId = await competitionIdOf(db, competitionSlug);
  const rows = await db`
    select 1 from welcome_pack_claims where identity_hash = ${identityHash} and competition_id = ${competitionId}`;
  return rows.length > 0;
}

/**
 * Records the claim; returns true only for the call that recorded it (false when it already existed), so concurrent
 * attempts grant one welcome pack. Run it in the transaction that grants the pack.
 */
export async function recordWelcomeClaim(db: Db, identityHash: string, competitionSlug: string): Promise<boolean> {
  const competitionId = await competitionIdOf(db, competitionSlug);
  const rows = await db`
    insert into welcome_pack_claims (identity_hash, competition_id) values (${identityHash}, ${competitionId})
    on conflict do nothing
    returning 1`;
  return rows.length > 0;
}
