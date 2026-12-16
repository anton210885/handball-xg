import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, GridResult, GridRow, Strategy } from "../api";
import { useCompetition } from "../App";
import { useGameFilter } from "../components/GameFilter";
import { parseRanges, rangesText } from "../components/StrategyBreakdown";
import { fmt, pct } from "../labels";
import { useLoad } from "../useLoad";

type Range = [number, number];
const DEFAULT_ODDS: Range[] = [[1.1, 1.3], [1.31, 1.5], [1.51, 1.7], [1.71, 1.9]];
const DEFAULT_LINES: Range[] = [[35.5, 40], [40.5, 44.5], [45.5, 50], [50.5, 54.5], [55, 59.5], [60.5, 63], [63.5, 99]];
const SIDE: Record<string, string> = { home: "Heimquote", away: "Gastquote", draw: "Quote X" };
const LIGHT: Record<GridRow["light"], [string, string]> = {
  green: ["●", "var(--good)"], yellow: ["●", "var(--warn)"], red: ["●", "var(--bad)"], grey: ["○", "var(--muted)"],
};
type SortKey = "order" | "bets" | "hit_rate" | "avg_odds" | "profit" | "roi";

const num = (x: number) => String(x).replace(".", ",");
const rangeText = (lo: number | null, hi: number | null) => (lo === null || hi === null ? "ohne Over-Linie" : `${num(lo)} – ${num(hi)}`);
const signed = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${fmt(v, d)}`);
const tone = (v: number | null | undefined) => (v ? (v > 0 ? "pos" : "neg") : "");
const key = (r: GridRow) => `${r.side}|${r.odds_low}|${r.line_low}`;

function strategyOf(r: GridRow, market: string, markets: Record<string, string>, minGames: number): Strategy {
  const m = (markets[market] ?? market).replace(/\s*\(.*\)/, "");
  const line = r.line_low === null ? "ohne Over" : `Over ${rangeText(r.line_low, r.line_high)}`;
  return {
    name: `${m} · ${SIDE[r.side]} ${num(r.odds_low)}–${num(r.odds_high)} · ${line}`,
    market, rules: r.rules, min_games: minGames, stake: 1, min_odds: null, max_odds: null,
  };
}

/** Strategien automatisch erzeugen: alle Kombinationen aus Quotenbereich und Over-Linie für einen Markt. */
export default function AutoStrategiesPage() {
  const navigate = useNavigate();
  const { competitions } = useCompetition();
  const meta = useLoad(() => api.meta(), []);
  const markets = meta.data?.markets ?? {};
  const gameFilter = useGameFilter(competitions, (c) => c.finished > 0);

  const [market, setMarket] = useState("home");
  const [sides, setSides] = useState<string[]>(["home", "away"]);
  const [oddsText, setOddsText] = useState(rangesText(DEFAULT_ODDS));
  const [lineText, setLineText] = useState(rangesText(DEFAULT_LINES));
  const [noLine, setNoLine] = useState(true);
  const [minGames, setMinGames] = useState(3);
  const [minBets, setMinBets] = useState(0);
  const [sort, setSort] = useState<SortKey>("order");
  const [data, setData] = useState<GridResult | null>(null);
  const [usedMinGames, setUsedMinGames] = useState(3);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Record<string, number>>({});

  const toggleSide = (s: string) => setSides(sides.includes(s) ? sides.filter((x) => x !== s) : [...sides, s]);
  const odds = parseRanges(oddsText);
  const lines = lineText.trim() ? parseRanges(lineText) : [];
  const combos = (odds?.length ?? 0) * sides.length * ((lines?.length ?? 0) + (noLine ? 1 : 0));

  const run = async (testSeason: string | null = null) => {
    if (!odds) return setError("Quotenbereiche nicht lesbar, z. B. „1,1 bis 1,3; 1,31 bis 1,5“");
    if (lines === null) return setError("Over-Linien nicht lesbar, z. B. „45,5 bis 50; 50,5 bis 54,5“");
    setRunning(true); setError(null);
    try {
      const res = await api.strategyGrid({
        competition_ids: gameFilter.ids, exclude_errors: gameFilter.excludeErrors, market, odds_sides: sides,
        odds_ranges: odds, line_ranges: lines, with_no_line: noLine, min_games: minGames, test_season: testSeason,
      });
      setData(res); setUsedMinGames(minGames); setSaved({});
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };

  const rows = useMemo(() => {
    const list = (data?.rows ?? []).filter((r) => r.bets >= minBets);
    if (sort === "order") return list;
    return [...list].sort((a, b) => ((b[sort] ?? -1e9) as number) - ((a[sort] ?? -1e9) as number));
  }, [data, minBets, sort]);

  const save = async (r: GridRow) => {
    try {
      const res: any = await api.saveStrategy(strategyOf(r, data!.market, markets, usedMinGames));
      setSaved({ ...saved, [key(r)]: res?.id });
    } catch (e: any) {
      setError(e.message);
    }
  };

  const th = (k: SortKey, label: string, title?: string) => (
    <th className="num sortable" title={title} onClick={() => setSort(sort === k ? "order" : k)} style={{ cursor: "pointer" }}>
      {label}{sort === k ? " ▼" : ""}
    </th>
  );

  return (
    <>
      <div className="topbar"><h1>Auto-Strategien</h1></div>
      <div className="panel">
        <div className="small muted" style={{ marginBottom: 8 }}>
          Rechnet für einen Markt jede Kombination aus Quotenbereich und Over-Linie durch. Beispiel Heimsieg: zuerst alle
          Bereiche der <b>Heimquote</b> mit jeder Over-Linie, dann dieselben Bereiche der <b>Gastquote</b> mit jeder Over-Linie,
          und jeweils zusätzlich <b>ohne Over-Linie</b>. Gesetzt wird immer auf den gewählten Markt.
        </div>
        {gameFilter.ui}
        <div className="auto-form">
          <label>Markt (worauf gesetzt wird)
            <select value={market} onChange={(e) => setMarket(e.target.value)}>
              {Object.entries(markets).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <div>
            <div className="small muted">Quotenbereiche gelten für</div>
            <div className="row">
              {(["home", "away", "draw"] as const).map((s) => (
                <label key={s} className="small"><input type="checkbox" checked={sides.includes(s)} onChange={() => toggleSide(s)} /> {SIDE[s]}</label>
              ))}
            </div>
          </div>
          <label>Quotenbereiche (mit ; trennen)
            <textarea rows={2} value={oddsText} onChange={(e) => setOddsText(e.target.value)} className={odds ? "" : "invalid"} />
          </label>
          <label>Over-Linien (mit ; trennen, leer = keine)
            <textarea rows={2} value={lineText} onChange={(e) => setLineText(e.target.value)} className={lines ? "" : "invalid"} />
          </label>
          <div className="row">
            <label className="small"><input type="checkbox" checked={noLine} onChange={(e) => setNoLine(e.target.checked)} /> zusätzlich ohne Over-Linie</label>
            <label className="small">min. Spiele je Team <input className="cell" type="number" min={0} value={minGames} onChange={(e) => setMinGames(Number(e.target.value))} style={{ width: 60 }} /></label>
            <button className="secondary" onClick={() => { setOddsText(rangesText(DEFAULT_ODDS)); setLineText(rangesText(DEFAULT_LINES)); }}>Standard</button>
          </div>
        </div>
        <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
          <button onClick={() => run()} disabled={running || !sides.length || !odds || lines === null || !combos || !gameFilter.ids.length}>
            {running ? "Rechne …" : `${combos} Strategien erzeugen`}
          </button>
          <span className="small muted">{gameFilter.ids.length} Wettbewerbe gewählt</span>
        </div>
        {error && <div className="error" style={{ marginTop: 8 }}>{error}</div>}
      </div>

      {data && (
        <div className="panel table-wrap">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <h2 style={{ margin: 0 }}>{markets[data.market] ?? data.market}: {rows.length} von {data.rows.length} Kombinationen</h2>
            <div className="row" style={{ alignItems: "center" }}>
              <label className="small">mind. Wetten <input className="cell" type="number" min={0} value={minBets} onChange={(e) => setMinBets(Number(e.target.value))} style={{ width: 60 }} /></label>
              {data.seasons.length > 1 && (
                <label className="small">Prüf-Saison{" "}
                  <select value={data.test_season ?? ""} onChange={(e) => run(e.target.value)}>
                    {data.seasons.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
              )}
            </div>
          </div>
          <div className="small muted" style={{ margin: "4px 0 8px" }}>
            Einsatz 1 je Wette. Spaltenkopf anklicken zum Sortieren. Ampel wie bei den Strategien: Lern-Saisons gegen die
            Prüf-Saison{data.test_season ? ` ${data.test_season}` : ""}; unter 30 Wetten grau.
          </div>
          <table className="grid-table">
            <thead>
              <tr>
                <th>Quote</th><th>Over-Linie</th>
                {th("bets", "Wetten")}{th("hit_rate", "Trefferquote")}{th("avg_odds", "Ø Quote", "durchschnittliche Quote des gesetzten Marktes")}
                {th("profit", "Profit")}{th("roi", "Rendite")}
                {data.test_season && <th className="num">Prüf-Saison</th>}
                <th>Ampel</th><th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const [icon, color] = LIGHT[r.light];
                const id = saved[key(r)];
                return (
                  <tr key={key(r)} className={r.line_low === null ? "grid-noline" : ""}>
                    <td><b>{SIDE[r.side]}</b> {num(r.odds_low)} – {num(r.odds_high)}</td>
                    <td>{rangeText(r.line_low, r.line_high)}</td>
                    <td className="num">{r.bets}</td>
                    <td className="num">{pct(r.hit_rate)}<div className="tiny muted">{r.wins}/{r.losses}{r.pushes ? ` · ${r.pushes} zurück` : ""}</div></td>
                    <td className="num">{fmt(r.avg_odds, 2)}</td>
                    <td className={`num ${tone(r.profit)}`}>{r.bets ? signed(r.profit) : "–"}</td>
                    <td className={`num ${tone(r.roi)}`} title={r.roi_low !== null ? `95 %: ${pct(r.roi_low)} bis ${pct(r.roi_high)}` : undefined}>
                      {r.bets ? `${r.roi! > 0 ? "+" : ""}${fmt(r.roi! * 100, 1)} %` : "–"}
                    </td>
                    {data.test_season && (
                      <td className={`num ${tone(r.test?.roi)}`}>
                        {r.test?.bets ? `${r.test.roi! > 0 ? "+" : ""}${fmt(r.test.roi! * 100, 1)} %` : "–"}
                        <div className="tiny muted">{r.test?.bets ?? 0} W.</div>
                      </td>
                    )}
                    <td title={r.light_reason}><span style={{ color, fontSize: 16 }}>{icon}</span></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {id ? <span className="tag good">gespeichert #{id}</span> : (
                        <>
                          <button className="secondary small-btn" disabled={!r.bets} onClick={() => save(r)} title="Als Strategie speichern">Speichern</button>{" "}
                          <button className="secondary small-btn" onClick={() => navigate("/strategien", { state: { draft: strategyOf(r, data.market, markets, usedMinGames) } })}
                            title="Im Baukasten öffnen und dort weiter verfeinern">Baukasten</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
