import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fixed, markdownTable, percent, signedPercent, thousands } from "../../../src/calibration/scoring/format.ts";

describe("fixed", () => {
  it("formats with the requested decimals", () => {
    assert.equal(fixed(3.14159, 2), "3.14");
    assert.equal(fixed(12, 1), "12.0");
    assert.equal(fixed(12.5, 0), "13");
  });

  it("never prints a negative zero", () => {
    assert.equal(fixed(-0.04, 1), "0.0");
    assert.equal(fixed(-0, 0), "0");
    assert.equal(fixed(-0.06, 1), "-0.1");
  });
});

describe("percent", () => {
  it("formats a rate in [0, 1] as a percentage", () => {
    assert.equal(percent(0.4), "40%");
    assert.equal(percent(0.256, 1), "25.6%");
  });
});

describe("signedPercent", () => {
  it("always shows the sign of a relative deviation", () => {
    assert.equal(signedPercent(0.087), "+8.7%");
    assert.equal(signedPercent(-0.0251), "-2.5%");
    assert.equal(signedPercent(0), "+0.0%");
    assert.equal(signedPercent(-0.0004), "+0.0%");
  });
});

describe("thousands", () => {
  it("groups thousands with a comma and keeps decimals", () => {
    assert.equal(thousands(26046), "26,046");
    assert.equal(thousands(950), "950");
    assert.equal(thousands(1234567.5, 1), "1,234,567.5");
    assert.equal(thousands(-13096), "-13,096");
  });
});

describe("markdownTable", () => {
  it("renders a header, a separator and one line per row", () => {
    const table = markdownTable(["Role", "Mean"], [["Top", "13.7"], ["Bot", "23.5"]]);
    assert.equal(table, ["| Role | Mean |", "|---|---|", "| Top | 13.7 |", "| Bot | 23.5 |"].join("\n"));
  });

  it("right-aligns the columns listed in `numeric`", () => {
    const table = markdownTable(["Role", "Mean"], [["Top", "13.7"]], { numeric: [1] });
    assert.equal(table, ["| Role | Mean |", "|---|---:|", "| Top | 13.7 |"].join("\n"));
  });

  it("rejects a row with the wrong number of cells", () => {
    assert.throws(() => markdownTable(["A", "B"], [["only one"]]), /2 cells/);
  });
});
