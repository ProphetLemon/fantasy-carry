import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { replaceStaffChanges, upsertPlayers, upsertTeams } from "../../src/esports/repository.ts";
import { createTestDb } from "../helpers/db.ts";

describe("replaceStaffChanges", () => {
  it("replaces the events of the given teams and role only, and is idempotent", async () => {
    const db = await createTestDb({ migrate: true });
    try {
      const sql = db.sql;
      const teams = await upsertTeams(sql, [
        { leaguepediaName: "A", shortName: null, region: null },
        { leaguepediaName: "B", shortName: null, region: null },
      ]);
      const players = await upsertPlayers(sql, ["P1", "P2"].map((p) => ({ leaguepediaPage: p, displayName: p, realName: null, country: null })));
      const [a, b, p1, p2] = [teams.get("A")!, teams.get("B")!, players.get("P1")!, players.get("P2")!];
      const event = (teamId: number, playerId: number, role: string, direction: "join" | "leave", changeDate: string) => ({
        teamId,
        playerId,
        role,
        direction,
        changeDate,
      });

      await replaceStaffChanges(sql, [a], "Assistant Coach", [event(a, p1, "Assistant Coach", "join", "2026-01-01")]);
      await replaceStaffChanges(sql, [b], "Head Coach", [event(b, p2, "Head Coach", "join", "2026-01-01")]);
      const first = [event(a, p1, "Head Coach", "join", "2026-02-01"), event(a, p1, "Head Coach", "join", "2026-02-01")];
      await replaceStaffChanges(sql, [a], "Head Coach", first);
      await replaceStaffChanges(sql, [a], "Head Coach", first);

      const read = () =>
        sql`select team_id, player_id, role, direction, change_date::text as date from staff_changes order by team_id, role, change_date`;
      assert.equal((await read()).length, 3, "a duplicate input row is stored once; other teams and roles are kept");

      await replaceStaffChanges(sql, [a], "Head Coach", [event(a, p2, "Head Coach", "leave", "2026-03-01")]);
      const rows = await read();
      assert.deepEqual(
        rows.map((r) => [r.team_id, r.player_id, r.role, r.direction, r.date]),
        [
          [a, p1, "Assistant Coach", "join", "2026-01-01"],
          [a, p2, "Head Coach", "leave", "2026-03-01"],
          [b, p2, "Head Coach", "join", "2026-01-01"],
        ],
      );

      await replaceStaffChanges(sql, [a], "Head Coach", []);
      assert.equal((await read()).length, 2, "an empty list clears the team's events of that role");
    } finally {
      await db.cleanup();
    }
  });
});
