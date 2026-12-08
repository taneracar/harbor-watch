// SYNTHETIC traffic. Nothing here is real AIS data: names, MMSIs, routes and
// zones are invented. The simulator exists so the pipeline can be exercised
// offline and deterministically, including the ugly parts of a real feed:
// dropped reports, late (out-of-order) reports, "not available" values,
// GPS noise and a transmitter that goes silent.

import type { PositionReport } from "../core/ais";
import { reportIntervalMs, SOG_NA } from "../core/ais";
import type { Zone } from "../core/alerts";
import { bearingDeg, deadReckon, haversineNm, normalizeDeg, type LatLon } from "../geo/geo";

export const SIM_START = Date.UTC(2026, 11, 8, 16, 0, 0);

/** Bounding box of the (synthetic) picture, roughly San Pedro Bay. */
export const AREA = { south: 33.58, north: 33.76, west: -118.34, east: -118.02 };

/** Illustrative zones, NOT charted areas. */
export const ZONES: Zone[] = [
  {
    id: "restricted-1",
    name: "Restricted area R-1 (illustrative)",
    kind: "restricted",
    ring: [
      { lat: 33.70, lon: -118.12 },
      { lat: 33.70, lon: -118.08 },
      { lat: 33.725, lon: -118.08 },
      { lat: 33.725, lon: -118.12 },
    ],
  },
  {
    id: "anchorage-a",
    name: "Anchorage A (illustrative)",
    kind: "watch",
    ring: [
      { lat: 33.62, lon: -118.24 },
      { lat: 33.62, lon: -118.16 },
      { lat: 33.66, lon: -118.15 },
      { lat: 33.67, lon: -118.23 },
    ],
  },
];

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Vessel {
  mmsi: number;
  name: string;
  pos: LatLon;
  sog: number;
  cog: number;
  route: LatLon[];
  leg: number;
  cruiseKn: number;
  nextReportAt: number;
  /** Stop transmitting at this sim time (ms). */
  silentAfter?: number;
}

export interface SimOptions {
  seed: number;
  vessels: number;
  dropRate: number;
  delayRate: number;
  naRate: number;
  /** GPS noise standard deviation, metres. */
  noiseM: number;
}

export const DEFAULT_SIM: SimOptions = { seed: 7, vessels: 22, dropRate: 0.04, delayRate: 0.03, naRate: 0.01, noiseM: 8 };

const NAMES = [
  "CORAL MERIDIAN", "NORTHERN TALLY", "SEA LANTERN", "PELICAN STAR", "IRON TIDE", "GULL POINT",
  "BLUE HARROW", "MARLIN GATE", "SILVER WAKE", "CAPE ORCHID", "HARBOR KESTREL", "DRIFT ANCHOR",
  "OCEAN PARCEL", "WESTERLY JUNE", "TERN RUNNER", "SALT CEDAR", "KELP FALCON", "BRASS COMPASS",
  "LONG SWELL", "QUIET OTTER", "RIP CURRENT", "DUNE SPARROW", "AMBER HAWSER", "FOG BELL",
];

export { reportIntervalMs };

export class Simulator {
  now = SIM_START;
  private rand: () => number;
  private vessels: Vessel[] = [];
  private delayed: PositionReport[] = [];
  readonly opts: SimOptions;

  constructor(opts: Partial<SimOptions> = {}) {
    this.opts = { ...DEFAULT_SIM, ...opts };
    this.rand = mulberry32(this.opts.seed);
    this.spawnScripted();
    for (let i = this.vessels.length; i < this.opts.vessels; i++) this.spawnRandom(i);
  }

  private randomPoint(): LatLon {
    return {
      lat: AREA.south + this.rand() * (AREA.north - AREA.south),
      lon: AREA.west + this.rand() * (AREA.east - AREA.west),
    };
  }

  private add(v: Omit<Vessel, "leg" | "nextReportAt" | "sog" | "cog"> & { cog?: number }) {
    const cog = v.cog ?? (v.route.length ? bearingDeg(v.pos, v.route[0]!) : 0);
    this.vessels.push({ ...v, leg: 0, sog: v.cruiseKn, cog, nextReportAt: this.now + Math.floor(this.rand() * 3000) });
  }

  /** Deterministic situations the demo and tests rely on. */
  private spawnScripted() {
    // A crossing pair that closes to near-zero CPA ~9 minutes in.
    const meet = { lat: 33.69, lon: -118.20 };
    this.add({ mmsi: 366_100_001, name: NAMES[0]!, pos: deadReckon(meet, 12, 180, 9 * 60), cruiseKn: 12, route: [deadReckon(meet, 12, 0, 3600)] });
    this.add({ mmsi: 366_100_002, name: NAMES[1]!, pos: deadReckon(meet, 10, 90, 9 * 60), cruiseKn: 10, route: [deadReckon(meet, 10, 270, 3600)] });
    // A tug heading into the restricted area.
    this.add({ mmsi: 366_100_003, name: NAMES[2]!, pos: { lat: 33.685, lon: -118.10 }, cruiseKn: 8, route: [{ lat: 33.715, lon: -118.10 }, { lat: 33.76, lon: -118.10 }] });
    // A vessel whose transmitter goes silent after 2 minutes (→ stale → lost).
    this.add({ mmsi: 366_100_004, name: NAMES[3]!, pos: { lat: 33.62, lon: -118.30 }, cruiseKn: 9, route: [{ lat: 33.62, lon: -118.05 }], silentAfter: SIM_START + 120_000 });
  }

  private spawnRandom(i: number) {
    const anchored = this.rand() < 0.25;
    const mmsi = 367_000_000 + Math.floor(this.rand() * 900_000) + i;
    const pos = anchored
      ? { lat: 33.625 + this.rand() * 0.03, lon: -118.225 + this.rand() * 0.06 } // inside Anchorage A
      : this.randomPoint();
    const route = anchored ? [] : [this.randomPoint(), this.randomPoint(), this.randomPoint()];
    const cruiseKn = anchored ? 0 : 6 + this.rand() * 14;
    this.add({ mmsi, name: NAMES[i % NAMES.length]!, pos, cruiseKn, route, cog: anchored ? Math.floor(this.rand() * 360) : undefined });
  }

  /** Advance the truth by `seconds` and return the reports a receiver would get. */
  step(seconds: number): PositionReport[] {
    const out: PositionReport[] = [];
    for (let s = 0; s < seconds; s++) {
      this.now += 1000;
      for (const v of this.vessels) {
        this.move(v);
        if (this.now >= v.nextReportAt) {
          v.nextReportAt = this.now + reportIntervalMs(v.sog);
          if (v.silentAfter !== undefined && this.now > v.silentAfter) continue;
          this.emit(v, out);
        }
      }
      // Release late reports whose delay has passed.
      const due = this.delayed.filter((r) => (r as PositionReport & { releaseAt: number }).releaseAt <= this.now);
      if (due.length) {
        this.delayed = this.delayed.filter((r) => !due.includes(r));
        for (const r of due) {
          const { releaseAt: _drop, ...clean } = r as PositionReport & { releaseAt: number };
          out.push(clean);
        }
      }
    }
    return out;
  }

  private move(v: Vessel) {
    if (v.cruiseKn === 0 || v.route.length === 0) {
      v.sog = 0.1; // swinging at anchor
      return;
    }
    const target = v.route[v.leg % v.route.length]!;
    if (haversineNm(v.pos, target) < 0.15) v.leg++;
    const want = bearingDeg(v.pos, v.route[v.leg % v.route.length]!);
    // Turn at most 2°/s toward the wanted course.
    const diff = ((want - v.cog + 540) % 360) - 180;
    v.cog = normalizeDeg(v.cog + Math.max(-2, Math.min(2, diff)));
    v.sog = v.cruiseKn;
    v.pos = deadReckon(v.pos, v.sog, v.cog, 1);
  }

  private gauss(): number {
    // Box–Muller
    const u = Math.max(this.rand(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rand());
  }

  private emit(v: Vessel, out: PositionReport[]) {
    const roll = this.rand();
    if (roll < this.opts.dropRate) return;
    const noisy = deadReckon(deadReckon(v.pos, (this.gauss() * this.opts.noiseM * 3600) / 1852, 0, 1), (this.gauss() * this.opts.noiseM * 3600) / 1852, 90, 1);
    const r: PositionReport = {
      mmsi: v.mmsi,
      t: this.now,
      lat: noisy.lat,
      lon: noisy.lon,
      sog: this.rand() < this.opts.naRate ? SOG_NA : Math.round(v.sog * 10) / 10,
      cog: Math.round(v.cog * 10) / 10 % 360,
      name: v.name,
    };
    if (roll < this.opts.dropRate + this.opts.delayRate) {
      this.delayed.push({ ...r, releaseAt: this.now + 5_000 + Math.floor(this.rand() * 20_000) } as PositionReport);
      return;
    }
    out.push(r);
  }
}
