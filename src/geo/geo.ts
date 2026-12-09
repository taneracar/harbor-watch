// Geodesy helpers for a harbor-sized picture.
//
// Distances use a spherical Earth (haversine). Over a few tens of nautical
// miles the error against WGS-84 is well under 0.5%, which is fine for a
// situational display and NOT fine for navigation. See README "Limits".

export const EARTH_RADIUS_M = 6_371_008.8;
export const METERS_PER_NM = 1852;
const EARTH_RADIUS_NM = EARTH_RADIUS_M / METERS_PER_NM;

export interface LatLon {
  lat: number;
  lon: number;
}

/** A position with velocity over ground (knots, degrees true). */
export interface Kinematics extends LatLon {
  sog: number;
  cog: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function normalizeDeg(d: number): number {
  const r = d % 360;
  return r < 0 ? r + 360 : r;
}

export function haversineNm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle bearing from a to b, degrees true in [0, 360). */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const φ1 = rad(a.lat);
  const φ2 = rad(b.lat);
  const Δλ = rad(b.lon - a.lon);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return normalizeDeg(deg(Math.atan2(y, x)));
}

/** Great-circle destination after travelling `sog` knots on `cog` for `seconds`. */
export function deadReckon(p: LatLon, sog: number, cog: number, seconds: number): LatLon {
  const distNm = (sog * seconds) / 3600;
  const δ = distNm / EARTH_RADIUS_NM;
  const θ = rad(cog);
  const φ1 = rad(p.lat);
  const λ1 = rad(p.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: deg(φ2), lon: ((deg(λ2) + 540) % 360) - 180 };
}

/**
 * Local flat-earth coordinates (nautical miles east/north of `origin`).
 * Equirectangular: good within ~20 nm of the origin, which is what CPA needs.
 */
export function toLocalNm(origin: LatLon, p: LatLon): { x: number; y: number } {
  const x = rad(p.lon - origin.lon) * Math.cos(rad((origin.lat + p.lat) / 2)) * EARTH_RADIUS_NM;
  const y = rad(p.lat - origin.lat) * EARTH_RADIUS_NM;
  return { x, y };
}

/** Velocity vector in knots: x = east, y = north. */
export function velocityKn(sog: number, cog: number): { vx: number; vy: number } {
  return { vx: sog * Math.sin(rad(cog)), vy: sog * Math.cos(rad(cog)) };
}

export interface CpaResult {
  /** Distance at closest point of approach (nm). Uses max(tcpa, 0): a past CPA reports today's range. */
  dcpaNm: number;
  /** Minutes until CPA. Negative means the vessels are already opening. */
  tcpaMin: number;
  /** Current range (nm). */
  rangeNm: number;
}

/**
 * Closest point of approach for two vessels holding course and speed.
 * Relative-motion solution in a local plane centred on `a`.
 */
export function cpa(a: Kinematics, b: Kinematics): CpaResult {
  const rel = toLocalNm(a, b); // position of b relative to a
  const va = velocityKn(a.sog, a.cog);
  const vb = velocityKn(b.sog, b.cog);
  const dvx = vb.vx - va.vx;
  const dvy = vb.vy - va.vy;
  const dv2 = dvx * dvx + dvy * dvy;
  const rangeNm = Math.hypot(rel.x, rel.y);
  if (dv2 < 1e-9) {
    // Same velocity: range never changes.
    return { dcpaNm: rangeNm, tcpaMin: 0, rangeNm };
  }
  const tHours = -(rel.x * dvx + rel.y * dvy) / dv2;
  const t = Math.max(0, tHours);
  const dcpaNm = Math.hypot(rel.x + dvx * t, rel.y + dvy * t);
  return { dcpaNm, tcpaMin: tHours * 60, rangeNm };
}

/** Even-odd ray casting on lon/lat. Fine for small, non-antimeridian polygons. */
export function pointInPolygon(p: LatLon, ring: readonly LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    const crosses = a.lat > p.lat !== b.lat > p.lat;
    if (crosses && p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) {
      inside = !inside;
    }
  }
  return inside;
}
