/** Recheck probes for B1, B2, A3 and split expiry (7e4b92a, 6841daf). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCardCopies } from "../../src/collection/index.ts";
import { createSql, type Sql } from "../../src/db/client.ts";
import { replaceGamePlayerStats, replaceTournamentRoster, upsertGame, upsertTournament } from "../../src/esports/repository.ts";
import { addInventoryItems, listItemDefinitions, replaceItemCatalog } from "../../src/items/index.ts";
import { equipItem, getLineupForWeek, materializeItemSettlement, saveLineup } from "../../src/lineups/index.ts";
import { grantWeeklyPacks, grantWelcomePack, listPacks, openPack } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { newMember, seedPacks } from "../packs/helpers.ts";
import { ROLES, WEEK1_LOCK, WEEK2_LOCK, type Seed } from "../lineups/seed.ts";

const LEC = "lec";
const FAR = new Date("2027-12-31T00:00:00Z");
const BEFORE_W1 = new Date(WEEK1_LOCK.getTime() - 86_400_000);
const final = (lock: Date) => new Date(lock.getTime() + 2 * 3_600_000 + 48 * 3_600_000 + 60_000);

async function withDb(fn: (t: TestDb, seed: Seed) => Promise<void>): Promise<void> {
  const t = await createTestDb({ migrate: true });
  try { await fn(t, await seedPacks(t.sql)); } finally { await t.cleanup(); }
}
const defOf = async (db: Sql, p: Record<string, unknown>) => {
  const d = (await listItemDefinitions(db, { competitionSlug: LEC })).find((x) => Object.entries(p).every(([k, v]) => (x as unknown as Record<string, unknown>)[k] === v));
  assert.ok(d); return d!.id;
};
const give = async (db: Sql, userId: number, definitionId: number, now: Date) =>
  (await addInventoryItems(db, { userId, competitionSlug: LEC, now }, [{ definitionId, source: "weekly", expiresAt: FAR }])).added[0]!.id;

test("B1 regression: race needing 2 victims re-selects another; equipped kept; cap 15; reported discards are exactly the discarded rows", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const top = seed.player("Alpha", "Top");
    await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card: { kind: "player", playerId: top }, tier: "green" }]);
    const saved = await saveLineup(t.sql, user.id, LEC, seed.week1, { slots: { Top: top } }, BEFORE_W1);
    assert.ok(saved.ok);
    const target = await give(t.sql, user.id, await defOf(t.sql, { role: "Top", stat: "kills", tier: "green" }), new Date("2027-01-01T00:00:00Z"));
    const second = await give(t.sql, user.id, await defOf(t.sql, { role: null, target: "player", tier: "green" }), new Date("2027-01-01T01:00:00Z"));
    const gold = await defOf(t.sql, { role: null, target: "player", tier: "gold" });
    await addInventoryItems(t.sql, { userId: user.id, competitionSlug: LEC, now: new Date("2027-01-02T00:00:00Z") },
      Array.from({ length: 13 }, () => ({ definitionId: gold, source: "weekly" as const, expiresAt: FAR })));
    const clients = Array.from({ length: 3 }, () => createSql({ url: process.env.DATABASE_URL, schema: t.schema }));
    try {
      const [holder, c1, c2] = clients;
      let release!: () => void; const gate = new Promise<void>((r) => (release = r));
      let held!: (pid: number) => void; const isHeld = new Promise<number>((r) => (held = r));
      const hold = holder!.begin(async (tx) => {
        await tx`select 1 from lineup_slots where lineup_id = ${saved.lineup.id} for update`;
        const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`; held(pid); await gate;
      });
      const holderPid = await isHeld;
      const blockedBy = async (pid: number) => { for (;;) { const [r] = await t.sql<{ pid: number }[]>`select pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid)) limit 1`; if (r) return r.pid; } };
      const equip = equipItem(c1!, user.id, LEC, seed.week1, "Top", target, BEFORE_W1);
      const equipPid = await blockedBy(holderPid);
      const grant = addInventoryItems(c2!, { userId: user.id, competitionSlug: LEC, now: BEFORE_W1 },
        [{ definitionId: gold, source: "daily", expiresAt: FAR }, { definitionId: gold, source: "daily", expiresAt: FAR }]);
      await blockedBy(equipPid);
      release(); await hold;
      const [e, g] = await Promise.all([equip, grant]);
      assert.ok(e.ok);
      const rows = await t.sql<{ id: number; status: string }[]>`select id, status from inventory_items where user_id = ${user.id} order by id`;
      const st = new Map(rows.map((r) => [r.id, r.status]));
      assert.equal(st.get(target), "equipped");
      assert.equal(st.get(second), "discarded");
      assert.equal(rows.filter((r) => r.status === "available" || r.status === "equipped").length, 15);
      assert.deepEqual(g.discarded.map((x) => x.id).sort((a, b) => a - b), rows.filter((r) => r.status === "discarded").map((r) => r.id));
      assert.equal(g.discarded.length, 2);
      const lineup = await getLineupForWeek(t.sql, user.id, LEC, seed.week1, BEFORE_W1);
      assert.deepEqual(lineup!.items.Top.map((i) => i.inventoryItemId), [target]);
    } finally { await Promise.all(clients.map((c) => c.end({ timeout: 1 }))); }
  }));

test("B2 regression: a < c < b with c exactly the average: only b gets the extra pack", () =>
  withDb(async (t, seed) => {
    const p = seed.player;
    const lineups = [
      { Top: p("Alpha", "Top"), Jungle: p("Alpha", "Jungle"), Mid: p("Bravo", "Mid"), Bot: p("Bravo", "Bot"), Support: p("Charlie", "Support") }, // 103.6
      { Top: p("Alpha", "Top"), Jungle: p("Charlie", "Jungle"), Mid: p("Alpha", "Mid"), Bot: p("Bravo", "Bot"), Support: p("Bravo", "Support") }, // 105.1
      { Top: p("Alpha", "Top"), Jungle: p("Alpha", "Jungle"), Mid: p("Bravo", "Mid"), Bot: p("Charlie", "Bot"), Support: p("Bravo", "Support") }, // 106.6
    ];
    const members = [];
    for (const slots of lineups) {
      const m = await newMember(t.sql); members.push(m);
      assert.ok((await saveLineup(t.sql, m.id, LEC, seed.week1, { slots, coachTeamId: seed.team.Alpha }, BEFORE_W1)).ok);
    }
    const r = await grantWeeklyPacks(t.sql, { competitionSlug: LEC, week: seed.week1, now: final(WEEK1_LOCK) });
    assert.ok(r.status === "GRANTED" && r.extra === 1 && r.weekly === 3, JSON.stringify(r));
    const extras = [];
    for (const m of members) extras.push((await listPacks(t.sql, { userId: m.id, competitionSlug: LEC })).filter((x) => x.source === "extra").length);
    assert.deepEqual(extras, [0, 0, 1]);
  }));

test("A3: late ingestion delays the refund (player and coach); a bye week still refunds", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const scope = { userId: user.id, competitionSlug: LEC };
    const charlieTop = seed.player("Charlie", "Top");
    const deltaTop = seed.player("Delta", "Top");
    await addCardCopies(t.sql, scope, [
      { card: { kind: "player", playerId: charlieTop }, tier: "green" },
      { card: { kind: "player", playerId: deltaTop }, tier: "green" },
      { card: { kind: "coach", teamId: seed.team.Charlie }, tier: "green" },
    ]);
    assert.ok((await saveLineup(t.sql, user.id, LEC, seed.week1, { slots: { Top: charlieTop }, coachTeamId: seed.team.Charlie }, BEFORE_W1)).ok);
    await equipItem(t.sql, user.id, LEC, seed.week1, "Top", await give(t.sql, user.id, await defOf(t.sql, { role: "Top", stat: "kills", tier: "green" }), BEFORE_W1), BEFORE_W1);
    await equipItem(t.sql, user.id, LEC, seed.week1, "Coach", await give(t.sql, user.id, await defOf(t.sql, { target: "coach", tier: "green" }), BEFORE_W1), BEFORE_W1);
    assert.deepEqual(await materializeItemSettlement(t.sql, LEC, seed.week1, final(WEEK1_LOCK)), { consumed: 2, refunded: 0 }, "w1b has no games yet");
    const [w1b] = await t.sql<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w1b'`;
    const gameId = await upsertGame(t.sql, { leaguepediaGameId: "w1b-g1", matchId: w1b!.id, gameNumber: 1, playedAt: WEEK1_LOCK, winnerSide: 1, durationSeconds: 1800, patch: "27.1",
      teams: [
        { side: 1, teamId: seed.team.Charlie, kills: 1, towers: 1, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 0 },
        { side: 2, teamId: seed.team.Delta, kills: 1, towers: 1, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 0 },
      ] });
    await replaceGamePlayerStats(t.sql, gameId, ROLES.filter((r) => r !== "Top").map((role) => ({ playerId: seed.player("Charlie", role), teamId: seed.team.Charlie, role,
      champion: "Champion", won: true, kills: 1, deaths: 1, assists: 1, cs: 200, gold: 9000, visionScore: 20, damageToChampions: 10000 })));
    assert.deepEqual(await materializeItemSettlement(t.sql, LEC, seed.week1, final(WEEK1_LOCK)), { consumed: 0, refunded: 1 }, "Top refunded, coach played");
    // Bye: Delta does not play week 2. A week-1 lineup with Delta Top carries over; equip on it.
    const u2 = await newMember(t.sql);
    await addCardCopies(t.sql, { userId: u2.id, competitionSlug: LEC }, [{ card: { kind: "player", playerId: deltaTop }, tier: "green" }]);
    assert.ok((await saveLineup(t.sql, u2.id, LEC, seed.week1, { slots: { Top: deltaTop } }, BEFORE_W1)).ok);
    const beforeW2 = new Date(WEEK2_LOCK.getTime() - 86_400_000);
    const e = await equipItem(t.sql, u2.id, LEC, seed.week2, "Top", await give(t.sql, u2.id, await defOf(t.sql, { role: "Top", stat: "kills", tier: "green" }), beforeW2), beforeW2);
    assert.ok(e.ok, JSON.stringify(e));
    assert.deepEqual(await materializeItemSettlement(t.sql, LEC, seed.week2, final(WEEK2_LOCK), u2.id), { consumed: 1, refunded: 1 });
  }));

async function expiry(db: Sql, slug: string, now: Date): Promise<string> {
  const user = await newMember(db, [slug]);
  const g = await grantWelcomePack(db, { userId: user.id, competitionSlug: slug, identityHash: user.subject.padEnd(64, "0").replace(/[^0-9a-f]/g, "a").slice(0, 64), now });
  assert.ok(g.granted);
  await openPack(db, { userId: user.id, competitionSlug: slug, packId: g.pack.id, now });
  const [row] = await db<{ e: Date }[]>`select expires_at as e from inventory_items where user_id = ${user.id}`;
  return row!.e.toISOString().slice(0, 10);
}

test("Split expiry: LES Split/Playoffs pair; Kick-off and Final Four separate; LEC playoffs without dates", () =>
  withDb(async (t, seed) => {
    const tour = (slug: string, overviewPage: string, startDate: string | null, endDate: string | null) =>
      upsertTournament(t.sql, { competitionSlug: slug, overviewPage, name: overviewPage, season: 2027, startDate, endDate } as never);
    const kick = await tour("les", "LES/2027 Season/Kick-off Tournament", "2027-02-10", "2027-02-12");
    await tour("les", "LES/2027 Season/Spring Split", "2027-03-01", "2027-04-20");
    await tour("les", "LES/2027 Season/Spring Playoffs", "2027-05-01", "2027-05-05");
    await tour("les", "LES/2027 Season/Final Four", "2027-09-01", "2027-09-06");
    await replaceTournamentRoster(t.sql, kick, ROLES.map((role) => ({ teamId: seed.team.Alpha, playerId: seed.player("Alpha", role), role })));
    await replaceItemCatalog(t.sql, { competitionSlug: "les", season: 2027 }, [{ target: "player", role: null, stat: "deaths", op: "<=", threshold: 3, tier: "green" }]);
    assert.equal(await expiry(t.sql, "les", new Date("2027-02-11T12:00:00Z")), "2027-02-13");
    assert.equal(await expiry(t.sql, "les", new Date("2027-03-10T12:00:00Z")), "2027-05-06");
    assert.equal(await expiry(t.sql, "les", new Date("2027-04-25T12:00:00Z")), "2027-05-06");
    assert.equal(await expiry(t.sql, "les", new Date("2027-08-25T12:00:00Z")), "2027-09-07");
    // LEC: Winter Season ends 2027-02-21; its playoffs exist without dates yet.
    await t.sql`update tournaments set end_date = '2027-02-21' where id = ${seed.tournamentId}`;
    await tour("lec", "LEC/2027 Season/Winter Playoffs", null, null);
    console.log("NO_DATES_PLAYOFFS_EXPIRY", await expiry(t.sql, LEC, new Date("2027-02-10T12:00:00Z")));
  }));
