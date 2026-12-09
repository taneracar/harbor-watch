import { cpa, haversineNm, pointInPolygon, type LatLon } from "../geo/geo";
import type { TrackStore } from "./trackStore";

export interface Zone {
  id: string;
  name: string;
  /** restricted: being inside is an alert. watch: entry/exit are only logged. */
  kind: "restricted" | "watch";
  ring: LatLon[];
}

export type Severity = "danger" | "warning" | "info";

export interface Alert {
  key: string;
  kind: "cpa" | "zone" | "lost";
  severity: Severity;
  mmsis: number[];
  message: string;
  /** CPA alerts only. */
  dcpaNm?: number;
  tcpaMin?: number;
  since: number;
}

export interface AlertEvent {
  t: number;
  type: "raised" | "cleared" | "zone-enter" | "zone-exit";
  key: string;
  message: string;
}

export interface AlertRules {
  /** Raise a CPA warning when dcpa < warnNm and 0 ≤ tcpa ≤ warnMin. */
  warnNm: number;
  warnMin: number;
  /** Escalate to danger when dcpa < dangerNm and tcpa ≤ dangerMin. */
  dangerNm: number;
  dangerMin: number;
  /** Hysteresis: an active CPA alert only clears above this dcpa (or once opening). */
  clearNm: number;
  /** Both vessels slower than this are treated as at anchor: no CPA. */
  anchoredKn: number;
}

export const DEFAULT_RULES: AlertRules = {
  warnNm: 0.5,
  warnMin: 12,
  dangerNm: 0.25,
  dangerMin: 6,
  clearNm: 0.6,
  anchoredKn: 0.5,
};

const SEVERITY_RANK: Record<Severity, number> = { danger: 0, warning: 1, info: 2 };

export class AlertEngine {
  private active = new Map<string, Alert>();
  private inside = new Map<string, Set<number>>();
  readonly rules: AlertRules;

  constructor(
    readonly zones: Zone[],
    rules: Partial<AlertRules> = {},
  ) {
    this.rules = { ...DEFAULT_RULES, ...rules };
    for (const z of zones) this.inside.set(z.id, new Set());
  }

  evaluate(store: TrackStore, now: number): { active: Alert[]; events: AlertEvent[] } {
    const events: AlertEvent[] = [];
    const next = new Map<string, Alert>();
    const name = (mmsi: number) => store.tracks.get(mmsi)?.name ?? String(mmsi);

    // Current estimated kinematics for every track that isn't lost.
    const moving: { mmsi: number; lat: number; lon: number; sog: number; cog: number }[] = [];
    const positions = new Map<number, LatLon>();
    for (const t of store.tracks.values()) {
      const status = store.status(t, now);
      if (status === "lost") {
        const key = `lost:${t.mmsi}`;
        next.set(key, this.keep(key, now, {
          kind: "lost",
          severity: "info",
          mmsis: [t.mmsi],
          message: `${t.name}: no report for ${Math.round((now - t.t) / 60_000)} min`,
        }));
        continue;
      }
      const p = store.estimate(t, now);
      positions.set(t.mmsi, p);
      moving.push({ mmsi: t.mmsi, ...p, sog: t.sog, cog: t.cog });
    }

    // Pairwise CPA with a cheap range prefilter. O(n²) is fine for a harbor (< 200 tracks).
    const r = this.rules;
    for (let i = 0; i < moving.length; i++) {
      for (let j = i + 1; j < moving.length; j++) {
        const a = moving[i]!;
        const b = moving[j]!;
        if (a.sog < r.anchoredKn && b.sog < r.anchoredKn) continue;
        const [lo, hi] = a.mmsi < b.mmsi ? [a, b] : [b, a];
        const key = `cpa:${lo.mmsi}-${hi.mmsi}`;
        const wasActive = this.active.has(key);
        // Max closing speed is sog_a + sog_b; beyond that reach no alert is possible.
        const reachNm = ((a.sog + b.sog) * r.warnMin) / 60 + r.clearNm;
        if (!wasActive && haversineNm(a, b) > reachNm) continue;
        const c = cpa(lo, hi);
        const raise = c.dcpaNm < r.warnNm && c.tcpaMin >= 0 && c.tcpaMin <= r.warnMin;
        const hold = wasActive && c.dcpaNm < r.clearNm && c.tcpaMin >= 0 && c.tcpaMin <= r.warnMin + 3;
        if (!raise && !hold) continue;
        const danger = c.dcpaNm < r.dangerNm && c.tcpaMin <= r.dangerMin;
        next.set(key, this.keep(key, now, {
          kind: "cpa",
          severity: danger ? "danger" : "warning",
          mmsis: [lo.mmsi, hi.mmsi],
          dcpaNm: c.dcpaNm,
          tcpaMin: c.tcpaMin,
          message: `${name(lo.mmsi)} / ${name(hi.mmsi)}: CPA ${c.dcpaNm.toFixed(2)} nm in ${c.tcpaMin.toFixed(1)} min`,
        }));
      }
    }

    // Zones: edge-triggered events, level-triggered alerts for restricted zones.
    for (const z of this.zones) {
      const was = this.inside.get(z.id)!;
      const now_inside = new Set<number>();
      for (const [mmsi, p] of positions) {
        if (pointInPolygon(p, z.ring)) now_inside.add(mmsi);
      }
      for (const mmsi of now_inside) {
        if (!was.has(mmsi)) events.push({ t: now, type: "zone-enter", key: `${z.id}:${mmsi}`, message: `${name(mmsi)} entered ${z.name}` });
        if (z.kind === "restricted") {
          const key = `zone:${z.id}:${mmsi}`;
          next.set(key, this.keep(key, now, {
            kind: "zone",
            severity: "warning",
            mmsis: [mmsi],
            message: `${name(mmsi)} inside ${z.name}`,
          }));
        }
      }
      for (const mmsi of was) {
        // A track that went lost or was pruned is not "exiting"; it just disappears.
        if (!now_inside.has(mmsi) && positions.has(mmsi)) {
          events.push({ t: now, type: "zone-exit", key: `${z.id}:${mmsi}`, message: `${name(mmsi)} left ${z.name}` });
        }
      }
      this.inside.set(z.id, now_inside);
    }

    for (const [key, a] of next) {
      if (!this.active.has(key)) events.push({ t: now, type: "raised", key, message: a.message });
    }
    for (const [key, a] of this.active) {
      if (!next.has(key)) events.push({ t: now, type: "cleared", key, message: a.message });
    }
    this.active = next;

    const active = [...next.values()].sort(
      (x, y) => SEVERITY_RANK[x.severity] - SEVERITY_RANK[y.severity] || (x.tcpaMin ?? 99) - (y.tcpaMin ?? 99),
    );
    return { active, events };
  }

  private keep(key: string, now: number, a: Omit<Alert, "key" | "since">): Alert {
    return { ...a, key, since: this.active.get(key)?.since ?? now };
  }
}
