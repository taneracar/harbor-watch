import { useMemo, useState } from "react";
import type { Alert } from "../core/alerts";
import type { TrackView } from "../sim/engine";

type Key = "name" | "sog" | "cog" | "ageS" | "risk";
const LABEL: Record<Key, string> = { name: "Vessel", sog: "SOG kn", cog: "COG °", ageS: "Age s", risk: "Risk" };
const RISK: Record<string, number> = { danger: 0, warning: 1, info: 2 };

interface Props {
  tracks: TrackView[];
  alerts: Alert[];
  selected: number | null;
  onSelect(mmsi: number | null): void;
}

export function TrackTable({ tracks, alerts, selected, onSelect }: Props) {
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "risk", dir: 1 });

  const risk = useMemo(() => {
    const m = new Map<number, Alert["severity"]>();
    for (const a of alerts) for (const id of a.mmsis) if (!m.has(id)) m.set(id, a.severity);
    return m;
  }, [alerts]);

  const rows = useMemo(() => {
    const val = (t: TrackView): string | number =>
      sort.key === "risk" ? (RISK[risk.get(t.mmsi) ?? ""] ?? 3) : sort.key === "name" ? t.name : t[sort.key];
    return [...tracks].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      const c = typeof va === "string" ? va.localeCompare(vb as string) : va - (vb as number);
      return c * sort.dir || a.name.localeCompare(b.name);
    });
  }, [tracks, sort, risk]);

  const header = (key: Key, className?: string) => {
    const active = sort.key === key;
    return (
      <th scope="col" className={className} aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : 1 }))}
        >
          {LABEL[key]}
          <span aria-hidden="true">{active ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</span>
        </button>
      </th>
    );
  };

  return (
    <div className="table-wrap">
      <table>
        <caption>Tracks ({tracks.length})</caption>
        <thead>
          <tr>
            {header("name")}
            {header("sog")}
            {header("cog", "wide-only")}
            {header("ageS")}
            {header("risk")}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const r = risk.get(t.mmsi);
            return (
              <tr key={t.mmsi} className={`${t.mmsi === selected ? "selected" : ""} status-${t.status}`} data-mmsi={t.mmsi}>
                <th scope="row">
                  <button type="button" aria-pressed={t.mmsi === selected} onClick={() => onSelect(t.mmsi === selected ? null : t.mmsi)}>
                    {t.name}
                  </button>
                </th>
                <td>{t.sog.toFixed(1)}</td>
                <td className="wide-only">{Math.round(t.cog)}</td>
                <td>
                  {t.ageS}
                  {t.status !== "live" && <span className={`tag tag-${t.status}`}>{t.status}</span>}
                </td>
                <td>{r ? <span className={`tag tag-${r}`}>{r}</span> : <span className="muted">–</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
