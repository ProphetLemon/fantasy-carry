import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { CalibrationData, PlayerGameRow, Role, TeamGameRow } from "../../src/calibration/scoring/data.ts";
import { findTierThresholds } from "../../src/calibration/scoring/goals.ts";
import {
  buildItemCatalog,
  listItemDefinitions,
  replaceItemCatalog,
  type ItemDefinitionInput,
} from "../../src/items/index.ts";
import { createTestDb, type TestDb } from "../helpers/db.ts";

const ROLES: readonly Role[] = ["Top", "Jungle", "Mid", "Bot", "Support"];

/** Ten player-weeks per role and ten team-weeks per competition, with spread-out stats. */
function sample(competition: string, offset = 0): Pick<CalibrationData, "playerGames" | "teamGames"> {
  const playerGames: PlayerGameRow[] = ROLES.flatMap((role, r) =>
    Array.from({ length: 10 }, (_, i) => ({
      competition,
      weekKey: "T | Week 1",
      gameId: 1000 * r + i,
      playerId: 100 * r + i,
      role,
      kills: i + offset,
      deaths: 9 - i,
      assists: i * 2,
      cs: 200 + i * 10 + r,
      gold: 10_000 + i * 500,
      visionScore: 30 + i * 3 + r * 10,
      damageToChampions: 15_000 + i * 1_000,
    })),
  );
  const teamGames: TeamGameRow[] = Array.from({ length: 10 }, (_, i) => ({
    competition,
    weekKey: "T | Week 1",
    gameId: 9000 + i,
    teamId: i + 1,
    won: i % 2 === 0,
    kills: 10 + i,
    towers: i,
    dragons: i % 5,
    barons: i % 3,
    inhibitors: i % 4,
    riftHeralds: i % 2,
    voidGrubs: i % 6,
  }));
  return { playerGames, teamGames };
}

function data(...parts: Pick<CalibrationData, "playerGames" | "teamGames">[]): CalibrationData {
  return {
    tournaments: [],
    playerGames: parts.flatMap((p) => p.playerGames),
    teamGames: parts.flatMap((p) => p.teamGames),
    excludedPlayerRows: 0,
    excludedTeamRows: 0,
    roleMismatchRows: 0,
  };
}

const TARGETS = [0.6, 0.4, 0.25, 0.1];
const TIERS = ["green", "blue", "purple", "gold"] as const;

describe("buildItemCatalog (S2)", () => {
  const catalog = buildItemCatalog(data(sample("lec"), sample("les", 5)), "lec");

  it("uses the calibration thresholds per role, stat and tier on the competition's weekly averages", () => {
    const topKills = Array.from({ length: 10 }, (_, i) => i);
    const expected = findTierThresholds(topKills, TARGETS, { direction: "atLeast", step: 0.5, tolerance: 0.1 })
      .map((result, tier) => (result ? { tier: TIERS[tier], threshold: result.threshold } : null))
      .filter((x) => x !== null);
    const actual = catalog
      .filter((d) => d.target === "player" && d.role === "Top" && d.stat === "kills")
      .map((d) => ({ tier: d.tier, threshold: d.threshold }));
    assert.ok(expected.length > 0);
    assert.deepEqual(actual, expected);
    for (const d of catalog.filter((d) => d.stat === "kills" && d.target === "player")) assert.equal(d.op, ">=");
  });

  it("makes deaths a generic (any role) at-most goal and every other player stat role-specific", () => {
    const deaths = catalog.filter((d) => d.target === "player" && d.stat === "deaths");
    assert.ok(deaths.length > 0);
    for (const d of deaths) {
      assert.equal(d.role, null);
      assert.equal(d.op, "<=");
    }
    for (const d of catalog.filter((d) => d.target === "player" && d.stat !== "deaths")) assert.notEqual(d.role, null);
    const stats = new Set(catalog.filter((d) => d.target === "player").map((d) => d.stat));
    assert.deepEqual([...stats].sort(), ["assists", "cs", "damage_to_champions", "deaths", "gold", "kills", "vision_score"]);
  });

  it("leaves out Support kills and Support CS (too coarse, calibration §4.2)", () => {
    assert.deepEqual(
      catalog.filter((d) => d.role === "Support" && (d.stat === "kills" || d.stat === "cs")),
      [],
    );
    assert.ok(catalog.some((d) => d.role === "Support" && d.stat === "vision_score"));
  });

  it("adds coach items on team totals with no role and no rift heralds", () => {
    const coach = catalog.filter((d) => d.target === "coach");
    assert.ok(coach.length > 0);
    for (const d of coach) {
      assert.equal(d.role, null);
      assert.equal(d.op, ">=");
    }
    const stats = new Set(coach.map((d) => d.stat));
    assert.ok(!stats.has("rift_heralds"));
    for (const stat of stats) assert.ok(["kills", "towers", "dragons", "barons", "inhibitors", "void_grubs"].includes(stat));
  });

  it("is reproducible and ignores other competitions' rows", () => {
    assert.deepEqual(buildItemCatalog(data(sample("lec"), sample("les", 5)), "lec"), catalog);
    assert.deepEqual(buildItemCatalog(data(sample("lec")), "lec"), catalog);
    assert.notDeepEqual(buildItemCatalog(data(sample("lec"), sample("les", 5)), "les"), catalog);
    assert.deepEqual(buildItemCatalog(data(sample("lec")), "les"), []);
  });
});

describe("item catalog repository (S2)", () => {
  let db: TestDb;
  before(async () => {
    db = await createTestDb({ migrate: true });
  });
  after(async () => {
    await db?.cleanup();
  });

  const vision: ItemDefinitionInput = { target: "player", role: "Support", stat: "vision_score", op: ">=", threshold: 141, tier: "green" };
  const deaths: ItemDefinitionInput = { target: "player", role: null, stat: "deaths", op: "<=", threshold: 2.5, tier: "blue" };
  const dragons: ItemDefinitionInput = { target: "coach", role: null, stat: "dragons", op: ">=", threshold: 3.5, tier: "gold" };
  const strip = ({ target, role, stat, op, threshold, tier }: ItemDefinitionInput) => ({ target, role, stat, op, threshold, tier });

  it("replaces a competition season's catalog idempotently", async () => {
    const scope = { competitionSlug: "lec", season: 2026 };
    assert.deepEqual(await replaceItemCatalog(db.sql, scope, [vision, deaths, dragons]), { active: 3, deactivated: 0 });
    const first = await listItemDefinitions(db.sql, { competitionSlug: "lec" });
    assert.deepEqual(first.map(strip), [vision, deaths, dragons].map(strip));
    assert.deepEqual(
      first.map((d) => d.key),
      [
        "lec:2026:player:Support:vision_score:>=141:green",
        "lec:2026:player:any:deaths:<=2.5:blue",
        "lec:2026:coach:any:dragons:>=3.5:gold",
      ],
    );
    for (const d of first) {
      assert.equal(d.competitionSlug, "lec");
      assert.equal(d.season, 2026);
      assert.equal(d.active, true);
    }

    // Same input again: same rows, same ids.
    assert.deepEqual(await replaceItemCatalog(db.sql, scope, [vision, deaths, dragons]), { active: 3, deactivated: 0 });
    assert.deepEqual(await listItemDefinitions(db.sql, { competitionSlug: "lec" }), first);
  });

  it("deactivates definitions that are no longer generated and keeps their goal unchanged", async () => {
    const scope = { competitionSlug: "les", season: 2026 };
    await replaceItemCatalog(db.sql, scope, [vision, deaths]);
    const before = await listItemDefinitions(db.sql, { competitionSlug: "les" });
    const recalibrated = { ...vision, threshold: 150 };

    assert.deepEqual(await replaceItemCatalog(db.sql, scope, [recalibrated, deaths]), { active: 2, deactivated: 1 });

    const active = await listItemDefinitions(db.sql, { competitionSlug: "les" });
    assert.deepEqual(active.map(strip), [deaths, recalibrated].map(strip));
    const all = await listItemDefinitions(db.sql, { competitionSlug: "les", includeInactive: true });
    const old = all.find((d) => d.id === before[0].id);
    assert.deepEqual(old && { ...strip(old), active: old.active }, { ...strip(vision), active: false });
    // Other competitions are untouched.
    assert.equal((await listItemDefinitions(db.sql, { competitionSlug: "lec" })).length, 3);
  });

  it("rejects a stat that is not verified for the target", async () => {
    await assert.rejects(
      replaceItemCatalog(db.sql, { competitionSlug: "lec", season: 2026 }, [{ ...dragons, target: "player", role: "Top" }]),
      /Invalid item definition/,
    );
    assert.equal((await listItemDefinitions(db.sql, { competitionSlug: "lec" })).length, 3);
  });
});
