import { useEffect, useMemo, useRef, useState } from "react";
import type { Alert, Zone } from "../core/alerts";
import { deadReckon } from "../geo/geo";
import type { TrackView } from "../sim/engine";
import { fitProjection, type Bounds } from "./projection";

interface Props {
  bounds: Bounds;
  zones: Zone[];
  tracks: TrackView[];
  alerts: Alert[];
  selected: number | null;
  onSelect(mmsi: number | null): void;
}

const VECTOR_MIN = 6; // course/speed vector shows where the ship will be in 6 minutes

function cssVar(el: Element, name: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || "#888";
}

export function MapCanvas({ bounds, zones, tracks, alerts, selected, onSelect }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 420 });

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (width > 0 && height > 0) setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const proj = useMemo(() => fitProjection(bounds, size.w, size.h), [bounds, size]);

  const alertLevel = useMemo(() => {
    const m = new Map<number, Alert["severity"]>();
    for (const a of alerts) for (const id of a.mmsis) if (!m.has(id)) m.set(id, a.severity);
    return m;
  }, [alerts]);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext?.("2d");
    if (!c || !ctx) return; // jsdom
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const col = {
      bg: cssVar(c, "--map-bg"),
      grid: cssVar(c, "--map-grid"),
      text: cssVar(c, "--muted"),
      ship: cssVar(c, "--ship"),
      lost: cssVar(c, "--lost"),
      warning: cssVar(c, "--warning"),
      danger: cssVar(c, "--danger"),
      zoneR: cssVar(c, "--zone-restricted"),
      zoneW: cssVar(c, "--zone-watch"),
      sel: cssVar(c, "--accent"),
    };
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, size.w, size.h);

    // Graticule every 0.05°
    ctx.strokeStyle = col.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = col.text;
    ctx.font = "10px ui-monospace, monospace";
    for (let lat = Math.ceil(bounds.south * 20) / 20; lat <= bounds.north; lat += 0.05) {
      const [x0, y] = proj.toPx({ lat, lon: bounds.west });
      const [x1] = proj.toPx({ lat, lon: bounds.east });
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.fillText(`${lat.toFixed(2)}°N`, x0 + 2, y - 2);
    }
    for (let lon = Math.ceil(bounds.west * 20) / 20; lon <= bounds.east; lon += 0.05) {
      const [x, y0] = proj.toPx({ lat: bounds.north, lon });
      const [, y1] = proj.toPx({ lat: bounds.south, lon });
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
      ctx.fillText(`${Math.abs(lon).toFixed(2)}°W`, x + 2, y1 - 2);
    }

    // Zones
    for (const z of zones) {
      ctx.beginPath();
      z.ring.forEach((p, i) => {
        const [x, y] = proj.toPx(p);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
      const c2 = z.kind === "restricted" ? col.zoneR : col.zoneW;
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = c2;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.setLineDash(z.kind === "restricted" ? [] : [5, 4]);
      ctx.strokeStyle = c2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // CPA lines: from each ship to its position at CPA
    const byId = new Map(tracks.map((t) => [t.mmsi, t]));
    for (const a of alerts) {
      if (a.kind !== "cpa" || a.tcpaMin === undefined) continue;
      ctx.strokeStyle = a.severity === "danger" ? col.danger : col.warning;
      ctx.setLineDash([3, 3]);
      for (const id of a.mmsis) {
        const t = byId.get(id);
        if (!t) continue;
        const at = deadReckon(t, t.sog, t.cog, Math.max(0, a.tcpaMin) * 60);
        const [x0, y0] = proj.toPx(t);
        const [x1, y1] = proj.toPx(at);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x1, y1, 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Tracks
    for (const t of tracks) {
      const level = alertLevel.get(t.mmsi);
      const color =
        t.status === "lost" ? col.lost : level === "danger" ? col.danger : level === "warning" ? col.warning : col.ship;
      // trail
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      for (let i = 0; i < t.trail.length; i += 2) {
        const [x, y] = proj.toPx({ lon: t.trail[i]!, lat: t.trail[i + 1]! });
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;

      const [x, y] = proj.toPx(t);
      // course/speed vector
      if (t.sog >= 0.5 && t.status !== "lost") {
        const [vx, vy] = proj.toPx(deadReckon(t, t.sog, t.cog, VECTOR_MIN * 60));
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(vx, vy);
        ctx.stroke();
      }
      // hull: triangle pointing along COG; circle when at anchor
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      if (t.sog < 0.5) {
        ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
      } else {
        ctx.rotate((t.cog * Math.PI) / 180);
        ctx.moveTo(0, -7);
        ctx.lineTo(4.5, 5);
        ctx.lineTo(-4.5, 5);
        ctx.closePath();
      }
      if (t.status === "live") {
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      ctx.restore();

      if (t.mmsi === selected) {
        ctx.strokeStyle = col.sel;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 11, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.fillStyle = col.sel;
        ctx.font = "11px ui-sans-serif, system-ui";
        ctx.fillText(t.name, x + 13, y + 4);
      }
    }

    // Scale bar: 1 nm
    const nm = proj.pxPerNm;
    ctx.strokeStyle = col.text;
    ctx.fillStyle = col.text;
    ctx.beginPath();
    ctx.moveTo(14, size.h - 14);
    ctx.lineTo(14 + nm, size.h - 14);
    ctx.stroke();
    ctx.fillText("1 nm", 14, size.h - 18);
  }, [size, proj, bounds, zones, tracks, alerts, alertLevel, selected]);

  function pick(e: React.MouseEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best: number | null = null;
    let bestD = 16 * 16; // 16 px pick radius
    for (const t of tracks) {
      const [tx, ty] = proj.toPx(t);
      const d = (tx - x) ** 2 + (ty - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = t.mmsi;
      }
    }
    onSelect(best);
  }

  const live = tracks.filter((t) => t.status === "live").length;
  return (
    <div ref={wrap} className="map">
      {/* The canvas is a picture; the track table is its accessible equivalent. */}
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Track picture: ${tracks.length} tracks, ${live} live, ${alerts.length} active alerts. Use the track table to select a vessel.`}
        style={{ width: size.w, height: size.h }}
        onClick={pick}
        data-testid="map"
      />
    </div>
  );
}
