import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mapGame,
  mapMatch,
  mapPlayerStat,
  mapRosterEntries,
  mapTournament,
  parseDate,
  parseInteger,
  parseTeamName,
  parseUtcDate,
} from "../../src/ingest/mapping.ts";

describe("scalar parsing", () => {
  it("parses integers and maps empty or non-numeric values to null", () => {
    assert.equal(parseInteger("12"), 12);
    assert.equal(parseInteger("0"), 0);
    assert.equal(parseInteger(""), null);
    assert.equal(parseInteger("abc"), null);
    assert.equal(parseInteger("1.5"), null);
  });

  it("treats DateTime_UTC as UTC", () => {
    assert.equal(parseUtcDate("2026-04-08 15:16:00")?.toISOString(), "2026-04-08T15:16:00.000Z");
    assert.equal(parseUtcDate(""), null);
    assert.equal(parseUtcDate("soon"), null);
  });

  it("keeps calendar dates only when they are complete YYYY-MM-DD", () => {
    assert.equal(parseDate("2026-04-08"), "2026-04-08");
    assert.equal(parseDate(""), null);
    assert.equal(parseDate("2026-04"), null);
  });

  it("maps empty and TBD team names to null", () => {
    assert.equal(parseTeamName("G2 Esports"), "G2 Esports");
    assert.equal(parseTeamName(""), null);
    assert.equal(parseTeamName("TBD"), null);
    assert.equal(parseTeamName(" tbd "), null);
  });
});

describe("mapTournament", () => {
  it("maps name, season and dates", () => {
    assert.deepEqual(
      mapTournament(
        { OverviewPage: "LES/2026 Season/Spring Split", Name: "LES 2026 Spring", DateStart: "2026-04-08", Date: "" },
        "les",
        2026,
      ),
      {
        competitionSlug: "les",
        overviewPage: "LES/2026 Season/Spring Split",
        name: "LES 2026 Spring",
        season: 2026,
        startDate: "2026-04-08",
        endDate: null,
      },
    );
  });
});

describe("mapMatch", () => {
  const row = {
    MatchId: "M1",
    Team1: "A",
    Team2: "TBD",
    Team1Score: "2",
    Team2Score: "",
    Winner: "1",
    BestOf: "3",
    DateTime_UTC: "2026-04-08 15:00:00",
    Tab: "Week 1",
  };

  it("parses scores, winner, best-of, date and week", () => {
    assert.deepEqual(mapMatch(row), {
      leaguepediaMatchId: "M1",
      team1Name: "A",
      team2Name: null,
      team1Score: 2,
      team2Score: null,
      winner: 1,
      bestOf: 3,
      scheduledAt: new Date("2026-04-08T15:00:00Z"),
      weekLabel: "Week 1",
    });
  });

  it("maps an unplayed match to nulls and rejects a missing id", () => {
    const unplayed = mapMatch({ ...row, Winner: "", BestOf: "", DateTime_UTC: "", Tab: "" });
    assert.equal(unplayed?.winner, null);
    assert.equal(unplayed?.bestOf, null);
    assert.equal(unplayed?.scheduledAt, null);
    assert.equal(unplayed?.weekLabel, null);
    assert.equal(mapMatch({ ...row, MatchId: "" }), null);
  });
});

describe("mapGame", () => {
  const row = {
    GameId: "G1",
    MatchId: "M1",
    N_GameInMatch: "2",
    DateTime_UTC: "2026-04-08 15:16:00",
    Team1: "A",
    Team2: "B",
    Winner: "2",
    Gamelength_Number: "25.083333333333",
    Patch: "26.07",
    Team1Kills: "1",
    Team1Towers: "0",
    Team1Dragons: "",
    Team1Barons: "0",
    Team1RiftHeralds: "0",
    Team1Inhibitors: "0",
    Team1VoidGrubs: "3",
    Team2Kills: "20",
    Team2Towers: "11",
    Team2Dragons: "4",
    Team2Barons: "1",
    Team2RiftHeralds: "2",
    Team2Inhibitors: "3",
    Team2VoidGrubs: "0",
  };

  it("rounds the duration to whole seconds and parses both teams' objectives", () => {
    const game = mapGame(row);
    assert.equal(game?.durationSeconds, 1505); // 25.0833… min × 60 = 1504.99…
    assert.equal(game?.winnerSide, 2);
    assert.equal(game?.gameNumber, 2);
    assert.equal(game?.patch, "26.07");
    assert.deepEqual(game?.playedAt, new Date("2026-04-08T15:16:00Z"));
    assert.deepEqual(game?.teams[0], {
      side: 1,
      teamName: "A",
      kills: 1,
      towers: 0,
      dragons: null,
      barons: 0,
      riftHeralds: 0,
      inhibitors: 0,
      voidGrubs: 3,
    });
    assert.deepEqual(game?.teams[1], {
      side: 2,
      teamName: "B",
      kills: 20,
      towers: 11,
      dragons: 4,
      barons: 1,
      riftHeralds: 2,
      inhibitors: 3,
      voidGrubs: 0,
    });
  });

  it("maps unknown length, winner and patch to null", () => {
    const game = mapGame({ ...row, Gamelength_Number: "", Winner: "", Patch: "" });
    assert.equal(game?.durationSeconds, null);
    assert.equal(game?.winnerSide, null);
    assert.equal(game?.patch, null);
  });

  it("rejects games without ids, a game number, or both teams", () => {
    assert.equal(mapGame({ ...row, GameId: "" }), null);
    assert.equal(mapGame({ ...row, N_GameInMatch: "" }), null);
    assert.equal(mapGame({ ...row, Team2: "TBD" }), null);
  });
});

describe("mapPlayerStat", () => {
  const row = {
    GameId: "G1",
    Link: "ANDARIEL",
    Name: "ANDARIEL",
    Team: "UCAM Esports",
    Role: "Bot",
    Champion: "Jhin",
    PlayerWin: "Yes",
    Side: "2",
    Kills: "3",
    Deaths: "0",
    Assists: "10",
    CS: "268",
    Gold: "14066",
    VisionScore: "",
    DamageToChampions: "15482",
  };

  it("parses a player line", () => {
    assert.deepEqual(mapPlayerStat(row), {
      ok: true,
      value: {
        gameId: "G1",
        link: "ANDARIEL",
        name: "ANDARIEL",
        teamName: "UCAM Esports",
        side: 2,
        role: "Bot",
        champion: "Jhin",
        won: true,
        kills: 3,
        deaths: 0,
        assists: 10,
        cs: 268,
        gold: 14066,
        visionScore: null,
        damageToChampions: 15482,
      },
    });
  });

  it("maps PlayerWin No to false", () => {
    const result = mapPlayerStat({ ...row, PlayerWin: "No" });
    assert.equal(result.ok && result.value.won, false);
  });

  it("skips non-player roles, missing links and unknown results with a reason", () => {
    for (const bad of [{ Role: "Coach" }, { Role: "" }, { Link: "" }, { PlayerWin: "" }, { Champion: "" }]) {
      const result = mapPlayerStat({ ...row, ...bad });
      assert.equal(result.ok, false, JSON.stringify(bad));
      assert.match(result.ok ? "" : result.reason, /\S/);
    }
  });
});

describe("mapRosterEntries", () => {
  const row = { Team: "Barça eSports", Link: "KoIdo", Player: "KoIdo", Role: "Jungle" };

  it("maps a player and a coach", () => {
    assert.deepEqual(mapRosterEntries(row), {
      entries: [{ teamName: "Barça eSports", link: "KoIdo", name: "KoIdo", role: "Jungle" }],
      skipped: [],
    });
    assert.equal(mapRosterEntries({ ...row, Role: "Coach" }).entries[0].role, "Coach");
  });

  it("expands a combined role such as 'Coach,Support'", () => {
    const { entries, skipped } = mapRosterEntries({ ...row, Role: "Coach,Support" });
    assert.deepEqual(
      entries.map((e) => e.role),
      ["Coach", "Support"],
    );
    assert.deepEqual(skipped, []);
  });

  it("skips unknown roles with a reason and keeps the valid ones", () => {
    const { entries, skipped } = mapRosterEntries({ ...row, Role: "Substitute,Top" });
    assert.deepEqual(
      entries.map((e) => e.role),
      ["Top"],
    );
    assert.equal(skipped.length, 1);
    assert.match(skipped[0], /Substitute/);
  });

  it("skips rows without a link or team", () => {
    assert.equal(mapRosterEntries({ ...row, Link: "" }).entries.length, 0);
    assert.equal(mapRosterEntries({ ...row, Link: "" }).skipped.length, 1);
    assert.equal(mapRosterEntries({ ...row, Team: "TBD" }).entries.length, 0);
    assert.equal(mapRosterEntries({ ...row, Team: "TBD" }).skipped.length, 1);
  });
});
