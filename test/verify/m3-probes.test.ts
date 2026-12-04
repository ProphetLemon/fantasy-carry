/** Independent M3 verification probes (S1, S3, S4, S5; concurrency and persisted economy). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteUser, findOrCreateUserByIdentity, joinCompetition } from "../../src/accounts/index.ts";
import { addCardCopies, hashProviderIdentity, tierUp } from "../../src/collection/index.ts";
import { createSql, type Sql } from "../../src/db/client.ts";
import { replaceGamePlayerStats, upsertGame } from "../../src/esports/repository.ts";
import { addInventoryItems, listItemDefinitions, type ItemDefinition } from "../../src/items/index.ts";
import {
  competitionRanking,
  equipItem,
  getLineupForWeek,
  materializeItemSettlement,
  saveLineup,
  scoreLineupForWeek,
} from "../../src/lineups/index.ts";
import { claimDailyCard, drawPack, grantWeeklyPacks, grantWelcomePack, listPacks, loadPackPool, openPack } from "../../src/packs/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";
import { newMember, SECRET, seedPacks } from "../packs/helpers.ts";
import { WEEK1_LOCK, WEEK2_LOCK, type Seed } from "../lineups/seed.ts";

const LEC = "lec";
const FAR = new Date("2027-12-31T00:00:00Z");
const W1_FINAL = new Date(WEEK1_LOCK.getTime() + 2 * 3_600_000 + 48 * 3_600_000 + 60_000);
const BEFORE_W1 = new Date(WEEK1_LOCK.getTime() - 86_400_000);
const BEFORE_W2 = new Date(WEEK2_LOCK.getTime() - 86_400_000);

async function withDb(fn: (t: TestDb, seed: Seed) => Promise<void>): Promise<void> {
  const t = await createTestDb({ migrate: true });
  try {
    await fn(t, await seedPacks(t.sql));
  } finally {
    await t.cleanup();
  }
}

/** Separate clients (separate pools), like several app instances. */
async function withClients<T>(t: TestDb, n: number, fn: (clients: Sql[]) => Promise<T>): Promise<T> {
  const clients = Array.from({ length: n }, () => createSql({ url: process.env.DATABASE_URL, schema: t.schema }));
  try {
    return await fn(clients);
  } finally {
    await Promise.all(clients.map((c) => c.end({ timeout: 1 })));
  }
}

async function owned(db: Sql, userId: number): Promise<{ copies: number; items: number; ownedItems: number }> {
  const [{ copies }] = await db<{ copies: number }[]>`select coalesce(sum(copies), 0)::int as copies from collection_cards where user_id = ${userId}`;
  const [{ items, ownedItems }] = await db<{ items: number; ownedItems: number }[]>`
    select count(*)::int as items, (count(*) filter (where status in ('available', 'equipped')))::int as "ownedItems"
    from inventory_items where user_id = ${userId}`;
  return { copies, items, ownedItems };
}

async function defs(db: Sql): Promise<(p: Partial<ItemDefinition>) => ItemDefinition> {
  const all = await listItemDefinitions(db, { competitionSlug: LEC });
  return (p) => {
    const d = all.find((x) => Object.entries(p).every(([k, v]) => (x as unknown as Record<string, unknown>)[k] === v));
    assert.ok(d, `definition ${JSON.stringify(p)}`);
    return d!;
  };
}

async function give(db: Sql, userId: number, definitionId: number, now = BEFORE_W1): Promise<number> {
  const r = await addInventoryItems(db, { userId, competitionSlug: LEC, now }, [{ definitionId, source: "weekly", expiresAt: FAR }]);
  return r.added[0]!.id;
}

async function snapshot(db: Sql): Promise<string> {
  const rows = await db`
    select (select coalesce(json_agg(i order by i.id), '[]') from inventory_items i)::text as a,
           (select coalesce(json_agg(l order by l.inventory_item_id), '[]') from lineup_items l)::text as b,
           (select coalesce(json_agg(s order by s.lineup_id, s.slot), '[]') from lineup_slots s)::text as c`;
  return JSON.stringify(rows[0]);
}

test("S4/item4: N=8 concurrent daily claims on the same UTC day grant exactly one card", () =>
  withDb(async (t) => {
    const user = await newMember(t.sql);
    const now = new Date("2027-01-10T12:00:00Z");
    const results = await withClients(t, 8, (cs) => Promise.all(cs.map((c) => claimDailyCard(c, { userId: user.id, competitionSlug: LEC, now }))));
    assert.equal(results.filter((r) => r.granted).length, 1);
    const [{ n }] = await t.sql<{ n: number }[]>`select count(*)::int as n from packs where user_id = ${user.id} and source = 'daily'`;
    assert.equal(n, 1);
    const o = await owned(t.sql, user.id);
    assert.equal(o.copies + o.items, 1);
  }));

test("S4/U8: streak boundaries (gap 1, 2 keep; gap 3 resets; UTC midnight is a new day)", () =>
  withDb(async (t) => {
    const user = await newMember(t.sql);
    const claim = (iso: string) => claimDailyCard(t.sql, { userId: user.id, competitionSlug: LEC, now: new Date(iso) });
    const a = await claim("2027-01-01T23:59:59.999Z");
    assert.ok(a.granted && a.streak === 1);
    const b = await claim("2027-01-02T00:00:00.000Z");
    assert.ok(b.granted && b.streak === 2);
    const dup = await claim("2027-01-02T23:59:59.999Z");
    assert.deepEqual(dup, { granted: false, reason: "ALREADY_CLAIMED", streak: 2 });
    const c = await claim("2027-01-04T00:00:00.000Z"); // one missed day
    assert.ok(c.granted && c.streak === 3);
    const d = await claim("2027-01-07T00:00:00.000Z"); // two missed days
    assert.ok(d.granted && d.streak === 1);
  }));

test("S1/item4: 6 concurrent tier-ups with exactly 3 copies spend them once", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const card = { kind: "player" as const, playerId: seed.player("Alpha", "Top") };
    await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card, tier: "green", count: 3 }]);
    const results = await withClients(t, 6, (cs) => Promise.all(cs.map((c) => tierUp(c, { userId: user.id, competitionSlug: LEC }, card))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    const rows = await t.sql<{ tier: string; copies: number }[]>`select tier, copies from collection_cards where user_id = ${user.id} order by tier`;
    assert.deepEqual(rows.map((r) => [r.tier, r.copies]), [["blue", 1], ["green", 0]]);
  }));

test("S3/U10/item4: inventory at 14 with 5 concurrent grants never exceeds 15 and reports 4 discards", () =>
  withDb(async (t) => {
    const user = await newMember(t.sql);
    const d = await defs(t.sql);
    const green = d({ role: null, stat: "deaths", tier: "green" }).id;
    const gold = d({ role: null, stat: "deaths", tier: "gold" }).id;
    await addInventoryItems(t.sql, { userId: user.id, competitionSlug: LEC, now: BEFORE_W1 },
      Array.from({ length: 14 }, () => ({ definitionId: green, source: "weekly" as const, expiresAt: FAR })));
    const results = await withClients(t, 5, (cs) => Promise.all(cs.map((c) =>
      addInventoryItems(c, { userId: user.id, competitionSlug: LEC, now: BEFORE_W2 }, [{ definitionId: gold, source: "daily", expiresAt: FAR }]))));
    assert.equal(results.reduce((s, r) => s + r.added.length, 0), 5);
    assert.equal(results.reduce((s, r) => s + r.discarded.length, 0), 4);
    const o = await owned(t.sql, user.id);
    assert.equal(o.ownedItems, 15);
    const [{ golds }] = await t.sql<{ golds: number }[]>`
      select count(*)::int as golds from inventory_items where user_id = ${user.id} and status = 'available' and definition_id = ${gold}`;
    assert.equal(golds, 5, "the lowest tier (green) is discarded, never the new gold items");
  }));

test("S4/item4: weekly grant x6 concurrent grants once; no lineup -> no pack; concurrent opens grant once; seed re-derives contents", () =>
  withDb(async (t, seed) => {
    const [a, b, c] = [await newMember(t.sql), await newMember(t.sql), await newMember(t.sql)];
    const strong = { slots: { Top: seed.player("Alpha", "Top"), Jungle: seed.player("Alpha", "Jungle") }, coachTeamId: seed.team.Alpha };
    const weak = { slots: { Top: seed.player("Bravo", "Top") } };
    assert.ok((await saveLineup(t.sql, a.id, LEC, seed.week1, strong, BEFORE_W1)).ok);
    assert.ok((await saveLineup(t.sql, b.id, LEC, seed.week1, weak, BEFORE_W1)).ok);
    const results = await withClients(t, 6, (cs) => Promise.all(cs.map((cl) => grantWeeklyPacks(cl, { competitionSlug: LEC, week: seed.week1, now: W1_FINAL }))));
    assert.equal(results.filter((r) => r.status === "GRANTED").length, 1);
    assert.equal((await listPacks(t.sql, { userId: a.id, competitionSlug: LEC })).map((p) => p.source).sort().join(), "extra,weekly");
    assert.equal((await listPacks(t.sql, { userId: b.id, competitionSlug: LEC })).map((p) => p.source).join(), "weekly");
    assert.equal((await listPacks(t.sql, { userId: c.id, competitionSlug: LEC })).length, 0);

    const [pack] = (await listPacks(t.sql, { userId: a.id, competitionSlug: LEC })).filter((p) => p.source === "weekly");
    const before = await owned(t.sql, a.id);
    const opens = await withClients(t, 6, (cs) => Promise.all(cs.map((cl) => openPack(cl, { userId: a.id, competitionSlug: LEC, packId: pack!.id, now: W1_FINAL }))));
    assert.equal(opens.filter((r) => r.ok && r.opened).length, 1);
    const after = await owned(t.sql, a.id);
    assert.equal(after.copies - before.copies + after.items - before.items, 5);
    const stored = opens.find((r) => r.ok && r.opened)!;
    assert.ok(stored.ok);
    for (const r of opens) assert.deepEqual(r.ok && r.pack.contents, stored.pack.contents);
    const rederived = drawPack(pack!.seed, await loadPackPool(t.sql, LEC));
    assert.deepEqual(stored.pack.contents.cards.map(({ inventoryItemId: _i, ...rest }: Record<string, unknown>) => rest), rederived);
  }));

test("U9: three members with identical lineups (score exactly the average) get no extra pack", () =>
  withDb(async (t, seed) => {
    const members = [await newMember(t.sql), await newMember(t.sql), await newMember(t.sql)];
    const lineup = {
      slots: { Top: seed.player("Alpha", "Top"), Jungle: seed.player("Alpha", "Jungle"), Mid: seed.player("Bravo", "Mid"),
        Bot: seed.player("Bravo", "Bot"), Support: seed.player("Charlie", "Support") },
      coachTeamId: seed.team.Alpha,
    };
    for (const m of members) assert.ok((await saveLineup(t.sql, m.id, LEC, seed.week1, lineup, BEFORE_W1)).ok);
    const r = await grantWeeklyPacks(t.sql, { competitionSlug: LEC, week: seed.week1, now: W1_FINAL });
    assert.equal(r.status, "GRANTED");
    assert.ok(r.status === "GRANTED" && r.extra === 0, `extra packs granted: ${JSON.stringify(r)}`);
  }));

test("S5/U5: role items only on their role, coach items only on the coach slot", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const d = await defs(t.sql);
    for (const [pid, role] of [[seed.player("Alpha", "Top"), "Top"], [seed.player("Bravo", "Mid"), "Mid"]] as const) {
      await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card: { kind: "player", playerId: pid }, tier: "green" }]);
      void role;
    }
    await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card: { kind: "coach", teamId: seed.team.Charlie }, tier: "green" }]);
    assert.ok((await saveLineup(t.sql, user.id, LEC, seed.week1,
      { slots: { Top: seed.player("Alpha", "Top"), Mid: seed.player("Bravo", "Mid") }, coachTeamId: seed.team.Charlie }, BEFORE_W1)).ok);
    const topKills = await give(t.sql, user.id, d({ role: "Top", stat: "kills", tier: "green" }).id);
    const coach = await give(t.sql, user.id, d({ target: "coach", tier: "green" }).id);
    const any = await give(t.sql, user.id, d({ role: null, target: "player", stat: "deaths", tier: "green" }).id);
    const code = async (slot: "Top" | "Mid" | "Coach", item: number) => {
      const r = await equipItem(t.sql, user.id, LEC, seed.week1, slot, item, BEFORE_W1);
      return r.ok ? "OK" : r.reason === "INVALID" ? r.violations.map((v) => v.code).join() : r.reason;
    };
    const before = await snapshot(t.sql);
    assert.equal(await code("Mid", topKills), "ITEM_ROLE_MISMATCH");
    assert.equal(await code("Top", coach), "ITEM_ROLE_MISMATCH");
    assert.equal(await code("Coach", any), "ITEM_ROLE_MISMATCH");
    assert.equal(await snapshot(t.sql), before, "rejections change nothing");
    assert.equal(await code("Coach", coach), "OK");
    assert.equal(await code("Mid", any), "OK");
  }));

test("S5: cost cap with tiers + items: 48 passes, 49 is OVER_COST_CAP and changes nothing", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const d = await defs(t.sql);
    const scope = { userId: user.id, competitionSlug: LEC };
    const p = (team: "Alpha" | "Bravo" | "Charlie", role: "Top" | "Jungle" | "Mid" | "Bot" | "Support") => seed.player(team, role);
    await addCardCopies(t.sql, scope, [
      { card: { kind: "player", playerId: p("Alpha", "Top") }, tier: "purple" },
      { card: { kind: "player", playerId: p("Alpha", "Jungle") }, tier: "purple" },
      { card: { kind: "player", playerId: p("Bravo", "Mid") }, tier: "purple" },
      { card: { kind: "player", playerId: p("Bravo", "Bot") }, tier: "blue" },
      { card: { kind: "player", playerId: p("Charlie", "Support") }, tier: "blue" },
      { card: { kind: "coach", teamId: seed.team.Delta }, tier: "blue" },
    ]);
    const saved = await saveLineup(t.sql, user.id, LEC, seed.week1, {
      slots: { Top: p("Alpha", "Top"), Jungle: p("Alpha", "Jungle"), Mid: p("Bravo", "Mid"), Bot: p("Bravo", "Bot"), Support: p("Charlie", "Support") },
      coachTeamId: seed.team.Delta,
    }, BEFORE_W1);
    assert.ok(saved.ok);
    assert.equal(saved.lineup.cost, 39);
    for (const def of [d({ role: "Top", stat: "kills", tier: "gold" }), d({ role: null, target: "player", tier: "gold" }), d({ role: null, target: "player", tier: "green" })]) {
      const r = await equipItem(t.sql, user.id, LEC, seed.week1, "Top", await give(t.sql, user.id, def.id), BEFORE_W1);
      assert.ok(r.ok, JSON.stringify(r));
    }
    const at48 = await getLineupForWeek(t.sql, user.id, LEC, seed.week1, BEFORE_W1);
    assert.equal(at48!.cost, 48);
    const extra = await give(t.sql, user.id, d({ role: null, target: "player", tier: "green" }).id);
    const before = await snapshot(t.sql);
    const r = await equipItem(t.sql, user.id, LEC, seed.week1, "Jungle", extra, BEFORE_W1);
    assert.ok(!r.ok && r.reason === "INVALID" && r.violations.map((v) => v.code).join() === "OVER_COST_CAP", JSON.stringify(r));
    assert.equal(await snapshot(t.sql), before);
  }));

test("S5/U6: refund exactly once under concurrent settlement when the player played 0 games; carry-over copies no items", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const d = await defs(t.sql);
    const charlieTop = seed.player("Charlie", "Top");
    // Charlie's week-1 match (w1b) is ingested with a game where Charlie fields only its Mid -> Charlie Top: 0 games.
    const [w1b] = await t.sql<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w1b'`;
    const w1bGame = await upsertGame(t.sql, {
      leaguepediaGameId: "w1b-g1", matchId: w1b!.id, gameNumber: 1, playedAt: WEEK1_LOCK, winnerSide: 1, durationSeconds: 1800, patch: "27.1",
      teams: [
        { side: 1, teamId: seed.team.Charlie, kills: 1, towers: 1, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 0 },
        { side: 2, teamId: seed.team.Delta, kills: 1, towers: 1, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 0 },
      ],
    });
    await replaceGamePlayerStats(t.sql, w1bGame, [{ playerId: seed.player("Charlie", "Mid"), teamId: seed.team.Charlie, role: "Mid", champion: "Champion", won: true,
      kills: 1, deaths: 1, assists: 1, cs: 200, gold: 9000, visionScore: 20, damageToChampions: 10000 }]);
    await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card: { kind: "player", playerId: charlieTop }, tier: "green" }]);
    assert.ok((await saveLineup(t.sql, user.id, LEC, seed.week1, { slots: { Top: charlieTop } }, BEFORE_W1)).ok);
    const item = await give(t.sql, user.id, d({ role: "Top", stat: "kills", tier: "green" }).id);
    assert.ok((await equipItem(t.sql, user.id, LEC, seed.week1, "Top", item, BEFORE_W1)).ok);
    const w2 = await getLineupForWeek(t.sql, user.id, LEC, seed.week2, new Date(WEEK1_LOCK.getTime() + 60_000));
    assert.deepEqual(Object.values(w2!.items).flat(), [], "carry-over never copies items");
    assert.equal(w2!.slotTiers.Top, "green");
    await withClients(t, 6, (cs) => Promise.all([
      ...cs.map((c) => materializeItemSettlement(c, LEC, seed.week1, W1_FINAL)),
      competitionRanking(t.sql, LEC, 2027, undefined, W1_FINAL),
    ]));
    const rows = await t.sql<{ status: string; source: string }[]>`select status, source from inventory_items where user_id = ${user.id} order by id`;
    assert.deepEqual(rows.map((r) => `${r.source}:${r.status}`), ["weekly:refunded", "refund:available"]);
  }));

test("S5: no refund while the card's stats are incomplete", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const d = await defs(t.sql);
    const charlieTop = seed.player("Charlie", "Top");
    await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card: { kind: "player", playerId: charlieTop }, tier: "green" }]);
    assert.ok((await saveLineup(t.sql, user.id, LEC, seed.week1, { slots: { Top: charlieTop } }, BEFORE_W1)).ok);
    const item = await give(t.sql, user.id, d({ role: "Top", stat: "kills", tier: "green" }).id);
    assert.ok((await equipItem(t.sql, user.id, LEC, seed.week1, "Top", item, BEFORE_W1)).ok);
    const [match] = await t.sql<{ id: number }[]>`select id from matches where leaguepedia_match_id = 'w1b'`;
    const gameId = await upsertGame(t.sql, {
      leaguepediaGameId: "w1b-g1", matchId: match!.id, gameNumber: 1, playedAt: WEEK1_LOCK, winnerSide: 1, durationSeconds: 1800, patch: "27.1",
      teams: [
        { side: 1, teamId: seed.team.Charlie, kills: 1, towers: 1, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 0 },
        { side: 2, teamId: seed.team.Delta, kills: 1, towers: 1, dragons: 1, barons: 0, riftHeralds: 0, inhibitors: 0, voidGrubs: 0 },
      ],
    });
    const nul = null as unknown as number;
    await replaceGamePlayerStats(t.sql, gameId, [{ playerId: charlieTop, teamId: seed.team.Charlie, role: "Top", champion: "Champion", won: true,
      kills: nul, deaths: nul, assists: nul, cs: nul, gold: nul, visionScore: nul, damageToChampions: nul }]);
    const r = await materializeItemSettlement(t.sql, LEC, seed.week1, W1_FINAL);
    assert.deepEqual(r, { consumed: 1, refunded: 0 });
  }));

test("U11/NFR-PRIV-3: deletion cascades; the welcome hash survives alone and blocks a second welcome pack; concurrent grants once", () =>
  withDb(async (t) => {
    const subject = `verify-${Math.random()}`;
    const u = await findOrCreateUserByIdentity(t.sql, { provider: "discord", subject, displayName: "V", avatarUrl: null });
    await joinCompetition(t.sql, u.id, LEC);
    const identityHash = hashProviderIdentity("discord", subject, SECRET);
    const grants = await withClients(t, 5, (cs) => Promise.all(cs.map((c) => grantWelcomePack(c, { userId: u.id, competitionSlug: LEC, identityHash, now: BEFORE_W1 }))));
    assert.equal(grants.filter((g) => g.granted).length, 1);
    const pack = grants.find((g) => g.granted)!;
    assert.ok(pack.granted);
    await openPack(t.sql, { userId: u.id, competitionSlug: LEC, packId: pack.pack.id, now: BEFORE_W1 });
    await claimDailyCard(t.sql, { userId: u.id, competitionSlug: LEC, now: BEFORE_W1 });
    const o = await owned(t.sql, u.id);
    assert.ok(o.copies >= 3 && o.items >= 1);
    assert.ok(await deleteUser(t.sql, u.id));
    for (const table of ["packs", "collection_cards", "inventory_items"]) {
      const [{ n }] = await t.sql<{ n: number }[]>`select count(*)::int as n from ${t.sql(table)} where user_id = ${u.id}`;
      assert.equal(n, 0, table);
    }
    const cols = await t.sql<{ column_name: string }[]>`
      select column_name from information_schema.columns where table_schema = ${t.schema} and table_name = 'welcome_pack_claims' order by ordinal_position`;
    assert.deepEqual(cols.map((c) => c.column_name), ["identity_hash", "competition_id", "claimed_at"]);
    const claims = await t.sql`select identity_hash from welcome_pack_claims`;
    assert.deepEqual(claims.map((c) => c.identity_hash), [identityHash]);
    const again = await findOrCreateUserByIdentity(t.sql, { provider: "discord", subject, displayName: "V", avatarUrl: null });
    assert.notEqual(again.id, u.id);
    await joinCompetition(t.sql, again.id, LEC);
    assert.deepEqual(await grantWelcomePack(t.sql, { userId: again.id, competitionSlug: LEC, identityHash, now: BEFORE_W1 }), { granted: false, reason: "ALREADY_CLAIMED" });
  }));

test("item1/item4: a discard racing an equip never discards the equipped item (U10: equipped items are never discarded)", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const d = await defs(t.sql);
    const top = seed.player("Alpha", "Top");
    await addCardCopies(t.sql, { userId: user.id, competitionSlug: LEC }, [{ card: { kind: "player", playerId: top }, tier: "green" }]);
    const saved = await saveLineup(t.sql, user.id, LEC, seed.week1, { slots: { Top: top } }, BEFORE_W1);
    assert.ok(saved.ok);
    const target = await give(t.sql, user.id, d({ role: "Top", stat: "kills", tier: "green" }).id, new Date("2027-01-01T00:00:00Z"));
    const gold = d({ role: null, target: "player", tier: "gold" }).id;
    await addInventoryItems(t.sql, { userId: user.id, competitionSlug: LEC, now: new Date("2027-01-02T00:00:00Z") },
      Array.from({ length: 14 }, () => ({ definitionId: gold, source: "weekly" as const, expiresAt: FAR })));
    await withClients(t, 3, async ([holder, c1, c2]) => {
      // Force the interleaving: the equip commits after the discard has chosen its victims.
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let held!: (pid: number) => void;
      const isHeld = new Promise<number>((r) => (held = r));
      const hold = holder!.begin(async (tx) => {
        await tx`select 1 from lineup_slots where lineup_id = ${saved.lineup.id} for update`;
        const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        held(pid);
        await gate;
      });
      const holderPid = await isHeld;
      // Only waits on this probe's own backends count (other test files share the database).
      const blockedBy = async (pid: number): Promise<number> => {
        for (;;) {
          const [row] = await t.sql<{ pid: number }[]>`
            select pid from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid)) limit 1`;
          if (row) return row.pid;
        }
      };
      const equip = equipItem(c1!, user.id, LEC, seed.week1, "Top", target, BEFORE_W1);
      const equipPid = await blockedBy(holderPid);
      const grant = addInventoryItems(c2!, { userId: user.id, competitionSlug: LEC, now: BEFORE_W1 }, [{ definitionId: gold, source: "daily", expiresAt: FAR }]);
      await blockedBy(equipPid);
      release();
      await hold;
      const [e, g] = await Promise.all([equip, grant]);
      assert.ok(e.ok, JSON.stringify(e));
      const [row] = await t.sql<{ status: string }[]>`select status from inventory_items where id = ${target}`;
      const [li] = await t.sql`select count(*)::int as n from lineup_items where inventory_item_id = ${target}`;
      assert.equal(li!.n, 1);
      assert.equal(row!.status, "equipped", `equipped item ended ${row!.status}; discarded reported: ${JSON.stringify(g.discarded.map((x) => x.id))}`);
    });
  }));

test("probe: weekly totals (for float average check)", () =>
  withDb(async (t, seed) => {
    const user = await newMember(t.sql);
    const lineup = { slots: { Top: seed.player("Alpha", "Top") }, coachTeamId: seed.team.Alpha };
    const s = await saveLineup(t.sql, user.id, LEC, seed.week1, lineup, BEFORE_W1);
    assert.ok(s.ok);
    const total = (await scoreLineupForWeek(t.sql, s.lineup.id)).total;
    console.log("TOTAL", total, (total + total + total) / 3, (total + total + total) / 3 < total);
  }));

test("S3 expiry: an item granted in the regular season expires before that split's playoffs (advisory probe)", () =>
  withDb(async (t, seed) => {
    const { upsertTournament } = await import("../../src/esports/repository.ts");
    await t.sql`update tournaments set end_date = '2027-02-21' where id = ${seed.tournamentId}`;
    await upsertTournament(t.sql, { competitionSlug: LEC, overviewPage: "LEC/2027 Season/Winter Playoffs", name: "LEC 2027 Winter Playoffs",
      season: 2027, startDate: "2027-02-27", endDate: "2027-03-14" } as never);
    const user = await newMember(t.sql);
    const now = new Date("2027-02-10T12:00:00Z");
    const g = await grantWelcomePack(t.sql, { userId: user.id, competitionSlug: LEC, identityHash: "a".repeat(64), now });
    assert.ok(g.granted);
    await openPack(t.sql, { userId: user.id, competitionSlug: LEC, packId: g.pack.id, now });
    const [row] = await t.sql<{ expiresAt: Date }[]>`select expires_at as "expiresAt" from inventory_items where user_id = ${user.id}`;
    console.log("EXPIRES_AT", row!.expiresAt.toISOString());
  }));
