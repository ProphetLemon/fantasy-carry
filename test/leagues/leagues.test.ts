/** Private leagues, rules L1–L8 (odd/tasks/m4-public-beta.md S1). */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteUser, isMember } from "../../src/accounts/index.ts";
import {
  createLeague,
  getLeague,
  joinLeagueByCode,
  leagueRanking,
  leaveLeague,
  listMyLeagues,
  regenerateInviteCode,
  removeMember,
  renameLeague,
} from "../../src/leagues/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { newLeague, newUser, NOW, readAs, storedLeagueCount } from "./helpers.ts";

let testDb: TestDb;

before(async () => {
  testDb = await createTestDb({ migrate: true });
});

after(async () => {
  await testDb?.cleanup();
});

const later = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);

/** Joins with the owner's current code; must succeed. */
async function join(userId: number, code: string, now = NOW): Promise<void> {
  const result = await joinLeagueByCode(testDb.sql, { userId, code, now });
  assert.equal(result.ok, true, `join failed: ${JSON.stringify(result)}`);
}

describe("L1: a league belongs to one competition; any member of it can create one and owns it", () => {
  it("a competition member creates a league and is its owner and only member", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const league = await newLeague(db, owner, "Friends");
    assert.equal(league.competitionSlug, "lec");
    assert.equal(league.name, "Friends");
    assert.equal(league.ownerId, owner);
    assert.equal(league.isOwner, true);
    assert.deepEqual(league.members.map((m) => [m.userId, m.displayName, m.isOwner]), [[owner, "Owner", true]]);
    assert.deepEqual(league.members[0].joinedAt, NOW);
  });

  it("a user who is not a member of the competition cannot create one there; nothing is stored", async () => {
    const db = testDb.sql;
    const lesOnly = await newUser(db, "LES only", ["les"]);
    const none = await newUser(db, "Nobody", []);
    for (const userId of [lesOnly, none]) {
      assert.deepEqual(await createLeague(db, { userId, competitionSlug: "lec", name: "Friends", now: NOW }), { ok: false, reason: "NOT_MEMBER" });
      assert.deepEqual(await listMyLeagues(db, { userId }), []);
      assert.equal(await isMember(db, userId, "lec"), false, "creating never joins the competition");
    }
    assert.deepEqual(await createLeague(db, { userId: lesOnly, competitionSlug: "nope", name: "Friends", now: NOW }), { ok: false, reason: "NOT_MEMBER" });
    const les = await newLeague(db, lesOnly, "Amigos", "les");
    assert.equal(les.competitionSlug, "les");
  });
});

describe("L2: join with an invite link carrying a random code; the owner can regenerate it", () => {
  it("joining by code adds the user; a user outside the competition joins it too", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const inLec = await newUser(db, "In LEC");
    const outside = await newUser(db, "Outside", ["les"]);
    const league = await newLeague(db, owner);
    assert.ok(league.inviteCode);

    const first = await joinLeagueByCode(db, { userId: inLec, code: league.inviteCode!, now: later(1) });
    assert.deepEqual(first, { ok: true, leagueId: league.id, competitionSlug: "lec", alreadyMember: false, joinedCompetition: false });
    assert.equal(await isMember(db, outside, "lec"), false);
    const second = await joinLeagueByCode(db, { userId: outside, code: league.inviteCode!, now: later(2) });
    assert.deepEqual(second, { ok: true, leagueId: league.id, competitionSlug: "lec", alreadyMember: false, joinedCompetition: true });
    assert.equal(await isMember(db, outside, "lec"), true);

    const seen = await readAs(db, owner, league.id);
    assert.deepEqual(seen.members.map((m) => [m.userId, m.isOwner]), [[owner, true], [inLec, false], [outside, false]]);
    assert.deepEqual(seen.members[2].joinedAt, later(2));
  });

  it("joining again is idempotent", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const member = await newUser(db, "Member");
    const league = await newLeague(db, owner);
    await join(member, league.inviteCode!);
    const again = await joinLeagueByCode(db, { userId: member, code: league.inviteCode!, now: later(5) });
    assert.deepEqual(again, { ok: true, leagueId: league.id, competitionSlug: "lec", alreadyMember: true, joinedCompetition: false });
    const ownerAgain = await joinLeagueByCode(db, { userId: owner, code: league.inviteCode!, now: later(5) });
    assert.equal(ownerAgain.ok && ownerAgain.alreadyMember, true);
    const seen = await readAs(db, owner, league.id);
    assert.equal(seen.members.length, 2);
    assert.deepEqual(seen.members[1].joinedAt, NOW, "the original join time is kept");
  });

  it("a malformed or unknown code is INVALID_CODE and joins nothing, not even the competition", async () => {
    const db = testDb.sql;
    const outside = await newUser(db, "Outside", []);
    for (const code of ["", "short", "AAAAAAAAAAAAAAAA", "has space in it!", "x".repeat(200), "' or 1=1 --xxxxx"]) {
      assert.deepEqual(await joinLeagueByCode(db, { userId: outside, code, now: NOW }), { ok: false, reason: "INVALID_CODE" });
    }
    assert.equal(await isMember(db, outside, "lec"), false);
    assert.deepEqual(await listMyLeagues(db, { userId: outside }), []);
  });

  it("codes are random, URL-safe and at least 60 bits", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const a = await newLeague(db, owner, "League A");
    const b = await newLeague(db, owner, "League B");
    for (const code of [a.inviteCode!, b.inviteCode!]) {
      assert.match(code, /^[A-Za-z0-9_-]{16}$/, "16 base64url characters = 96 bits");
      assert.equal(code.includes(String(a.id)) && code.length < 16, false);
    }
    assert.notEqual(a.inviteCode, b.inviteCode);
  });

  it("regenerating the code makes the old link stop working; only the owner can do it", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const member = await newUser(db, "Member");
    const stranger = await newUser(db, "Stranger");
    const league = await newLeague(db, owner);
    const oldCode = league.inviteCode!;
    await join(member, oldCode);

    assert.deepEqual(await regenerateInviteCode(db, { userId: member, leagueId: league.id }), { ok: false, reason: "NOT_OWNER" });
    assert.deepEqual(await regenerateInviteCode(db, { userId: stranger, leagueId: league.id }), { ok: false, reason: "NOT_FOUND" });
    assert.equal((await readAs(db, owner, league.id)).inviteCode, oldCode, "failed attempts change nothing");

    const regenerated = await regenerateInviteCode(db, { userId: owner, leagueId: league.id });
    assert.equal(regenerated.ok, true);
    if (!regenerated.ok) return;
    assert.match(regenerated.inviteCode, /^[A-Za-z0-9_-]{16}$/);
    assert.notEqual(regenerated.inviteCode, oldCode);
    assert.equal((await readAs(db, owner, league.id)).inviteCode, regenerated.inviteCode);

    assert.deepEqual(await joinLeagueByCode(db, { userId: stranger, code: oldCode, now: NOW }), { ok: false, reason: "INVALID_CODE" });
    assert.deepEqual((await readAs(db, owner, league.id)).members.map((m) => m.userId), [owner, member]);
    await join(stranger, regenerated.inviteCode);
    assert.deepEqual((await readAs(db, owner, league.id)).members.map((m) => m.userId), [owner, member, stranger]);
  });
});

describe("L3: up to 20 members per league and 5 leagues per person per competition", () => {
  it("the 21st member is rejected with FULL and does not join the competition either", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const league = await newLeague(db, owner);
    for (let i = 1; i < 20; i += 1) await join(await newUser(db, `M${i}`), league.inviteCode!);
    assert.equal((await readAs(db, owner, league.id)).members.length, 20);

    const late = await newUser(db, "Late", []);
    assert.deepEqual(await joinLeagueByCode(db, { userId: late, code: league.inviteCode!, now: NOW }), { ok: false, reason: "FULL" });
    assert.equal(await isMember(db, late, "lec"), false);
    assert.deepEqual(await storedLeagueCount(db, league.id), { leagues: 1, members: 20 });
  });

  it("a sixth league in the same competition is rejected for create and join; other competitions are separate", async () => {
    const db = testDb.sql;
    const user = await newUser(db, "Busy", ["lec", "les"]);
    const other = await newUser(db, "Other");
    for (let i = 1; i <= 4; i += 1) await newLeague(db, user, `Mine ${i}`);
    const joined = await newLeague(db, other, "Theirs");
    await join(user, joined.inviteCode!);

    assert.deepEqual(await createLeague(db, { userId: user, competitionSlug: "lec", name: "Sixth", now: NOW }), { ok: false, reason: "TOO_MANY_LEAGUES" });
    const sixth = await newLeague(db, other, "Another");
    assert.deepEqual(await joinLeagueByCode(db, { userId: user, code: sixth.inviteCode!, now: NOW }), { ok: false, reason: "TOO_MANY_LEAGUES" });
    assert.equal((await listMyLeagues(db, { userId: user, competitionSlug: "lec" })).length, 5);
    assert.equal((await readAs(db, other, sixth.id)).members.length, 1);

    // Already a member of five: joining one of them again is still fine.
    const again = await joinLeagueByCode(db, { userId: user, code: joined.inviteCode!, now: NOW });
    assert.equal(again.ok && again.alreadyMember, true);
    // The cap is per competition.
    await newLeague(db, user, "LES league", "les");
    assert.equal((await listMyLeagues(db, { userId: user, competitionSlug: "les" })).length, 1);
  });
});

describe("L4: leagues grant no rewards", () => {
  it("creating, joining and leaving leagues creates no packs, cards or items", async () => {
    const db = testDb.sql;
    const counts = async () => {
      const [row] = await db<{ packs: number; cards: number; items: number }[]>`
        select (select count(*)::int from packs) as packs,
               (select count(*)::int from collection_cards) as cards,
               (select count(*)::int from inventory_items) as items`;
      return row;
    };
    const before = await counts();
    const owner = await newUser(db, "Owner");
    const member = await newUser(db, "Member", []);
    const league = await newLeague(db, owner);
    await join(member, league.inviteCode!);
    await renameLeague(db, { userId: owner, leagueId: league.id, name: "Renamed" });
    await leaveLeague(db, { userId: member, leagueId: league.id });
    assert.deepEqual(await counts(), before);
  });
});

describe("L5: a plain-text name of 3 to 40 characters that the owner can change", () => {
  it("the name is trimmed, counted in characters and stored as given otherwise", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner", ["lec", "les"]);
    assert.equal((await newLeague(db, owner, "  Friends  ")).name, "Friends");
    assert.equal((await newLeague(db, owner, "<b>Tom & Jerry</b>")).name, "<b>Tom & Jerry</b>");
    assert.equal((await newLeague(db, owner, "abc")).name, "abc");
    assert.equal((await newLeague(db, owner, "é".repeat(40))).name, "é".repeat(40));
    assert.equal((await newLeague(db, owner, "🔥🔥🔥")).name, "🔥🔥🔥");
    for (const name of ["", "ab", "   ab   ", "x".repeat(41), "bad\u0007name", "two\nlines", "tab\there", "rtl‮evil", "nul\u0000byte", "line sep"]) {
      assert.deepEqual(await createLeague(db, { userId: owner, competitionSlug: "les", name, now: NOW }), { ok: false, reason: "INVALID_NAME" }, JSON.stringify(name));
    }
    assert.deepEqual(await listMyLeagues(db, { userId: owner, competitionSlug: "les" }), []);
  });

  it("only the owner renames, with the same name rules", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const member = await newUser(db, "Member");
    const stranger = await newUser(db, "Stranger");
    const league = await newLeague(db, owner, "Old name");
    await join(member, league.inviteCode!);

    assert.deepEqual(await renameLeague(db, { userId: member, leagueId: league.id, name: "Hijack" }), { ok: false, reason: "NOT_OWNER" });
    assert.deepEqual(await renameLeague(db, { userId: stranger, leagueId: league.id, name: "Hijack" }), { ok: false, reason: "NOT_FOUND" });
    assert.deepEqual(await renameLeague(db, { userId: owner, leagueId: league.id, name: "no" }), { ok: false, reason: "INVALID_NAME" });
    assert.equal((await readAs(db, member, league.id)).name, "Old name");

    assert.deepEqual(await renameLeague(db, { userId: owner, leagueId: league.id, name: " New name " }), { ok: true, name: "New name" });
    assert.equal((await readAs(db, member, league.id)).name, "New name");
  });
});

describe("L6: members leave, the owner removes; ownership passes to the oldest member; the last one deletes it", () => {
  it("a member leaves; the league stays", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const member = await newUser(db, "Member");
    const league = await newLeague(db, owner);
    await join(member, league.inviteCode!);
    assert.deepEqual(await leaveLeague(db, { userId: member, leagueId: league.id }), { ok: true, leagueDeleted: false });
    assert.deepEqual(await getLeague(db, { userId: member, leagueId: league.id }), { ok: false, reason: "NOT_FOUND" });
    assert.deepEqual((await readAs(db, owner, league.id)).members.map((m) => m.userId), [owner]);
    assert.deepEqual(await leaveLeague(db, { userId: member, leagueId: league.id }), { ok: false, reason: "NOT_FOUND" });
    assert.equal(await isMember(db, member, "lec"), true, "leaving a league keeps the competition");
  });

  it("the owner removes a member; nobody else can, and the owner cannot remove themself", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const a = await newUser(db, "A");
    const b = await newUser(db, "B");
    const stranger = await newUser(db, "Stranger");
    const league = await newLeague(db, owner);
    await join(a, league.inviteCode!);
    await join(b, league.inviteCode!);

    assert.deepEqual(await removeMember(db, { userId: a, leagueId: league.id, memberId: b }), { ok: false, reason: "NOT_OWNER" });
    assert.deepEqual(await removeMember(db, { userId: stranger, leagueId: league.id, memberId: b }), { ok: false, reason: "NOT_FOUND" });
    assert.deepEqual(await removeMember(db, { userId: owner, leagueId: league.id, memberId: owner }), { ok: false, reason: "CANNOT_REMOVE_SELF" });
    assert.deepEqual(await removeMember(db, { userId: owner, leagueId: league.id, memberId: stranger }), { ok: false, reason: "NOT_MEMBER" });
    assert.deepEqual((await readAs(db, owner, league.id)).members.map((m) => m.userId), [owner, a, b]);

    assert.deepEqual(await removeMember(db, { userId: owner, leagueId: league.id, memberId: b }), { ok: true });
    assert.deepEqual((await readAs(db, owner, league.id)).members.map((m) => m.userId), [owner, a]);
    assert.deepEqual(await getLeague(db, { userId: b, leagueId: league.id }), { ok: false, reason: "NOT_FOUND" });
  });

  it("when the owner leaves, the oldest member (join order, not user id) becomes the owner", async () => {
    const db = testDb.sql;
    const older = await newUser(db, "Lower id, joins second");
    const oldest = await newUser(db, "Joins first");
    const owner = await newUser(db, "Owner");
    const league = await newLeague(db, owner);
    // Same timestamp for every join: the join order still decides.
    await join(oldest, league.inviteCode!, NOW);
    await join(older, league.inviteCode!, NOW);

    assert.deepEqual(await leaveLeague(db, { userId: owner, leagueId: league.id }), { ok: true, leagueDeleted: false });
    const seen = await readAs(db, oldest, league.id);
    assert.equal(seen.ownerId, oldest);
    assert.equal(seen.isOwner, true);
    assert.ok(seen.inviteCode, "the new owner gets the invite code");
    assert.equal((await readAs(db, older, league.id)).isOwner, false);
    assert.deepEqual(await renameLeague(db, { userId: oldest, leagueId: league.id, name: "Mine now" }), { ok: true, name: "Mine now" });
    assert.deepEqual(await renameLeague(db, { userId: owner, leagueId: league.id, name: "Mine again" }), { ok: false, reason: "NOT_FOUND" });
  });

  it("when the last member leaves, the league is deleted and its code stops working", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const member = await newUser(db, "Member");
    const league = await newLeague(db, owner);
    await join(member, league.inviteCode!);
    assert.deepEqual(await leaveLeague(db, { userId: owner, leagueId: league.id }), { ok: true, leagueDeleted: false });
    assert.deepEqual(await leaveLeague(db, { userId: member, leagueId: league.id }), { ok: true, leagueDeleted: true });
    assert.deepEqual(await storedLeagueCount(db, league.id), { leagues: 0, members: 0 });
    assert.deepEqual(await joinLeagueByCode(db, { userId: member, code: league.inviteCode!, now: NOW }), { ok: false, reason: "INVALID_CODE" });
  });
});

describe("L7: deleting the account leaves every league; owned leagues pass on (L6); empty ones are deleted", () => {
  it("memberships go, ownership passes to the oldest member, leagues left empty disappear", async () => {
    const db = testDb.sql;
    const leaver = await newUser(db, "Leaver", ["lec", "les"]);
    const first = await newUser(db, "First", ["lec", "les"]);
    const second = await newUser(db, "Second");
    const host = await newUser(db, "Host");

    const owned = await newLeague(db, leaver, "Owned");
    await join(first, owned.inviteCode!, later(1));
    await join(second, owned.inviteCode!, later(2));
    const alone = await newLeague(db, leaver, "Alone");
    const ownedLes = await newLeague(db, leaver, "Owned LES", "les");
    await join(first, ownedLes.inviteCode!, later(1));
    const guest = await newLeague(db, host, "Guest");
    await join(leaver, guest.inviteCode!, later(1));
    await join(second, guest.inviteCode!, later(2));

    assert.equal(await deleteUser(db, leaver), true);

    const [{ count }] = await db<{ count: number }[]>`select count(*)::int as count from league_members where user_id = ${leaver}`;
    assert.equal(count, 0);
    const ownedNow = await readAs(db, first, owned.id);
    assert.equal(ownedNow.ownerId, first);
    assert.deepEqual(ownedNow.members.map((m) => m.userId), [first, second]);
    assert.equal((await readAs(db, first, ownedLes.id)).ownerId, first);
    assert.deepEqual(await storedLeagueCount(db, alone.id), { leagues: 0, members: 0 });
    const guestNow = await readAs(db, host, guest.id);
    assert.equal(guestNow.ownerId, host);
    assert.deepEqual(guestNow.members.map((m) => m.userId), [host, second]);
  });
});

describe("L8: only members can see a league", () => {
  it("a non-member gets exactly the same answer as for a league that does not exist", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner");
    const stranger = await newUser(db, "Stranger");
    const league = await newLeague(db, owner, "Secret");
    const missing = league.id + 100_000;
    const scope = { kind: "season", season: 2027 } as const;

    for (const leagueId of [league.id, missing, 0, -1, 2 ** 40, Number.NaN]) {
      const notFound = { ok: false, reason: "NOT_FOUND" };
      assert.deepEqual(await getLeague(db, { userId: stranger, leagueId }), notFound);
      assert.deepEqual(await leagueRanking(db, { userId: stranger, leagueId, scope, now: NOW }), notFound);
      assert.deepEqual(await renameLeague(db, { userId: stranger, leagueId, name: "Mine" }), notFound);
      assert.deepEqual(await regenerateInviteCode(db, { userId: stranger, leagueId }), notFound);
      assert.deepEqual(await removeMember(db, { userId: stranger, leagueId, memberId: owner }), notFound);
      assert.deepEqual(await leaveLeague(db, { userId: stranger, leagueId }), notFound);
    }
    assert.equal((await readAs(db, owner, league.id)).name, "Secret");
  });

  it("members see the league and its members; only the owner sees the invite code; lists show only one's own leagues", async () => {
    const db = testDb.sql;
    const owner = await newUser(db, "Owner", ["lec", "les"]);
    const member = await newUser(db, "Member");
    const stranger = await newUser(db, "Stranger");
    const lec = await newLeague(db, owner, "LEC friends");
    const les = await newLeague(db, owner, "LES friends", "les");
    await join(member, lec.inviteCode!);
    await newLeague(db, stranger, "Stranger league");

    const seen = await readAs(db, member, lec.id);
    assert.equal(seen.inviteCode, null);
    assert.equal(seen.isOwner, false);
    assert.equal(seen.ownerId, owner);
    assert.deepEqual(Object.keys(seen.members[0]).sort(), ["avatarUrl", "displayName", "isOwner", "joinedAt", "userId"]);

    assert.deepEqual(await listMyLeagues(db, { userId: owner }), [
      { id: lec.id, competitionSlug: "lec", name: "LEC friends", memberCount: 2, isOwner: true },
      { id: les.id, competitionSlug: "les", name: "LES friends", memberCount: 1, isOwner: true },
    ]);
    assert.deepEqual(await listMyLeagues(db, { userId: owner, competitionSlug: "les" }), [
      { id: les.id, competitionSlug: "les", name: "LES friends", memberCount: 1, isOwner: true },
    ]);
    assert.deepEqual(await listMyLeagues(db, { userId: member }), [
      { id: lec.id, competitionSlug: "lec", name: "LEC friends", memberCount: 2, isOwner: false },
    ]);
  });
});
