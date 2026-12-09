import type { LatLon } from "../geo/geo";

export interface Bounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

export interface Projection {
  toPx(p: LatLon): [number, number];
  toLatLon(x: number, y: number): LatLon;
  /** Pixels per nautical mile, for scale bars and vector lengths. */
  pxPerNm: number;
}

/**
 * Equirectangular fit of `b` into a w×h box, aspect-correct at the box's
 * middle latitude and centred. Accurate enough for a ~20 nm picture.
 */
export function fitProjection(b: Bounds, w: number, h: number, pad = 12): Projection {
  const k = Math.cos((((b.south + b.north) / 2) * Math.PI) / 180);
  const spanX = (b.east - b.west) * k;
  const spanY = b.north - b.south;
  const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY); // px per degree of latitude
  const ox = (w - spanX * scale) / 2;
  const oy = (h - spanY * scale) / 2;
  return {
    toPx: (p) => [ox + (p.lon - b.west) * k * scale, oy + (b.north - p.lat) * scale],
    toLatLon: (x, y) => ({ lon: b.west + (x - ox) / (k * scale), lat: b.north - (y - oy) / scale }),
    pxPerNm: scale / 60,
  };
}
