// A small subset of an AIS class A position report (message types 1–3),
// already decoded. Decoding NMEA/AIVDM sentences is out of scope.

export interface PositionReport {
  mmsi: number;
  /** Receiver timestamp, epoch ms. */
  t: number;
  lat: number;
  lon: number;
  /** Speed over ground, knots. 102.3 = not available. */
  sog: number;
  /** Course over ground, degrees true. 360 = not available. */
  cog: number;
  name?: string;
}

export type RejectReason =
  | "bad-mmsi"
  | "position-unavailable"
  | "position-out-of-range"
  | "sog-unavailable"
  | "cog-unavailable";

// AIS "not available" sentinels.
export const SOG_NA = 102.3;
export const COG_NA = 360;
const LAT_NA = 91;
const LON_NA = 181;

/** AIS class A reporting interval by speed (ITU-R M.1371, simplified: no turn-rate rule). */
export function reportIntervalMs(sog: number): number {
  if (sog < 0.5) return 180_000; // at anchor / moored
  if (sog <= 14) return 10_000;
  if (sog <= 23) return 6_000;
  return 2_000;
}

export function validate(r: PositionReport): RejectReason | null {
  if (!Number.isInteger(r.mmsi) || r.mmsi < 100_000_000 || r.mmsi > 999_999_999) return "bad-mmsi";
  if (r.lat === LAT_NA || r.lon === LON_NA) return "position-unavailable";
  if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) {
    return "position-out-of-range";
  }
  if (!Number.isFinite(r.sog) || r.sog >= SOG_NA || r.sog < 0) return "sog-unavailable";
  if (!Number.isFinite(r.cog) || r.cog >= COG_NA || r.cog < 0) return "cog-unavailable";
  return null;
}
