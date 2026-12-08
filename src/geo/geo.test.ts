import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bearingDeg, cpa, deadReckon, haversineNm, normalizeDeg, pointInPolygon, toLocalNm } from "./geo";

const harbor = { lat: 33.7, lon: -118.2 };

describe("haversineNm", () => {
  it("one minute of latitude is about one nautical mile", () => {
    const d = haversineNm({ lat: 33, lon: -118 }, { lat: 33 + 1 / 60, lon: -118 });
    expect(d).toBeCloseTo(1.0, 2);
  });

  it("is zero for the same point and symmetric", () => {
    const b = { lat: 33.65, lon: -118.1 };
    expect(haversineNm(harbor, harbor)).toBe(0);
    expect(haversineNm(harbor, b)).toBeCloseTo(haversineNm(b, harbor), 12);
  });
});

describe("bearingDeg", () => {
  it("points north, east, south and west", () => {
    expect(bearingDeg(harbor, { lat: 33.8, lon: -118.2 })).toBeCloseTo(0, 6);
    expect(bearingDeg(harbor, { lat: 33.7, lon: -118.1 })).toBeCloseTo(90, 1);
    expect(bearingDeg(harbor, { lat: 33.6, lon: -118.2 })).toBeCloseTo(180, 6);
    expect(bearingDeg(harbor, { lat: 33.7, lon: -118.3 })).toBeCloseTo(270, 1);
  });

  it("normalizes negative angles", () => {
    expect(normalizeDeg(-90)).toBe(270);
    expect(normalizeDeg(720)).toBe(0);
  });
});

describe("deadReckon", () => {
  it("10 knots due north for an hour moves 10 nm north", () => {
    const p = deadReckon(harbor, 10, 0, 3600);
    expect(haversineNm(harbor, p)).toBeCloseTo(10, 6);
    expect(p.lon).toBeCloseTo(harbor.lon, 9);
    expect(p.lat).toBeGreaterThan(harbor.lat);
  });

  it("property: distance travelled equals speed × time and bearing equals course", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.5, max: 40, noNaN: true }),
        fc.double({ min: 0, max: 359.9, noNaN: true }),
        fc.integer({ min: 1, max: 3600 }),
        (sog, cog, s) => {
          const p = deadReckon(harbor, sog, cog, s);
          expect(haversineNm(harbor, p)).toBeCloseTo((sog * s) / 3600, 6);
          const diff = Math.abs(((bearingDeg(harbor, p) - cog + 540) % 360) - 180);
          expect(diff).toBeLessThan(0.01);
        },
      ),
    );
  });
});

describe("toLocalNm", () => {
  it("agrees with haversine within 0.1% at harbor scale", () => {
    const b = { lat: 33.62, lon: -118.05 };
    const { x, y } = toLocalNm(harbor, b);
    expect(Math.hypot(x, y) / haversineNm(harbor, b)).toBeCloseTo(1, 3);
  });
});

describe("cpa", () => {
  it("head-on: CPA ~0 at range / closing speed", () => {
    // b is 6 nm due north; each makes 10 kn toward the other → 6 nm / 20 kn = 18 min
    const a = { ...harbor, sog: 10, cog: 0 };
    const b = { ...deadReckon(harbor, 6, 0, 3600), sog: 10, cog: 180 };
    const r = cpa(a, b);
    expect(r.rangeNm).toBeCloseTo(6, 2);
    expect(r.dcpaNm).toBeLessThan(0.01);
    expect(r.tcpaMin).toBeCloseTo(18, 1);
  });

  it("crossing: b passes 1 nm ahead of a", () => {
    // a heads north at 10 kn. b starts 5 nm north + 5 nm east heading west at 10 kn.
    // After 30 min a is 5 nm north, b is at x=0 → they'd meet; shift b 1 nm further north.
    const a = { ...harbor, sog: 10, cog: 0 };
    const start = deadReckon(deadReckon(harbor, 6, 0, 3600), 5, 90, 3600);
    const b = { ...start, sog: 10, cog: 270 };
    const r = cpa(a, b);
    expect(r.tcpaMin).toBeGreaterThan(25);
    expect(r.tcpaMin).toBeLessThan(40);
    expect(r.dcpaNm).toBeGreaterThan(0.5);
    expect(r.dcpaNm).toBeLessThan(0.8);
  });

  it("same velocity: range never changes, tcpa 0", () => {
    const a = { ...harbor, sog: 12, cog: 45 };
    const b = { lat: 33.71, lon: -118.21, sog: 12, cog: 45 };
    const r = cpa(a, b);
    expect(r.tcpaMin).toBe(0);
    expect(r.dcpaNm).toBeCloseTo(r.rangeNm, 12);
  });

  it("opening vessels have negative tcpa and dcpa equal to current range", () => {
    const a = { ...harbor, sog: 10, cog: 180 };
    const b = { ...deadReckon(harbor, 2, 0, 3600), sog: 10, cog: 0 };
    const r = cpa(a, b);
    expect(r.tcpaMin).toBeLessThan(0);
    expect(r.dcpaNm).toBeCloseTo(r.rangeNm, 12);
  });

  it("property: symmetric in a and b", () => {
    const vessel = fc.record({
      lat: fc.double({ min: 33.55, max: 33.8, noNaN: true }),
      lon: fc.double({ min: -118.35, max: -118.0, noNaN: true }),
      sog: fc.double({ min: 0, max: 30, noNaN: true }),
      cog: fc.double({ min: 0, max: 359.9, noNaN: true }),
    });
    fc.assert(
      fc.property(vessel, vessel, (a, b) => {
        const ab = cpa(a, b);
        const ba = cpa(b, a);
        expect(ab.dcpaNm).toBeCloseTo(ba.dcpaNm, 3);
        expect(ab.tcpaMin).toBeCloseTo(ba.tcpaMin, 2);
        expect(ab.dcpaNm).toBeLessThanOrEqual(ab.rangeNm + 1e-9);
      }),
    );
  });
});

describe("pointInPolygon", () => {
  const square = [
    { lat: 33.6, lon: -118.3 },
    { lat: 33.6, lon: -118.2 },
    { lat: 33.7, lon: -118.2 },
    { lat: 33.7, lon: -118.3 },
  ];
  it("inside, outside, and a concave notch", () => {
    expect(pointInPolygon({ lat: 33.65, lon: -118.25 }, square)).toBe(true);
    expect(pointInPolygon({ lat: 33.75, lon: -118.25 }, square)).toBe(false);
    const ell = [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 2 },
      { lat: 1, lon: 2 },
      { lat: 1, lon: 1 },
      { lat: 2, lon: 1 },
      { lat: 2, lon: 0 },
    ];
    expect(pointInPolygon({ lat: 1.5, lon: 1.5 }, ell)).toBe(false);
    expect(pointInPolygon({ lat: 1.5, lon: 0.5 }, ell)).toBe(true);
  });
});
