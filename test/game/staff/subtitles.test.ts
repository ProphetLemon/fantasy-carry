import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { loadCoachSubtitles } from "../../../src/game/staff/index.ts";
import { createTestDb, type TestDb } from "../../helpers/db.ts";
import { seedLec, type Seed } from "../../lineups/seed.ts";
import { addRosterCoaches, setHeadCoachEvents } from "./staff-seed.ts";

let testDb: TestDb;
let seed: Seed;
let mithyId: number;

before(async () => {
  testDb = await createTestDb({ migrate: true });
  seed = await seedLec(testDb.sql);
  // Alpha: roster lists Duffman, Mithy, Pad; Mithy is the head coach from 2027-01-10 until 2027-01-26.
  mithyId = (await addRosterCoaches(testDb.sql, seed, "Alpha", ["Pad", "Mithy", "Duffman"])).get("Mithy")!;
  await setHeadCoachEvents(testDb.sql, seed, "Alpha", [
    { name: "Mithy", direction: "join", date: "2027-01-10" },
    { name: "Mithy", direction: "leave", date: "2027-01-26" },
  ]);
  // Bravo: events say Nukeduck, but the roster lists Kamikaze and Lopon.
  await addRosterCoaches(testDb.sql, seed, "Bravo", ["Lopon", "Kamikaze"]);
  await setHeadCoachEvents(testDb.sql, seed, "Bravo", [{ name: "Nukeduck", direction: "join", date: "2026-05-11" }]);
  // Charlie: a head coach, but no coaches in the roster. Delta: nothing at all.
  await setHeadCoachEvents(testDb.sql, seed, "Charlie", [{ name: "Solo", direction: "join", date: "2026-05-11" }]);
});

after(async () => {
  await testDb?.cleanup();
});

const teams = () => [seed.team.Alpha, seed.team.Bravo, seed.team.Charlie, seed.team.Delta];

describe("loadCoachSubtitles (S3)", () => {
  it("names the head coach only when the roster agrees; otherwise the staff in display-name order; otherwise nothing", async () => {
    const result = await loadCoachSubtitles(testDb.sql, {
      tournamentId: seed.tournamentId,
      teamIds: teams(),
      at: new Date("2027-01-24T16:00:00Z"),
    });
    assert.deepEqual(result.get(seed.team.Alpha), { kind: "head", name: "Mithy", playerId: mithyId });
    assert.deepEqual(result.get(seed.team.Bravo), { kind: "staff", names: ["Kamikaze", "Lopon"] });
    assert.deepEqual(result.get(seed.team.Charlie), { kind: "none" });
    assert.deepEqual(result.get(seed.team.Delta), { kind: "none" });
  });

  it("evaluates the head coach at the given date", async () => {
    const at = (day: string) => new Date(`${day}T16:00:00Z`);
    const alpha = async (date: Date) =>
      (await loadCoachSubtitles(testDb.sql, { tournamentId: seed.tournamentId, teamIds: [seed.team.Alpha], at: date })).get(seed.team.Alpha);
    assert.deepEqual(await alpha(at("2027-01-09")), { kind: "staff", names: ["Duffman", "Mithy", "Pad"] });
    assert.deepEqual(await alpha(at("2027-01-25")), { kind: "head", name: "Mithy", playerId: mithyId });
    assert.deepEqual(await alpha(at("2027-01-26")), { kind: "staff", names: ["Duffman", "Mithy", "Pad"] });
  });

  it("only answers for the requested teams", async () => {
    const result = await loadCoachSubtitles(testDb.sql, {
      tournamentId: seed.tournamentId,
      teamIds: [seed.team.Bravo],
      at: new Date("2027-01-24T16:00:00Z"),
    });
    assert.deepEqual([...result.keys()], [seed.team.Bravo]);
    assert.equal((await loadCoachSubtitles(testDb.sql, { tournamentId: seed.tournamentId, teamIds: [], at: new Date() })).size, 0);
  });
});
