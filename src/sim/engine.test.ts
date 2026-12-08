import { describe, expect, it } from "vitest";
import { pointInPolygon } from "../geo/geo";
import { Engine } from "./engine";
import { reportIntervalMs, Simulator, SIM_START, ZONES } from "./simulator";

describe("Simulator", () => {
  it("is deterministic for a seed", () => {
    const a = new Simulator({ seed: 42 }).step(120);
    const b = new Simulator({ seed: 42 }).step(120);
    expect(a).toEqual(b);
    expect(new Simulator({ seed: 43 }).step(120)).not.toEqual(a);
  });

  it("uses the AIS class A reporting intervals by speed", () => {
    expect(reportIntervalMs(0.1)).toBe(180_000);
    expect(reportIntervalMs(10)).toBe(10_000);
    expect(reportIntervalMs(18)).toBe(6_000);
    expect(reportIntervalMs(25)).toBe(2_000);
  });

  it("produces the feed faults the pipeline must survive", () => {
    const sim = new Simulator({ seed: 7, delayRate: 0.2, naRate: 0.05 });
    const reports = sim.step(600);
    const lastSeen = new Map<number, number>();
    let late = 0;
    for (const r of reports) {
      if (r.t < (lastSeen.get(r.mmsi) ?? 0)) late++;
      lastSeen.set(r.mmsi, Math.max(r.t, lastSeen.get(r.mmsi) ?? 0));
    }
    expect(late).toBeGreaterThan(0);
    expect(reports.some((r) => r.sog === 102.3)).toBe(true);
  });
});

describe("Engine (simulated scenario, seed 7)", () => {
  // Run 12 simulated minutes once; assertions below read the log.
  const engine = new Engine({ seed: 7 });
  const snapshots = Array.from({ length: 72 }, () => engine.tick(10));
  const last = snapshots.at(-1)!;
  const raised = last.log.filter((e) => e.type === "raised").map((e) => e.key);

  it("advances simulated time", () => {
    expect(last.t).toBe(SIM_START + 720_000);
  });

  it("builds tracks for the fleet and rejects bad reports without crashing", () => {
    expect(last.tracks.length).toBeGreaterThanOrEqual(20);
    expect(last.counts.accepted).toBeGreaterThan(500);
    expect(last.counts["out-of-order"]).toBeGreaterThan(0);
    expect(last.counts["sog-unavailable"]).toBeGreaterThan(0);
  });

  it("raises the scripted crossing CPA alert before the vessels meet (~9 min)", () => {
    const i = snapshots.findIndex((s) => s.alerts.some((a) => a.key === "cpa:366100001-366100002"));
    expect(i).toBeGreaterThanOrEqual(0);
    // first seen within the 12-minute window, before they meet
    expect((i + 1) * 10).toBeLessThan(9 * 60);
    const peak = snapshots.flatMap((s) => s.alerts).filter((a) => a.key === "cpa:366100001-366100002");
    expect(peak.some((a) => a.severity === "danger")).toBe(true);
  });

  it("flags the tug that enters the restricted area", () => {
    // starts ~0.9 nm south of the zone at 8 kn → inside after ~7 min
    const tug = snapshots.find((s) => s.alerts.some((a) => a.key === "zone:restricted-1:366100003"))!;
    const t = tug.tracks.find((x) => x.mmsi === 366100003)!;
    expect(pointInPolygon(t, ZONES[0]!.ring)).toBe(true);
  });

  it("marks the silent vessel stale, then lost", () => {
    const statuses = snapshots.map((s) => s.tracks.find((t) => t.mmsi === 366100004)?.status);
    const firstStale = statuses.indexOf("stale");
    const firstLost = statuses.indexOf("lost");
    expect(firstStale).toBeGreaterThan(0);
    expect(firstLost).toBeGreaterThan(firstStale);
    expect(raised).toContain("lost:366100004");
  });
});
