import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, MetricCell, OuMetricResult, MetricLeague, Strategy } from "../api";
import { fmt } from "../labels";
import { usePersistentState } from "../usePersistentState";
import { nameLabel, Names } from "./ConditionEditor";

const DEFAULT_METRICS = [
  "fair_total_minus_line",
  "differenceSum_expGoal_to_over",
  "differenceSum_avgXG_to_over",
  "differenceSum_expGoals_with_GK_to_over",
  "differenceSum_expGoals_with_GK_power_to_over",
  "last5_Games_differenceSum_XG_to_over",
  "last5_Games_differenceSum_expGoals_with_GK_to_over",
];
const GENDER: Record<string, string> = { men: "Männer", women: "Frauen" };
const MIN_GAMES = [0, 3, 5, 10];
const roiText = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${fmt(v * 100, 0)} %`);
const tone = (v: number | null | undefined) => (v ? (v > 0 ? "pos" : "neg") : "");
const num = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");
const leagueKey = (l: MetricLeague) => `${l.league}|${l.gender}`;

type Props = { ids: number[]; excludeErrors: boolean; seasons: string[]; names: Names; featureKeys: string[] };

/** Over/Under: Welche Metrik trennt je Liga die Spiele am besten? Oberes bzw. unteres Drittel, ältere/neuere Hälfte. */
export default function OuMetricCompare({ ids, excludeErrors, seasons, names, featureKeys }: Props) {
  const navigate = useNavigate();
  const [market, setMarket] = usePersistentState<"over" | "under">("auto.mc.market", "over");
  const [minGames, setMinGames] = usePersistentState("auto.mc.minGames", 5);
  const [metrics, setMetrics] = usePersistentState<string[]>("auto.mc.metrics", DEFAULT_METRICS);
  const [data, setData] = usePersistentState<OuMetricResult | null>("auto.mc.data", null);
  const [picked, setPicked] = usePersistentState<{ metric: string; league: string } | null>("auto.mc.picked", null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = (m: string) => nameLabel(m, names);

  const run = async () => {
    setRunning(true); setError(null);
    try {
      setData(await api.metricCompare({ competition_ids: ids, exclude_errors: excludeErrors, market, metrics, min_games: minGames }));
      setPicked(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };

  const best = useMemo(() => {
    const out: { metric: string; l: MetricLeague; c: MetricCell }[] = [];
    for (const l of data?.leagues ?? []) for (const [metric, c] of Object.entries(l.cells)) if (c.stable && c.bets >= 30) out.push({ metric, l, c });
    return out.sort((a, b) => (b.c.roi ?? 0) - (a.c.roi ?? 0)).slice(0, 8);
  }, [data]);

  const strategyFor = (metric: string, l: MetricLeague, c: MetricCell): Strategy => {
    const m = data!.market;
    const op = m === "over" ? ">=" : "<=";
    const value = Math.round(c.threshold * 100) / 100;
    const rules: Strategy["rules"] = [
      { formula: `${metric} ${op} ${value}` },
      { formula: `sex == '${l.gender}'` },
      { formula: `league == '${l.league.replace(/'/g, "")}'` },
    ];
    if (data!.min_games) for (const side of ["home_games", "away_games"]) rules.push({ formula: `${side} >= ${data!.min_games}` }, { formula: `${side} <= 99` });
    return {
      name: `${m === "over" ? "Over" : "Under"} · ${metric} ${op === ">=" ? "≥" : "≤"} ${num(value)} · ${l.league} · ${GENDER[l.gender] ?? l.gender}${data!.min_games ? ` · ab ${data!.min_games} Sp.` : ""}`,
      market: m, rules, min_games: 0, stake: 1, min_odds: null, max_odds: null,
    };
  };
  const toBuilder = (metric: string, l: MetricLeague, c: MetricCell) =>
    navigate("/strategien", { state: { draft: strategyFor(metric, l, c), filter: { gender: l.gender, league: l.league, seasons, excludeErrors } } });

  const sel = picked && data ? data.leagues.find((l) => leagueKey(l) === picked.league) : null;
  const selCell = sel && picked ? sel.cells[picked.metric] : null;
  const addable = featureKeys.filter((k) => !metrics.includes(k) && /(_minus_line|_to_over|^ev_over|^ev_under|^p_over|^p_under|^mkt_p_over)/.test(k)).sort();

  return (
    <div className="panel">
      <h2>Metrik-Vergleich Over/Under je Liga</h2>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Je Liga und Metrik: <b>Over</b> auf das obere Drittel der Metrik bzw. <b>Under</b> auf das untere Drittel. Gezählt werden beendete
        Spiele mit Over-Linie aus der Auswahl oben. <b>✓ stabil</b> = in der älteren <i>und</i> der neueren Hälfte der Spiele im Plus –
        sonst ist ein gutes Ergebnis oft Zufall. Die Grenze ist der Drittel-Schnitt aus denselben Daten, also leicht geschönt.
      </div>
      <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div className="seg">
          <button className={market === "over" ? "" : "secondary"} onClick={() => setMarket("over")}>Over (oberes Drittel)</button>
          <button className={market === "under" ? "" : "secondary"} onClick={() => setMarket("under")}>Under (unteres Drittel)</button>
        </div>
        <label className="small">Spiele je Team
          <select value={minGames} onChange={(e) => setMinGames(Number(e.target.value))} style={{ marginLeft: 6 }}>
            {MIN_GAMES.map((n) => <option key={n} value={n}>{n ? `ab ${n}` : "alle"}</option>)}
          </select>
        </label>
        <button onClick={run} disabled={running || !ids.length || !metrics.length}>{running ? "Rechne …" : "Vergleichen"}</button>
        {error && <span className="small neg">{error}</span>}
      </div>
      <div className="row small" style={{ gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
        <b>Metriken:</b>
        {metrics.map((m) => (
          <span key={m} className="chip" title={label(m)}>
            {m} <button className="link-btn" title="Entfernen" onClick={() => setMetrics(metrics.filter((x) => x !== m))}>×</button>
          </span>
        ))}
        <select value="" onChange={(e) => e.target.value && setMetrics([...metrics, e.target.value])}>
          <option value="">+ Metrik hinzufügen</option>
          {addable.map((k) => <option key={k} value={k}>{k} – {label(k)}</option>)}
        </select>
        <button className="link-btn" onClick={() => setMetrics(DEFAULT_METRICS)}>Standard</button>
      </div>

      {data && (
        <>
          {data.leagues.length === 0 ? (
            <div className="small" style={{ marginTop: 10 }}>Keine Liga mit genug Spielen (mindestens 60 beendete Spiele mit Over-Linie).</div>
          ) : (
            <div style={{ overflowX: "auto", marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>Metrik · {data.market === "over" ? "Over oberes Drittel" : "Under unteres Drittel"}</th>
                  {data.leagues.map((l) => (
                    <th key={leagueKey(l)} className="num" title={`${l.games} Spiele · Over-Anteil ${fmt(l.over_share * 100, 0)} % · immer ${data.market === "over" ? "Over" : "Under"}: ROI ${roiText(l.base.roi)}`}>
                      {l.league.replace(/^.*· /, "")}<br /><span className="muted small">{GENDER[l.gender] ?? l.gender} · {l.games} Sp.</span>
                    </th>
                  ))}
                </tr>
                <tr>
                  <td className="small muted">immer {data.market === "over" ? "Over" : "Under"} (zum Vergleich)</td>
                  {data.leagues.map((l) => <td key={leagueKey(l)} className={`num small ${tone(l.base.roi)}`}>{roiText(l.base.roi)}</td>)}
                </tr>
              </thead>
              <tbody>
                {data.metrics.map((m) => (
                  <tr key={m}>
                    <td title={label(m)}>{m}</td>
                    {data.leagues.map((l) => {
                      const c = l.cells[m];
                      const on = picked?.metric === m && picked.league === leagueKey(l);
                      return (
                        <td key={leagueKey(l)} className={`num ${c ? tone(c.roi) : ""}${on ? " selected" : ""}`}
                          style={{ cursor: c ? "pointer" : undefined, outline: on ? "2px solid var(--accent)" : undefined }}
                          title={c ? `${c.bets} Wetten · Treffer ${fmt((c.hit_rate ?? 0) * 100, 1)} % · ältere ${roiText(c.roi_old)} / neuere ${roiText(c.roi_new)} Hälfte` : "zu wenige Werte"}
                          onClick={() => c && setPicked(on ? null : { metric: m, league: leagueKey(l) })}>
                          {c ? <>{roiText(c.roi)}{c.stable ? " ✓" : ""}</> : "–"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}

          {sel && selCell && picked && (
            <div className="panel" style={{ marginTop: 10, background: "var(--bg)" }}>
              <b>{picked.metric}</b> {data.market === "over" ? "≥" : "≤"} {num(selCell.threshold)} · {sel.league} · {GENDER[sel.gender] ?? sel.gender}
              <div className="small" style={{ margin: "6px 0" }}>
                {selCell.bets} Wetten · Treffer {fmt((selCell.hit_rate ?? 0) * 100, 1)} % · Profit <span className={tone(selCell.profit)}>{fmt(selCell.profit, 1)}</span> ·
                ROI <b className={tone(selCell.roi)}>{roiText(selCell.roi)}</b> · ältere Hälfte <span className={tone(selCell.roi_old)}>{roiText(selCell.roi_old)}</span> ({selCell.bets_old}) ·
                neuere Hälfte <span className={tone(selCell.roi_new)}>{roiText(selCell.roi_new)}</span> ({selCell.bets_new}) ·
                Zusammenhang mit Tore − Linie {selCell.rho === null ? "–" : fmt(selCell.rho, 2)}
                {selCell.stable ? " · ✓ stabil" : " · nicht stabil"}
              </div>
              <button className="secondary small-btn" onClick={() => toBuilder(picked.metric, sel, selCell)}>Im Baukasten öffnen</button>
              <span className="small muted" style={{ marginLeft: 8 }}>mit Liga, Geschlecht{data.min_games ? ` und Spielbereich ${data.min_games}–99` : ""} als Bedingungen</span>
            </div>
          )}

          {best.length > 0 && (
            <div style={{ marginTop: 10, overflowX: "auto" }}>
              <b className="small">Beste stabile Kombinationen</b> <span className="small muted">(in beiden Hälften im Plus, mindestens 30 Wetten)</span>
              <table style={{ marginTop: 4 }}>
                <tbody>
                  {best.map(({ metric, l, c }) => (
                    <tr key={`${metric}|${leagueKey(l)}`}>
                      <td>{l.league} · {GENDER[l.gender] ?? l.gender}</td>
                      <td>{metric} {data.market === "over" ? "≥" : "≤"} {num(c.threshold)}</td>
                      <td className="num">{c.bets} Wetten</td>
                      <td className="num">{fmt((c.hit_rate ?? 0) * 100, 1)} %</td>
                      <td className={`num ${tone(c.roi)}`}><b>{roiText(c.roi)}</b></td>
                      <td className="num small muted">{roiText(c.roi_old)} / {roiText(c.roi_new)}</td>
                      <td><button className="secondary small-btn" onClick={() => toBuilder(metric, l, c)}>Baukasten</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
