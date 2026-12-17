import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coachSubtitle, headCoachAt, type StaffEvent } from "../../../src/game/staff/index.ts";

const join = (playerId: number, date: string): StaffEvent => ({ playerId, direction: "join", date });
const leave = (playerId: number, date: string): StaffEvent => ({ playerId, direction: "leave", date });
const at = (day: string) => new Date(`${day}T16:00:00Z`);

describe("headCoachAt", () => {
  it("returns the single player who joined", () => {
    assert.equal(headCoachAt([join(1, "2026-11-30")], at("2026-12-04")), 1);
  });

  it("returns null without events", () => {
    assert.equal(headCoachAt([], at("2026-12-04")), null);
  });

  it("returns null after the head coach left (vacant)", () => {
    assert.equal(headCoachAt([join(1, "2026-01-10"), leave(1, "2026-06-01")], at("2026-12-04")), null);
  });

  it("applies a Leave before a Join on the same date, whatever the input order", () => {
    const swap = [join(1, "2026-01-10"), join(2, "2026-06-01"), leave(1, "2026-06-01")];
    assert.equal(headCoachAt(swap, at("2026-12-04")), 2);
    assert.equal(headCoachAt([...swap].reverse(), at("2026-12-04")), 2);
  });

  it("returns null when two players hold the post at once", () => {
    assert.equal(headCoachAt([join(1, "2026-01-10"), join(2, "2026-02-10")], at("2026-12-04")), null);
  });

  it("ignores events after the date and includes events on the same calendar day", () => {
    const events = [join(1, "2026-01-10"), leave(1, "2026-06-01"), join(2, "2026-06-01")];
    assert.equal(headCoachAt(events, at("2026-05-31")), 1);
    assert.equal(headCoachAt(events, new Date("2026-06-01T00:00:00Z")), 2);
    assert.equal(headCoachAt(events, at("2026-06-02")), 2);
    assert.equal(headCoachAt(events, at("2026-01-09")), null);
  });

  it("does not mutate its input", () => {
    const events = [join(2, "2026-06-01"), leave(1, "2026-06-01"), join(1, "2026-01-10")];
    const copy = structuredClone(events);
    headCoachAt(events, at("2026-12-04"));
    assert.deepEqual(events, copy);
  });
});

describe("coachSubtitle", () => {
  const staff = [
    { playerId: 1, name: "Duffman" },
    { playerId: 2, name: "Mithy" },
  ];

  it("names the head coach when the roster lists them as a coach, with their player id", () => {
    assert.deepEqual(coachSubtitle(2, staff), { kind: "head", name: "Mithy", playerId: 2 });
  });

  it("falls back to the roster's coaching staff on a mismatch or a vacant post", () => {
    assert.deepEqual(coachSubtitle(99, staff), { kind: "staff", names: ["Duffman", "Mithy"] });
    assert.deepEqual(coachSubtitle(null, staff), { kind: "staff", names: ["Duffman", "Mithy"] });
  });

  it("shows nothing when the roster lists no coaches", () => {
    assert.deepEqual(coachSubtitle(2, []), { kind: "none" });
    assert.deepEqual(coachSubtitle(null, []), { kind: "none" });
  });
});
