import { describe, expect, it } from "vitest";
import { haversineNm } from "../geo/geo";
import { validate, type PositionReport } from "./ais";
import { TrackStore } from "./trackStore";

const T0 = Date.UTC(2026, 11, 8, 16, 0, 0);
const report = (over: Partial<PositionReport> = {}): PositionReport => ({
  mmsi: 366_000_001,
  t: T0,
  lat: 33.7,
  lon: -118.2,
  sog: 10,
  cog: 0,
  ...over,
});

describe("validate", () => {
  it("accepts a normal report", () => {
    expect(validate(report())).toBeNull();
  });
  it.each([
    [{ mmsi: 12345 }, "bad-mmsi"],
    [{ lat: 91 }, "position-unavailable"],
    [{ lon: 181 }, "position-unavailable"],
    [{ lat: 95 }, "position-out-of-range"],
    [{ lon: Number.NaN }, "position-out-of-range"],
    [{ sog: 102.3 }, "sog-unavailable"],
    [{ sog: -1 }, "sog-unavailable"],
    [{ cog: 360 }, "cog-unavailable"],
  ] as const)("rejects %o as %s", (over, reason) => {
    expect(validate(report(over))).toBe(reason);
  });
});

describe("TrackStore.ingest", () => {
  it("creates a track and appends history", () => {
    const s = new TrackStore();
    expect(s.ingest(report({ name: "PACIFIC DAWN" }))).toBe("accepted");
    expect(s.ingest(report({ t: T0 + 10_000, lat: 33.7005 }))).toBe("accepted");
    const t = s.tracks.get(366_000_001)!;
    expect(t.name).toBe("PACIFIC DAWN");
    expect(t.history).toHaveLength(2);
    expect(t.lat).toBe(33.7005);
  });

  it("drops a late report instead of moving the track backwards", () => {
    const s = new TrackStore();
    s.ingest(report({ t: T0 + 20_000, lat: 33.701 }));
    expect(s.ingest(report({ t: T0 + 10_000, lat: 33.7005 }))).toBe("out-of-order");
    expect(s.tracks.get(366_000_001)!.lat).toBe(33.701);
    expect(s.counts["out-of-order"]).toBe(1);
  });

  it("rejects duplicates and implausible jumps", () => {
    const s = new TrackStore();
    s.ingest(report());
    expect(s.ingest(report())).toBe("duplicate");
    // 0.1° of latitude (6 nm) in 10 s is ~2160 kn.
    expect(s.ingest(report({ t: T0 + 10_000, lat: 33.8 }))).toBe("implausible-jump");
    expect(s.tracks.get(366_000_001)!.lat).toBe(33.7);
  });

  it("counts invalid reports by reason and never creates a track from them", () => {
    const s = new TrackStore();
    expect(s.ingest(report({ sog: 102.3 }))).toBe("sog-unavailable");
    expect(s.tracks.size).toBe(0);
    expect(s.counts["sog-unavailable"]).toBe(1);
  });

  it("caps history at historySize, keeping the newest", () => {
    const s = new TrackStore({ historySize: 3 });
    for (let i = 0; i < 5; i++) s.ingest(report({ t: T0 + i * 10_000, lat: 33.7 + i * 0.0001 }));
    const h = s.tracks.get(366_000_001)!.history;
    expect(h).toHaveLength(3);
    expect(h[0]!.t).toBe(T0 + 20_000);
    expect(h[2]!.t).toBe(T0 + 40_000);
  });
});

describe("status, estimate, prune", () => {
  it("moves live → stale → lost with age", () => {
    const s = new TrackStore();
    s.ingest(report());
    const t = s.tracks.get(366_000_001)!;
    expect(s.status(t, T0 + 29_999)).toBe("live");
    expect(s.status(t, T0 + 30_000)).toBe("stale");
    expect(s.status(t, T0 + 180_000)).toBe("lost");
  });

  it("scales stale/lost to the AIS reporting interval: anchored ships report every 3 min", () => {
    const s = new TrackStore();
    s.ingest(report({ sog: 0.1 }));
    const t = s.tracks.get(366_000_001)!;
    expect(s.status(t, T0 + 150_000)).toBe("live"); // a moving ship would be stale
    expect(s.status(t, T0 + 270_000)).toBe("stale");
    expect(s.status(t, T0 + 540_000)).toBe("lost");
  });

  it("dead-reckons from the last fix and stops extrapolating after the cap", () => {
    const s = new TrackStore({ maxExtrapolationMs: 60_000 });
    s.ingest(report({ sog: 12 }));
    const t = s.tracks.get(366_000_001)!;
    // 12 kn for 30 s = 0.1 nm
    expect(haversineNm(t, s.estimate(t, T0 + 30_000))).toBeCloseTo(0.1, 6);
    // capped at 60 s = 0.2 nm, even 10 minutes later
    expect(haversineNm(t, s.estimate(t, T0 + 600_000))).toBeCloseTo(0.2, 6);
  });

  it("drops tracks after dropAfterMs", () => {
    const s = new TrackStore({ dropAfterMs: 100_000 });
    s.ingest(report());
    s.ingest(report({ mmsi: 366_000_002, t: T0 + 50_000 }));
    // lost at 180 s, dropped 100 s later
    expect(s.prune(T0 + 279_999)).toEqual([]);
    expect(s.prune(T0 + 280_000)).toEqual([366_000_001]);
    expect([...s.tracks.keys()]).toEqual([366_000_002]);
  });
});
