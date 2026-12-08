import { deadReckon, haversineNm, type LatLon } from "../geo/geo";
import { reportIntervalMs, validate, type PositionReport, type RejectReason } from "./ais";

export type TrackStatus = "live" | "stale" | "lost";

export interface Fix extends LatLon {
  t: number;
}

export interface Track {
  mmsi: number;
  name: string;
  /** Last reported fix (not extrapolated). */
  lat: number;
  lon: number;
  sog: number;
  cog: number;
  t: number;
  /** Oldest first. Capped at `historySize`. */
  history: Fix[];
}

export type IngestResult = "accepted" | "out-of-order" | "duplicate" | "implausible-jump" | RejectReason;

export interface StoreOptions {
  /**
   * A fix older than max(staleAfterMs, 1.5 × expected interval) is "stale"
   * (drawn hollow, still extrapolated). The expected interval comes from the
   * AIS rules: a ship at anchor reports every 3 min, so 2 min of silence from
   * it is normal, while 2 min from a ship doing 18 kn is not.
   */
  staleAfterMs: number;
  /** A fix older than max(lostAfterMs, 3 × expected interval) is "lost". */
  lostAfterMs: number;
  /** Lost tracks are dropped this long after they became lost. */
  dropAfterMs: number;
  /** Dead reckoning stops after this long, so a lost ship doesn't sail on forever. */
  maxExtrapolationMs: number;
  /** Implied speed between consecutive fixes above this is a GPS glitch. */
  maxPlausibleKn: number;
  historySize: number;
}

export const DEFAULT_STORE_OPTIONS: StoreOptions = {
  staleAfterMs: 30_000,
  lostAfterMs: 180_000,
  dropAfterMs: 600_000,
  maxExtrapolationMs: 180_000,
  maxPlausibleKn: 60,
  historySize: 40,
};

export class TrackStore {
  readonly tracks = new Map<number, Track>();
  readonly counts: Record<IngestResult, number> = {
    accepted: 0,
    "out-of-order": 0,
    duplicate: 0,
    "implausible-jump": 0,
    "bad-mmsi": 0,
    "position-unavailable": 0,
    "position-out-of-range": 0,
    "sog-unavailable": 0,
    "cog-unavailable": 0,
  };
  readonly opts: StoreOptions;

  constructor(opts: Partial<StoreOptions> = {}) {
    this.opts = { ...DEFAULT_STORE_OPTIONS, ...opts };
  }

  ingest(r: PositionReport): IngestResult {
    const result = this.classify(r);
    this.counts[result]++;
    if (result !== "accepted") return result;

    const prev = this.tracks.get(r.mmsi);
    const fix = { lat: r.lat, lon: r.lon, t: r.t };
    if (!prev) {
      this.tracks.set(r.mmsi, {
        mmsi: r.mmsi,
        name: r.name ?? `MMSI ${r.mmsi}`,
        lat: r.lat,
        lon: r.lon,
        sog: r.sog,
        cog: r.cog,
        t: r.t,
        history: [fix],
      });
      return result;
    }
    prev.lat = r.lat;
    prev.lon = r.lon;
    prev.sog = r.sog;
    prev.cog = r.cog;
    prev.t = r.t;
    if (r.name) prev.name = r.name;
    prev.history.push(fix);
    if (prev.history.length > this.opts.historySize) prev.history.shift();
    return result;
  }

  private classify(r: PositionReport): IngestResult {
    const invalid = validate(r);
    if (invalid) return invalid;
    const prev = this.tracks.get(r.mmsi);
    if (!prev) return "accepted";
    if (r.t === prev.t) return "duplicate";
    // Reports can arrive late (multi-receiver feeds, network). A late report
    // must not move the track backwards.
    if (r.t < prev.t) return "out-of-order";
    const hours = (r.t - prev.t) / 3_600_000;
    const impliedKn = haversineNm(prev, r) / hours;
    // Ignore the check for tiny gaps, where GPS noise alone gives huge speeds.
    if (r.t - prev.t >= 2_000 && impliedKn > this.opts.maxPlausibleKn) return "implausible-jump";
    return "accepted";
  }

  thresholds(track: Track): { staleMs: number; lostMs: number } {
    const interval = reportIntervalMs(track.sog);
    return {
      staleMs: Math.max(this.opts.staleAfterMs, 1.5 * interval),
      lostMs: Math.max(this.opts.lostAfterMs, 3 * interval),
    };
  }

  status(track: Track, now: number): TrackStatus {
    const age = now - track.t;
    const { staleMs, lostMs } = this.thresholds(track);
    if (age >= lostMs) return "lost";
    if (age >= staleMs) return "stale";
    return "live";
  }

  /** Best estimate of where the vessel is now: dead-reckoned from the last fix. */
  estimate(track: Track, now: number): LatLon {
    const ageMs = Math.min(Math.max(0, now - track.t), this.opts.maxExtrapolationMs);
    if (ageMs === 0 || track.sog === 0) return { lat: track.lat, lon: track.lon };
    return deadReckon(track, track.sog, track.cog, ageMs / 1000);
  }

  /** Remove tracks that have been lost for long enough. Returns dropped MMSIs. */
  prune(now: number): number[] {
    const dropped: number[] = [];
    for (const [mmsi, t] of this.tracks) {
      if (now - t.t >= this.thresholds(t).lostMs + this.opts.dropAfterMs) {
        this.tracks.delete(mmsi);
        dropped.push(mmsi);
      }
    }
    return dropped;
  }
}
