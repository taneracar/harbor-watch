import { describe, expect, it } from "vitest";
import { deadReckon } from "../geo/geo";
import type { PositionReport } from "./ais";
import { AlertEngine, type Zone } from "./alerts";
import { TrackStore } from "./trackStore";

const T0 = Date.UTC(2026, 11, 8, 16, 0, 0);
const origin = { lat: 33.7, lon: -118.2 };
const rep = (mmsi: number, p: { lat: number; lon: number }, sog: number, cog: number, t = T0): PositionReport => ({
  mmsi,
  t,
  ...p,
  sog,
  cog,
  name: `V${mmsi % 100}`,
});

const A = 366_000_001;
const B = 366_000_002;

/** a heading north, b `offsetNm` east of a's track, `aheadNm` north, heading west. */
function crossing(store: TrackStore, aheadNm: number, offsetNm: number, t = T0) {
  store.ingest(rep(A, origin, 10, 0, t));
  const start = deadReckon(deadReckon(origin, aheadNm, 0, 3600), offsetNm, 90, 3600);
  store.ingest(rep(B, start, 10, 270, t));
}

describe("CPA alerts", () => {
  it("raises a warning for a crossing that meets in ~9 min", () => {
    const s = new TrackStore();
    crossing(s, 1.5, 1.5);
    const r = new AlertEngine([]).evaluate(s, T0);
    expect(r.active[0]).toMatchObject({ kind: "cpa", severity: "warning" });
    expect(r.active[0]!.tcpaMin).toBeCloseTo(9, 0);
  });

  it("raises a danger alert for a near-collision inside 6 min, with one 'raised' event", () => {
    const s = new TrackStore();
    crossing(s, 0.8, 0.8); // meet in ~4.8 min
    const e = new AlertEngine([]);
    const r = e.evaluate(s, T0);
    expect(r.active).toHaveLength(1);
    expect(r.active[0]).toMatchObject({ kind: "cpa", severity: "danger", mmsis: [A, B] });
    expect(r.active[0]!.tcpaMin).toBeCloseTo(4.8, 0);
    expect(r.events.filter((x) => x.type === "raised")).toHaveLength(1);
    // Re-evaluating doesn't raise again and keeps `since`.
    const r2 = e.evaluate(s, T0 + 1000);
    expect(r2.events).toHaveLength(0);
    expect(r2.active[0]!.since).toBe(T0);
  });

  it("does not alert when the CPA is too far in the future", () => {
    const s = new TrackStore();
    crossing(s, 3, 3); // meet in 18 min > 12 min window
    expect(new AlertEngine([]).evaluate(s, T0).active).toHaveLength(0);
  });

  it("does not alert for a safe passing distance", () => {
    const s = new TrackStore();
    crossing(s, 2.5, 1.5); // passes ~0.7 nm ahead
    expect(new AlertEngine([]).evaluate(s, T0).active).toHaveLength(0);
  });

  it("ignores two anchored vessels next to each other", () => {
    const s = new TrackStore();
    s.ingest(rep(A, origin, 0.1, 0));
    s.ingest(rep(B, deadReckon(origin, 0.1, 90, 3600), 0.2, 180));
    expect(new AlertEngine([]).evaluate(s, T0).active).toHaveLength(0);
  });

  it("hysteresis: an active alert holds between warnNm and clearNm, then clears", () => {
    const e = new AlertEngine([], { warnNm: 0.5, clearNm: 0.6 });
    const s1 = new TrackStore();
    crossing(s1, 1.5, 1.5); // dcpa ~0
    e.evaluate(s1, T0);
    // Same pair, now passing at ~0.55 nm: wouldn't raise, but holds.
    const s2 = new TrackStore();
    crossing(s2, 2.28, 1.5, T0 + 1000);
    const held = e.evaluate(s2, T0 + 1000);
    expect(held.active).toHaveLength(1);
    expect(held.active[0]!.dcpaNm).toBeGreaterThan(0.5);
    expect(held.active[0]!.dcpaNm).toBeLessThan(0.6);
    // Now passing at ~0.7 nm: clears with one event.
    const s3 = new TrackStore();
    crossing(s3, 2.5, 1.5, T0 + 2000);
    const cleared = e.evaluate(s3, T0 + 2000);
    expect(cleared.active).toHaveLength(0);
    expect(cleared.events.map((x) => x.type)).toEqual(["cleared"]);
  });

  it("uses dead-reckoned positions, so the alert tracks ageing fixes", () => {
    const s = new TrackStore();
    crossing(s, 1.5, 1.5);
    const e = new AlertEngine([]);
    const later = e.evaluate(s, T0 + 2 * 60_000).active[0]!;
    expect(later.tcpaMin).toBeCloseTo(7, 0);
    // After lostAfterMs (3 min) both are lost: no extrapolated CPA, just lost alerts.
    const lost = e.evaluate(s, T0 + 4 * 60_000).active;
    expect(lost.map((a) => a.kind)).toEqual(["lost", "lost"]);
  });
});

describe("zones and lost tracks", () => {
  const box = (id: string, kind: Zone["kind"]): Zone => ({
    id,
    name: id.toUpperCase(),
    kind,
    ring: [
      { lat: 33.69, lon: -118.21 },
      { lat: 33.69, lon: -118.19 },
      { lat: 33.71, lon: -118.19 },
      { lat: 33.71, lon: -118.21 },
    ],
  });

  it("restricted zone: alert while inside, enter/exit events once", () => {
    const e = new AlertEngine([box("r1", "restricted")]);
    const s = new TrackStore();
    s.ingest(rep(A, origin, 0, 0));
    const r1 = e.evaluate(s, T0);
    expect(r1.active.map((a) => a.key)).toEqual([`zone:r1:${A}`]);
    expect(r1.events.map((x) => x.type).sort()).toEqual(["raised", "zone-enter"]);
    expect(e.evaluate(s, T0 + 1000).events).toHaveLength(0);
    s.ingest(rep(A, { lat: 33.75, lon: -118.2 }, 0, 0, T0 + 2000 * 1000));
    const r3 = e.evaluate(s, T0 + 2000 * 1000 + 1);
    expect(r3.events.map((x) => x.type).sort()).toEqual(["cleared", "zone-exit"]);
  });

  it("watch zone: events only, no alert", () => {
    const e = new AlertEngine([box("w1", "watch")]);
    const s = new TrackStore();
    s.ingest(rep(A, origin, 0, 0));
    const r = e.evaluate(s, T0);
    expect(r.active).toHaveLength(0);
    expect(r.events.map((x) => x.type)).toEqual(["zone-enter"]);
  });

  it("lost track raises an info alert and is not reported as leaving a zone", () => {
    const e = new AlertEngine([box("w1", "watch")]);
    const s = new TrackStore();
    s.ingest(rep(A, origin, 0, 0));
    e.evaluate(s, T0);
    const r = e.evaluate(s, T0 + 600_000); // anchored: lost after 3 × 180 s
    expect(r.active).toEqual([expect.objectContaining({ kind: "lost", severity: "info" })]);
    expect(r.events.map((x) => x.type)).toEqual(["raised"]);
  });

  it("sorts danger before warning before info", () => {
    const e = new AlertEngine([box("r1", "restricted")]);
    const s = new TrackStore();
    crossing(s, 0.8, 0.8); // danger CPA; A is inside r1 (warning)
    s.ingest(rep(366_000_009, { lat: 33.5, lon: -118.5 }, 0, 0, T0 - 600_000)); // anchored, lost after 540 s
    const kinds = e.evaluate(s, T0).active.map((a) => a.severity);
    expect(kinds).toEqual(["danger", "warning", "info"]);
  });
});
