import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteUser, findOrCreateUserByIdentity } from "../../src/accounts/index.ts";
import { hasWelcomeClaim, hashProviderIdentity, recordWelcomeClaim } from "../../src/collection/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";

const SECRET = "test-secret";
let db: TestDb;

before(async () => {
  db = await createTestDb({ migrate: true });
});

after(async () => {
  await db?.cleanup();
});

describe("welcome pack identity hashes (U11)", () => {
  it("hashes an identity to 64 hex chars without the subject, stable per secret", () => {
    const hash = hashProviderIdentity("discord", "123456789", SECRET);
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.ok(!hash.includes("123456789"));
    assert.equal(hashProviderIdentity("discord", "123456789", SECRET), hash);
    assert.notEqual(hashProviderIdentity("google", "123456789", SECRET), hash);
    assert.notEqual(hashProviderIdentity("discord", "123456789", "other-secret"), hash);
  });

  it("records a claim once per competition and keeps it after the account is deleted", async () => {
    const user = await findOrCreateUserByIdentity(db.sql, {
      provider: "google",
      subject: "sub-1",
      displayName: "Welcome",
      avatarUrl: null,
    });
    const hash = hashProviderIdentity("google", "sub-1", SECRET);

    assert.equal(await hasWelcomeClaim(db.sql, hash, "lec"), false);
    assert.equal(await recordWelcomeClaim(db.sql, hash, "lec"), true);
    assert.equal(await recordWelcomeClaim(db.sql, hash, "lec"), false);
    assert.equal(await hasWelcomeClaim(db.sql, hash, "lec"), true);
    assert.equal(await hasWelcomeClaim(db.sql, hash, "les"), false);

    await deleteUser(db.sql, user.id);
    assert.equal(await hasWelcomeClaim(db.sql, hash, "lec"), true);

    // Only the hash is stored.
    const rows = await db.sql`select * from welcome_pack_claims`;
    assert.deepEqual(Object.keys(rows[0]).sort(), ["claimed_at", "competition_id", "identity_hash"]);
    assert.equal(rows[0].identity_hash, hash);
  });

  it("grants exactly one claim to concurrent attempts", async () => {
    const hash = hashProviderIdentity("discord", "race", SECRET);
    const results = await Promise.all(Array.from({ length: 5 }, () => recordWelcomeClaim(db.sql, hash, "les")));
    assert.equal(results.filter(Boolean).length, 1);
  });

  it("rejects an unknown competition", async () => {
    await assert.rejects(recordWelcomeClaim(db.sql, hashProviderIdentity("discord", "x", SECRET), "nope"), /Unknown competition "nope"/);
  });
});
