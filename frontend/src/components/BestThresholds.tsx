import { useEffect, useState } from "react";
import { api, Strategy, ThresholdPart, ThresholdResult } from "../api";
import { fmt, pct } from "../labels";
import { nameLabel, Names } from "./ConditionEditor";

const LIGHT: Record<string, [string, string]> = {
  green: ["●", "var(--good)"], yellow: ["●", "var(--warn)"], red: ["●", "var(--bad)"], grey: ["○", "var(--muted)"],
};
const roi = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${fmt(v * 100, 1)} %`);
const signed = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${fmt(v, d)}`);
const tone = (v: number | null | undefined) => (v ? (v > 0 ? "pos" : "neg") : "");
const num = (v: number) => String(v).replace(".", ",").replace("-", "−");

function Part({ p, base }: { p: ThresholdPart | null; base?: ThresholdPart | null }) {
  if (!p || !p.bets) return <td className="num muted">–</td>;
  return (
    <td className="num" title={`Trefferquote ${pct(p.hit_rate)} · Ø Quote ${fmt(p.avg_odds, 2)}${p.roi_low !== null ? ` · 95 %: ${roi(p.roi_low)} bis ${roi(p.roi_high)}` : ""}`}>
      <span className={tone(p.roi)}>{roi(p.roi)}</span>
      <div className="tiny muted">{p.bets}{base ? ` von ${base.bets}` : ""} W. · {signed(p.profit)}</div>
    </td>
  );
}

/** Beste zusätzliche Bedingung je Metrik: gesucht auf den Lern-Saisons, geprüft auf der Prüf-Saison. */
export default function BestThresholds({ strategy, compIds, excludeErrors, names, onAdd }: {
  strategy: Strategy; compIds: number[]; excludeErrors: boolean; names: Names; onAdd: (formula: string) => void;
}) {
  const [data, setData] = useState<ThresholdResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [minBets, setMinBets] = useState(30);
  const [testSeason, setTestSeason] = useState<string | null>(null);
  const [onlyTest, setOnlyTest] = useState(false);
  const [text, setText] = useState("");
  const key = JSON.stringify([strategy.market, strategy.rules, strategy.min_games, strategy.min_odds, strategy.max_odds, compIds, excludeErrors, minBets, testSeason]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null);
    api.strategyThresholds(strategy, compIds, excludeErrors, testSeason, minBets)
      .then((r) => alive && setData(r)).catch((e) => alive && setError(e.message)).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <div className="panel error">{error}</div>;
  if (!data) return <div className="panel muted small">{loading ? "Suche die beste Schwelle je Metrik … (kann bis zu einer Minute dauern)" : ""}</div>;
  const b = data.base;
  const shown = data.metrics.filter((m) =>
    (!onlyTest || (m.test && m.test.bets > 0 && (m.test.roi ?? 0) > 0)) &&
    (!text || `${m.name} ${nameLabel(m.name, names)}`.toLowerCase().includes(text.toLowerCase())));

  return (
    <div className="panel table-wrap">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0 }}>Bester Schwellenwert je Metrik {loading && <span className="small muted">· rechne neu …</span>}</h2>
        <div className="row" style={{ alignItems: "center" }}>
          <input placeholder="Metrik suchen" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 150 }} />
          <label className="small">mind. Wetten <input className="cell" type="number" min={5} value={minBets} onChange={(e) => setMinBets(Math.max(5, Number(e.target.value)))} style={{ width: 60 }} /></label>
          {data.seasons.length > 1 && (
            <label className="small">Prüf-Saison{" "}
              <select value={data.test_season ?? ""} onChange={(e) => setTestSeason(e.target.value)}>
                {data.seasons.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )}
          {data.test_season && <label className="small"><input type="checkbox" checked={onlyTest} onChange={(e) => setOnlyTest(e.target.checked)} /> nur mit Gewinn in der Prüf-Saison</label>}
        </div>
      </div>
      <div className="small muted" style={{ margin: "6px 0 8px" }}>
        Für jede Vor-Spiel-Metrik wird die Bedingung „≥ x“ oder „≤ x“ gesucht, die auf den <b>Lern-Saisons</b> den meisten Profit
        bringt (mind. {data.min_bets} Wetten, und sie muss wirklich Spiele aussortieren).{" "}
        {data.test_season
          ? <>Die Spalte <b>Prüf-Saison {data.test_season}</b> zeigt, was dieselbe Schwelle auf Spielen gebracht hätte, die bei der Suche nicht dabei waren. Nur was dort hält, ist wahrscheinlich echt.</>
          : <>Nur eine Saison gewählt – ohne Prüf-Saison ist die Gefahr groß, dass eine Schwelle nur zufällig passt.</>}
        {" "}Bei {data.tested} Metriken findet sich fast immer eine, die in der Vergangenheit gut aussieht.
      </div>
      <div className="small" style={{ marginBottom: 8 }}>
        Deine Strategie bisher: Lern-Saisons <b className={tone(b.learn.roi)}>{roi(b.learn.roi)}</b> ({b.learn.bets} W., {signed(b.learn.profit)})
        {b.test && <> · Prüf-Saison <b className={tone(b.test.roi)}>{roi(b.test.roi)}</b> ({b.test.bets} W., {signed(b.test.profit)})</>}
      </div>
      <table>
        <thead>
          <tr>
            <th>Bedingung</th>
            <th className="num" title="Mehr Profit auf den Lern-Saisons als ohne die Bedingung">+ Profit Lern</th>
            <th className="num">Lern-Saisons</th>
            {data.test_season && <th className="num">Prüf-Saison {data.test_season}</th>}
            <th className="num">Gesamt</th>
            <th>Ampel</th><th></th>
          </tr>
        </thead>
        <tbody>
          {shown.map((m) => {
            const [icon, color] = LIGHT[m.light];
            const label = nameLabel(m.name, names);
            return (
              <tr key={m.name}>
                <td>
                  <b>{label}</b> {m.op === ">=" ? "≥" : "≤"} <b>{num(m.value)}</b>
                  {label !== m.name && <div className="tiny muted"><code>{m.formula}</code></div>}
                </td>
                <td className={`num ${tone(m.gain)}`}>{signed(m.gain)}</td>
                <Part p={m.learn} base={b.learn} />
                {data.test_season && <Part p={m.test} base={b.test} />}
                <Part p={m.total} />
                <td title={m.light_reason}><span style={{ color, fontSize: 16 }}>{icon}</span></td>
                <td><button className="secondary small-btn" onClick={() => onAdd(m.formula)} title="Als Bedingung zur Strategie hinzufügen">Übernehmen</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!shown.length && <div className="muted small" style={{ marginTop: 6 }}>Keine Metrik mit genug Wetten gefunden.</div>}
    </div>
  );
}
