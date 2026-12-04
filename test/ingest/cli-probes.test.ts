import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCliArgs } from "../../src/ingest/cli.ts";

describe("S5 CLI argument probes", () => {
  it("rejects a repeated --season instead of silently keeping the last", () => {
    assert.throws(() => parseCliArgs(["--competition", "les", "--season", "2025", "--season", "2026"]));
  });
  it("rejects a repeated --competition instead of silently keeping the last", () => {
    assert.throws(() => parseCliArgs(["--competition", "lec", "--competition", "les", "--season", "2026"]));
  });
  it("rejects positionals and a missing option value", () => {
    assert.throws(() => parseCliArgs(["--competition", "les", "--season", "2026", "extra"]));
    assert.throws(() => parseCliArgs(["--competition", "--season", "2026"]));
  });
});
