import { AlertEngine, type Alert, type AlertEvent } from "../core/alerts";
import { TrackStore, type IngestResult, type TrackStatus } from "../core/trackStore";
import { Simulator, ZONES, type SimOptions } from "./simulator";

export interface TrackView {
  mmsi: number;
  name: string;
  /** Estimated (dead-reckoned) position. */
  lat: number;
  lon: number;
  sog: number;
  cog: number;
  status: TrackStatus;
  ageS: number;
  /** Flat [lon, lat, lon, lat, ...] of reported fixes, oldest first. */
  trail: number[];
}

export interface Snapshot {
  t: number;
  tracks: TrackView[];
  alerts: Alert[];
  /** Newest first, capped. */
  log: AlertEvent[];
  counts: Record<IngestResult, number>;
  reports: number;
}

const LOG_SIZE = 60;

/**
 * Feed → store → alerts, with no DOM. Runs inside the Web Worker in the app
 * and directly in Node in tests.
 */
export class Engine {
  readonly sim: Simulator;
  readonly store = new TrackStore();
  readonly alerts = new AlertEngine(ZONES);
  private log: AlertEvent[] = [];
  private reports = 0;

  constructor(opts: Partial<SimOptions> = {}) {
    this.sim = new Simulator(opts);
  }

  tick(seconds: number): Snapshot {
    const reports = this.sim.step(seconds);
    this.reports += reports.length;
    for (const r of reports) this.store.ingest(r);
    const now = this.sim.now;
    this.store.prune(now);
    const { active, events } = this.alerts.evaluate(this.store, now);
    if (events.length) this.log = [...events.reverse(), ...this.log].slice(0, LOG_SIZE);
    return this.snapshot(active);
  }

  private snapshot(alerts: Alert[]): Snapshot {
    const now = this.sim.now;
    const tracks: TrackView[] = [];
    for (const t of this.store.tracks.values()) {
      const p = this.store.estimate(t, now);
      tracks.push({
        mmsi: t.mmsi,
        name: t.name,
        lat: p.lat,
        lon: p.lon,
        sog: t.sog,
        cog: t.cog,
        status: this.store.status(t, now),
        ageS: Math.round((now - t.t) / 1000),
        trail: t.history.flatMap((f) => [f.lon, f.lat]),
      });
    }
    return { t: now, tracks, alerts, log: this.log, counts: { ...this.store.counts }, reports: this.reports };
  }
}
