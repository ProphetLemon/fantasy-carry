import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatSummary, parseCliArgs } from "../../src/ingest/cli.ts";

describe("parseCliArgs", () => {
  it("parses competition and season", () => {
    assert.deepEqual(parseCliArgs(["--competition", "les", "--season", "2026"]), {
      competitionSlug: "les",
      season: 2026,
    });
  });

  it("lower-cases the competition slug", () => {
    assert.equal(parseCliArgs(["--competition", "LEC", "--season", "2026"]).competitionSlug, "lec");
  });

  it("requires both arguments", () => {
    assert.throws(() => parseCliArgs(["--season", "2026"]), /--competition is required/);
    assert.throws(() => parseCliArgs(["--competition", "les"]), /--season is required/);
  });

  it("rejects a season that is not a four-digit year", () => {
    assert.throws(() => parseCliArgs(["--competition", "les", "--season", "abc"]), /--season must be a year/);
    assert.throws(() => parseCliArgs(["--competition", "les", "--season", "26"]), /--season must be a year/);
  });

  it("rejects unknown options", () => {
    assert.throws(() => parseCliArgs(["--competition", "les", "--season", "2026", "--bogus"]));
  });
});

describe("formatSummary", () => {
  it("lists every count on its own line", () => {
    const text = formatSummary({ tournaments: 2, matches: 3, games: 4, playerGameStats: 40, rosterEntries: 21 });
    assert.match(text, /tournaments: 2/);
    assert.match(text, /playerGameStats: 40/);
    assert.equal(text.split("\n").length, 5);
  });
});
