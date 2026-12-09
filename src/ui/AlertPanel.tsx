import { useEffect, useRef, useState } from "react";
import type { Alert, AlertEvent } from "../core/alerts";

interface Props {
  alerts: Alert[];
  log: AlertEvent[];
  onSelect(mmsi: number): void;
}

/**
 * Active alerts + an event log. The polite live region announces only newly
 * raised CPA/zone alerts, never the 4 Hz snapshot churn.
 */
export function AlertPanel({ alerts, log, onSelect }: Props) {
  const seen = useRef(new Set<string>());
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    const fresh: string[] = [];
    for (const e of log) {
      const id = `${e.t}:${e.type}:${e.key}`;
      if (seen.current.has(id)) continue;
      seen.current.add(id);
      if (e.type === "raised" && !e.key.startsWith("lost:")) fresh.push(e.message);
    }
    if (fresh.length) setAnnouncement(fresh.length === 1 ? `New alert: ${fresh[0]}` : `${fresh.length} new alerts. ${fresh[0]}`);
  }, [log]);

  return (
    <section aria-labelledby="alerts-h" className="panel">
      <h2 id="alerts-h">
        Alerts <span className="count">{alerts.length}</span>
      </h2>
      <p role="status" aria-live="polite" className="sr-only" data-testid="announcer">
        {announcement}
      </p>
      {alerts.length === 0 ? (
        <p className="muted">No active alerts.</p>
      ) : (
        <ul className="alerts" aria-label="Active alerts">
          {alerts.map((a) => (
            <li key={a.key} className={`alert alert-${a.severity}`}>
              <span className={`tag tag-${a.severity}`}>{a.kind === "cpa" ? "CPA" : a.kind}</span>
              <button type="button" className="link" onClick={() => onSelect(a.mmsis[0]!)}>
                {a.message}
              </button>
            </li>
          ))}
        </ul>
      )}
      <details className="log">
        <summary>Event log ({log.length})</summary>
        <ol>
          {log.map((e) => (
            <li key={`${e.t}:${e.type}:${e.key}`}>
              <time>{new Date(e.t).toISOString().slice(11, 19)}Z</time> <span className="muted">{e.type}</span> {e.message}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
