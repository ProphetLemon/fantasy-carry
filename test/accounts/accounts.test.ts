import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { deleteUser, findOrCreateUserByIdentity, getUser, isMember, joinCompetition } from "../../src/accounts/index.ts";
import { saveLineup } from "../../src/lineups/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { seedLec, WEEK1_LOCK, type Seed } from "../lineups/seed.ts";

let testDb: TestDb;
let seed: Seed;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
});

after(async () => {
  await testDb.cleanup();
});

test("findOrCreateUserByIdentity creates one account per identity and refreshes the profile on each login", async () => {
  const db = testDb.sql;
  const first = await findOrCreateUserByIdentity(db, {
    provider: "discord",
    subject: "1001",
    displayName: "Old name",
    avatarUrl: null,
  });
  assert.equal(first.displayName, "Old name");
  assert.equal(first.avatarUrl, null);

  const again = await findOrCreateUserByIdentity(db, {
    provider: "discord",
    subject: "1001",
    displayName: "New name",
    avatarUrl: "https://cdn.example/avatar.png",
  });
  assert.equal(again.id, first.id);
  assert.equal(again.displayName, "New name");
  assert.equal(again.avatarUrl, "https://cdn.example/avatar.png");
  assert.equal(again.createdAt.getTime(), first.createdAt.getTime());
  assert.deepEqual(await getUser(db, first.id), again);

  const [{ count }] = await db<{ count: number }[]>`
    select count(*)::int as count from user_identities where provider = 'discord' and subject = '1001'`;
  assert.equal(count, 1);
});

test("the same subject on another provider is another account", async () => {
  const db = testDb.sql;
  const discord = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "2002", displayName: "D", avatarUrl: null });
  const google = await findOrCreateUserByIdentity(db, { provider: "google", subject: "2002", displayName: "G", avatarUrl: null });
  assert.notEqual(discord.id, google.id);
});

test("concurrent first logins of one identity create a single account", async () => {
  const db = testDb.sql;
  const profile = { provider: "google", subject: "race-1", displayName: "Racer", avatarUrl: null } as const;
  const users = await Promise.all([1, 2, 3, 4].map(() => findOrCreateUserByIdentity(db, profile)));
  assert.equal(new Set(users.map((u) => u.id)).size, 1);
});

test("the database rejects a second account for an existing identity", async () => {
  const db = testDb.sql;
  const owner = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "3003", displayName: "Owner", avatarUrl: null });
  const other = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "3004", displayName: "Other", avatarUrl: null });
  await assert.rejects(
    db`insert into user_identities (provider, subject, user_id) values ('discord', '3003', ${other.id})`,
    { code: "23505" },
  );
  assert.equal((await getUser(db, owner.id))?.displayName, "Owner");
});

test("getUser returns null for an unknown id", async () => {
  assert.equal(await getUser(testDb.sql, 999_999), null);
});

test("joinCompetition is idempotent and isMember reflects it per competition", async () => {
  const db = testDb.sql;
  const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "4004", displayName: "Joiner", avatarUrl: null });
  assert.equal(await isMember(db, user.id, "lec"), false);

  const first = await joinCompetition(db, user.id, "lec");
  const second = await joinCompetition(db, user.id, "lec");
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.joinedAt.getTime(), first.joinedAt.getTime());

  const [{ count }] = await db<{ count: number }[]>`
    select count(*)::int as count from competition_members where user_id = ${user.id}`;
  assert.equal(count, 1);
  assert.equal(await isMember(db, user.id, "lec"), true);
  assert.equal(await isMember(db, user.id, "les"), false);
  assert.equal(await isMember(db, user.id, "nope"), false);
});

test("joinCompetition rejects an unknown competition", async () => {
  const db = testDb.sql;
  const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "5005", displayName: "X", avatarUrl: null });
  await assert.rejects(joinCompetition(db, user.id, "nope"), /Unknown competition "nope"/);
});

test("deleteUser removes the account, its identities, memberships and lineups (NFR-PRIV-3)", async () => {
  const db = testDb.sql;
  const user = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "6006", displayName: "Leaver", avatarUrl: null });
  const keeper = await findOrCreateUserByIdentity(db, { provider: "discord", subject: "6007", displayName: "Keeper", avatarUrl: null });
  for (const u of [user, keeper]) {
    await joinCompetition(db, u.id, "lec");
    const saved = await saveLineup(db, u.id, "lec", seed.week1, { slots: { Top: seed.player("Alpha", "Top") } }, new Date(WEEK1_LOCK.getTime() - 1));
    assert.equal(saved.ok, true);
  }

  assert.equal(await deleteUser(db, user.id), true);
  assert.equal(await getUser(db, user.id), null);

  // No row of any table with a user_id column references the deleted user.
  const tables = await db<{ table_name: string }[]>`
    select table_name from information_schema.columns
    where table_schema = current_schema() and column_name = 'user_id'`;
  assert.deepEqual(tables.map((t) => t.table_name).sort(), ["account_link_confirmations", "collection_cards", "competition_members", "inventory_items", "league_members", "lineups", "packs", "sessions", "user_identities"]);
  for (const { table_name } of tables) {
    const [{ count }] = await db<{ count: number }[]>`
      select count(*)::int as count from ${db(table_name)} where user_id = ${user.id}`;
    assert.equal(count, 0, `${table_name} still references the deleted user`);
  }

  // Other users are untouched; deleting again is a no-op.
  assert.equal(await isMember(db, keeper.id, "lec"), true);
  const [{ count }] = await db<{ count: number }[]>`select count(*)::int as count from lineups where user_id = ${keeper.id}`;
  assert.equal(count, 1);
  assert.equal(await deleteUser(db, user.id), false);
});
