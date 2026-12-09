import { useEffect, useState } from "react";
import type { FeedSource } from "../feed/source";
import type { Snapshot } from "../sim/engine";
import { AREA, ZONES } from "../sim/simulator";
import { AlertPanel } from "./AlertPanel";
import { MapCanvas } from "./MapCanvas";
import { TrackTable } from "./TrackTable";

const SPEEDS = [1, 4, 16, 60];

export function App({ source }: { source: FeedSource }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);

  useEffect(() => source.subscribe(setSnap), [source]);
  useEffect(() => source.setSpeed(speed), [source, speed]);
  useEffect(() => source.setPaused(paused), [source, paused]);

  const tracks = snap?.tracks ?? [];
  const alerts = snap?.alerts ?? [];
  const sel = tracks.find((t) => t.mmsi === selected) ?? null;
  const rejected = snap ? Object.entries(snap.counts).filter(([k, v]) => k !== "accepted" && v > 0) : [];

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <h1>Harbor Watch</h1>
          <span className="badge" title="All vessels, names, MMSIs and zones are simulated">
            Synthetic feed
          </span>
        </div>
        <div className="controls" role="group" aria-label="Simulation controls">
          <button type="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
            {paused ? "Resume" : "Pause"}
          </button>
          <div className="seg" role="radiogroup" aria-label="Simulation speed">
            {SPEEDS.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={speed === s} onClick={() => setSpeed(s)}>
                {s}×
              </button>
            ))}
          </div>
          <span className="clock" aria-label="Simulation time">
            {snap ? new Date(snap.t).toISOString().slice(11, 19) + "Z" : "--:--:--"}
          </span>
        </div>
      </header>

      <main className="layout">
        <section className="map-col" aria-label="Map">
          <MapCanvas bounds={AREA} zones={ZONES} tracks={tracks} alerts={alerts} selected={selected} onSelect={setSelected} />
          <dl className="stats">
            <div>
              <dt>Reports</dt>
              <dd data-testid="reports">{snap?.reports ?? 0}</dd>
            </div>
            <div>
              <dt>Accepted</dt>
              <dd>{snap?.counts.accepted ?? 0}</dd>
            </div>
            {rejected.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <aside className="side">
          <AlertPanel alerts={alerts} log={snap?.log ?? []} onSelect={setSelected} />

          <section className="panel" aria-labelledby="detail-h">
            <h2 id="detail-h">Selected</h2>
            {sel ? (
              <dl className="detail" data-testid="detail">
                <div>
                  <dt>Name</dt>
                  <dd>{sel.name}</dd>
                </div>
                <div>
                  <dt>MMSI</dt>
                  <dd>{sel.mmsi}</dd>
                </div>
                <div>
                  <dt>Position</dt>
                  <dd>
                    {sel.lat.toFixed(4)}°N {Math.abs(sel.lon).toFixed(4)}°W
                  </dd>
                </div>
                <div>
                  <dt>SOG / COG</dt>
                  <dd>
                    {sel.sog.toFixed(1)} kn / {Math.round(sel.cog)}°
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    {sel.status}, last report {sel.ageS}s ago{sel.status !== "live" && sel.ageS > 0 ? " (position dead-reckoned)" : ""}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="muted">Pick a vessel on the map or in the table.</p>
            )}
          </section>

          <section className="panel" aria-label="Track list">
            <TrackTable tracks={tracks} alerts={alerts} selected={selected} onSelect={setSelected} />
          </section>
        </aside>
      </main>
    </div>
  );
}
