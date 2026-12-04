/** Shared setup for pack tests: an LEC season with rosters, weeks and an item catalog. */
import { findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { replaceItemCatalog } from "../../src/items/index.ts";
import type { Db } from "../../src/esports/repository.ts";
import { seedLec, type Seed } from "../lineups/seed.ts";

export const SECRET = "test-identity-secret-of-32-bytes!";

/** seedLec + one item definition per tier and role, LEC 2026 catalog. */
export async function seedPacks(db: Db): Promise<Seed> {
  const seed = await seedLec(db);
  await replaceItemCatalog(
    db,
    { competitionSlug: "lec", season: 2026 },
    (["green", "blue", "purple", "gold"] as const).flatMap((tier, t) => [
      { target: "player" as const, role: "Top" as const, stat: "kills" as const, op: ">=" as const, threshold: 2 + t, tier },
      { target: "player" as const, role: null, stat: "deaths" as const, op: "<=" as const, threshold: 4 - t, tier },
      { target: "coach" as const, role: null, stat: "dragons" as const, op: ">=" as const, threshold: 1 + t, tier },
    ]),
  );
  return seed;
}

let users = 0;

/** A new user (unique identity), member of the given competitions. */
export async function newMember(db: Db, competitions: readonly string[] = ["lec"]): Promise<{ id: number; subject: string }> {
  users += 1;
  const subject = `packs-${process.pid}-${users}-${Math.random().toString(36).slice(2)}`;
  const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject, displayName: `Opener ${users}`, avatarUrl: null });
  for (const slug of competitions) await joinCompetition(db, user.id, slug);
  return { id: user.id, subject };
}
