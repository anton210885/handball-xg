import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, Stage, Competition, GridDetail, GridResult, GridRow, GridSums, Strategy, ThresholdMetric as GridMetric } from "../api";
import { useCompetition } from "../App";
import { leagueName } from "../analysisFilters";
import { useGameFilter } from "../components/GameFilter";
import OuMetricCompare from "../components/OuMetricCompare";
import { nameLabel, Names } from "../components/ConditionEditor";
import { parseRanges, rangesText } from "../components/StrategyBreakdown";
import { fmt, pct } from "../labels";
import { useLoad } from "../useLoad";
import { usePersistentState } from "../usePersistentState";

type Range = [number, number];
const DEFAULT_ODDS: Range[] = [[1.1, 1.3], [1.31, 1.5], [1.51, 1.7], [1.71, 1.9]];
const DEFAULT_LINES: Range[] = [[35.5, 40], [40.5, 44.5], [45.5, 50], [50.5, 54.5], [55, 59.5], [60.5, 63], [63.5, 99]];
const MIN_GAMES = [0, 2, 3, 5, 10, 15, 20];
const SIDE: Record<string, string> = { home: "Heimquote", away: "Gastquote", draw: "Quote X" };
const GENDER: Record<string, string> = { men: "Männer", women: "Frauen" };
const LIGHT: Record<GridRow["light"], [string, string]> = {
  green: ["●", "var(--good)"], yellow: ["●", "var(--warn)"], red: ["●", "var(--bad)"], grey: ["○", "var(--muted)"],
};
// Standard-Metriken, die in den Details immer vollständig gezeigt werden (ohne Doppelte: pred_margin_gk = difference_expGoals_with_GK_power,
// pred_margin = difference_expGoal, pred_total_gk_minus_line = differenceSum_expGoals_with_GK_power_to_over usw.)
const FOCUS_GROUPS: [string, string[]][] = [
  ["xG-Differenz Heim − Gast", ["pred_margin_gk", "difference_expGoals_with_GK", "pred_margin", "difference_avgXG",
    "last5_Games_difference_expGoals_with_GK", "last5_Games_difference_XG", "fair_margin", "ml_margin",
    "pred_margin_plus_hdp", "fair_margin_plus_hdp"]],
  ["Erwartete Tore gegen Over-Linie", ["pred_total_gk_minus_line", "differenceSum_expGoals_with_GK_to_over", "pred_total_minus_line",
    "differenceSum_avgXG_to_over", "pred_total_gk_last5_minus_line", "last5_Games_differenceSum_XG_to_over"]],
];
const FOCUS = FOCUS_GROUPS.flatMap(([, n]) => n);
const STAGE: Record<Stage, string> = { all: "Alle Spiele", league: "Gruppenspiele / Hauptrunde", knockout: "KO-Phase / Playoff" };
type SortKey = "order" | "bets" | "hit_rate" | "avg_odds" | "profit" | "roi";
type GroupBy = "odds" | "min_games" | "none";

const num = (x: number) => String(x).replace(".", ",");
const rangeText = (lo: number | null, hi: number | null) => (lo === null || hi === null ? "ohne Over-Linie" : `${num(lo)} – ${num(hi)}`);
const signed = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${fmt(v, d)}`);
const roiText = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${fmt(v * 100, 1)} %`);
const tone = (v: number | null | undefined) => (v ? (v > 0 ? "pos" : "neg") : "");
const gamesText = (n: number) => (n ? `ab ${n} Spielen` : "alle Spiele");
const key = (r: GridRow) => `${r.min_games}|${r.side}|${r.odds_low}|${r.line_low}`;

/** Auswahl, mit der die Kombinationen erzeugt wurden – geht mit in den Baukasten. */
export type Origin = { stage: Stage; gender: string; league: string; seasons: string[]; excludeErrors: boolean };

function strategyOf(r: GridRow, market: string, markets: Record<string, string>, o: Origin): Strategy {
  const m = (markets[market] ?? market).replace(/\s*\(.*\)/, "");
  const line = r.line_low === null ? "ohne Over" : `Over ${rangeText(r.line_low, r.line_high)}`;
  const rules = [...r.rules];
  // Geschlecht und Liga als Bedingungen, damit Speichern und Baukasten dieselben Spiele nehmen
  if (o.gender !== "all") rules.push({ formula: `sex == '${o.gender}'` });
  if (o.league !== "all") rules.push({ formula: `league == '${o.league.replace(/'/g, "")}'` });
  // „ab n Spielen“ als Spielbereich n–99 für Heim- und Gastteam (im Baukasten als Bereich sichtbar und änderbar)
  if (r.min_games) {
    for (const side of ["home_games", "away_games"]) {
      rules.push({ formula: `${side} >= ${r.min_games}` }, { formula: `${side} <= 99` });
    }
  }
  const extra = [
    o.gender !== "all" ? GENDER[o.gender] ?? o.gender : "",
    o.league !== "all" ? o.league : "",
    o.stage === "knockout" ? "KO" : o.stage === "league" ? "Hauptrunde" : "",
  ].filter(Boolean).map((x) => ` · ${x}`).join("");
  return {
    name: `${m} · ${SIDE[r.side]} ${num(r.odds_low)}–${num(r.odds_high)} · ${line}${r.min_games ? ` · ab ${r.min_games} Sp.` : ""}${extra}`,
    market, rules, min_games: 0, stake: 1, min_odds: null, max_odds: null,
  };
}

/** Quoten- und Linienbereich einer gespeicherten Strategie, gelesen aus Bedingungen wie „home >= 1.31“, „over <= 54.5“. */
type Bounds = { lo: number; hi: number };
type SavedRange = { s: Strategy; odds: Record<string, Bounds>; line: Bounds | null; extra: number; sex?: string; stage?: Stage };
const SEX_RE = /^\s*sex\s*==\s*['"](men|women)['"]\s*$/;
const STAGE_RE = /^\s*tour\s*(<|==)\s*40\s*$/;
const RANGE_RE = /^\s*(home|away|Draw|over)\s*(>=|<=|>|<)\s*(-?\d+(?:[.,]\d+)?)\s*$/;
const BASIC_RE = /^\s*(sex|league|tour|home_games|away_games)\b/;
const SIDE_KEY: Record<string, string> = { home: "home", away: "away", Draw: "draw", over: "over" };
const ruleText = (r: Strategy["rules"][number]) => r.formula ?? `${r.feature} ${r.op} ${r.value}`;

function savedRange(s: Strategy): SavedRange {
  const b: Record<string, Bounds> = {};
  let extra = 0;
  let sex: string | undefined, stage: Stage | undefined;
  for (const r of s.rules) {
    const f = ruleText(r);
    const m = f.match(RANGE_RE);
    const sx = f.match(SEX_RE), st = f.match(STAGE_RE);
    if (sx) sex = sx[1];
    else if (st) stage = st[1] === "<" ? "league" : "knockout";
    else if (m) {
      const k = SIDE_KEY[m[1]], v = Number(m[3].replace(",", "."));
      b[k] ??= { lo: -Infinity, hi: Infinity };
      if (m[2].startsWith(">")) b[k].lo = Math.max(b[k].lo, v); else b[k].hi = Math.min(b[k].hi, v);
    } else if (!BASIC_RE.test(f)) extra++;
  }
  const { over, ...odds } = b;
  return { s, odds, line: over ?? null, extra, sex, stage };
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.011;
/** Gespeicherte Strategien im selben Markt, deren Quotenbereich (gleiche Seite) und Over-Linie diese Kombination treffen.
 *  Ist oben ein Geschlecht bzw. eine Spielart gewählt, zählen Strategien nur für das andere Geschlecht / die andere Spielart nicht;
 *  ✓ nur, wenn auch diese gleich sind (ohne Bedingung = gilt für alle = Überschneidung). */
function existingFor(r: GridRow, market: string, list: SavedRange[], o?: Origin): { exact: SavedRange[]; overlap: SavedRange[] } {
  const gender = o?.gender ?? "all", stage = o?.stage ?? "all";
  const exact: SavedRange[] = [], overlap: SavedRange[] = [];
  for (const x of list) {
    if (x.s.market !== market) continue;
    const o = x.odds[r.side];
    if (!o || o.lo > r.odds_high || o.hi < r.odds_low) continue;
    const rowLine = r.line_low === null || r.line_high === null ? null : { lo: r.line_low, hi: r.line_high };
    if (rowLine && x.line && (x.line.lo > rowLine.hi || x.line.hi < rowLine.lo)) continue;
    if (gender !== "all" && x.sex && x.sex !== gender) continue;
    if (stage !== "all" && x.stage && x.stage !== stage) continue;
    const sameGroup = (gender === "all" || x.sex === gender) && (stage === "all" || x.stage === stage);
    const sameOdds = near(o.lo, r.odds_low) && near(o.hi, r.odds_high);
    const sameLine = rowLine ? !!x.line && near(x.line.lo, rowLine.lo) && near(x.line.hi, rowLine.hi) : !x.line;
    (sameOdds && sameLine && sameGroup ? exact : overlap).push(x);
  }
  const order = (a: SavedRange, b: SavedRange) => Number(!!a.s.archived) - Number(!!b.s.archived) || (b.s.id ?? 0) - (a.s.id ?? 0);
  return { exact: exact.sort(order), overlap: overlap.sort(order) };
}

/** Status für die Navigation in den Baukasten: Entwurf plus Spielauswahl (Gruppe, Liga, Saisons). */
const builderState = (draft: Strategy, o: Origin, main?: Strategy) =>
  ({ draft, main, filter: { gender: o.gender, league: o.league, seasons: o.seasons, excludeErrors: o.excludeErrors } });

/** Zeile mit Wetten, Treffer, Ø Quote, Profit, Rendite aus Rohsummen. */
function SumCells({ s }: { s: GridSums }) {
  const decided = s.bets - s.pushes;
  const roi = s.bets ? s.profit / s.bets : null;
  return (
    <>
      <td className="num">{s.bets}</td>
      <td className="num">{decided ? pct(s.wins / decided) : "–"}<div className="tiny muted">{s.wins}/{decided - s.wins}</div></td>
      <td className="num">{s.bets ? fmt(s.odds_sum / s.bets, 2) : "–"}</td>
      <td className={`num ${tone(s.profit)}`}>{s.bets ? signed(s.profit) : "–"}</td>
      <td className={`num ${tone(roi)}`}>{roiText(roi)}</td>
    </>
  );
}

function add(a: GridSums | undefined, b: GridSums): GridSums {
  if (!a) return { bets: b.bets, wins: b.wins, pushes: b.pushes, profit: b.profit, odds_sum: b.odds_sum };
  return { bets: a.bets + b.bets, wins: a.wins + b.wins, pushes: a.pushes + b.pushes, profit: a.profit + b.profit, odds_sum: a.odds_sum + b.odds_sum };
}

/** Welche Metriken bei dieser Kombination am meisten Profit bringen: beste Schwelle je Metrik (Lern-Saisons), geprüft auf der Prüf-Saison.
 *  Auf Knopfdruck klappt unter einer Metrik auf, was eine zweite Metrik zusätzlich bringt. */
function MetricInfluence({ strategy, bets, compIds, excludeErrors, names, origin }: {
  strategy: Strategy; bets: number; compIds: number[]; excludeErrors: boolean; names: Names; origin: Origin;
}) {
  const navigate = useNavigate();
  const [second, setSecond] = usePersistentState<string | null>("auto.second", null);
  const minBets = Math.max(10, Math.min(30, Math.floor(bets / 4)));
  const d = useLoad(() => api.strategyThresholds(strategy, compIds, excludeErrors, null, minBets, FOCUS), [JSON.stringify(strategy.rules), strategy.min_games, minBets, compIds.join(",")]);
  if (d.error) return <div className="error">{d.error}</div>;
  if (!d.data) return <div className="muted small">Suche die Metriken mit dem meisten Einfluss …</div>;
  const r = d.data;
  const top = r.metrics.slice(0, 10);
  const focusBy = new Map((r.focus ?? []).map((x) => [x.name, x]));
  const line = (m: GridMetric, rank: number | null, rowKey = m.name) => {
    const id = `${strategy.name}|${rowKey}`;
    const isOpen = second === id;
    return (
    <Fragment key={rowKey}>
    <tr className={isOpen ? "second-open" : ""}>
      <td className="num muted">{rank ?? "–"}</td>
      <td><b>{nameLabel(m.name, names)}</b> {m.op === ">=" ? "≥" : "≤"} <b>{num(m.value)}</b>
        {" "}<button className={isOpen ? "small-btn" : "secondary small-btn"} aria-expanded={isOpen}
          title="Zeigen, was passiert, wenn zu dieser Metrik noch eine zweite dazukommt" onClick={() => setSecond(isOpen ? null : id)}>
          {isOpen ? "▾" : "+"} 2. Metrik</button>
        <div className="tiny muted"><code>{m.formula}</code></div></td>
      <td className={`num ${tone(m.gain)}`} title={`Profit Lern-Saisons mit Bedingung ${signed(m.learn.profit)} − ohne Bedingung ${signed(r.base.learn.profit)}`}>{signed(m.gain)}</td>
      <td className="num" title={`Profit Lern-Saisons mit Bedingung: ${signed(m.learn.profit)}`}><span className={tone(m.learn.roi)}>{roiText(m.learn.roi)}</span><div className="tiny muted">{m.learn.bets} von {r.base.learn.bets} W.</div></td>
      {r.test_season && <td className="num">{m.test?.bets ? <span className={tone(m.test.roi)}>{roiText(m.test.roi)}</span> : "–"}<div className="tiny muted">{m.test?.bets ?? 0} W.</div></td>}
      <td className="num" title={`Alle Saisons (Lern + Prüf) mit Bedingung: ${m.total.bets} Wetten, Rendite ${roiText(m.total.roi)}`}>
        <b className={tone(m.total.profit)}>{signed(m.total.profit)}</b><div className="tiny muted">{roiText(m.total.roi)} · {m.total.bets} W.</div></td>
      <td title={m.light_reason}><span style={{ color: LIGHT[m.light][1], fontSize: 16 }}>{LIGHT[m.light][0]}</span></td>
      <td><button className="secondary small-btn" title="Strategie mit dieser zusätzlichen Bedingung im Baukasten öffnen"
        onClick={() => navigate("/strategien", { state: builderState({ ...strategy, name: "", rules: [...strategy.rules, { formula: m.formula }] }, origin) })}>Baukasten</button></td>
    </tr>
    {isOpen && (
      <tr className="second-row"><td colSpan={r.test_season ? 8 : 7}>
        <SecondMetric key={m.formula} strategy={strategy} first={m} compIds={compIds} excludeErrors={excludeErrors} names={names} origin={origin} />
      </td></tr>
    )}
    </Fragment>
    );
  };
  return (
    <div style={{ marginTop: 12 }}>
      <h4>Metriken mit dem meisten Einfluss auf den Profit</h4>
      <div className="tiny muted" style={{ marginBottom: 4 }}>
        Je Metrik die beste zusätzliche Bedingung, gesucht auf den Lern-Saisons (mind. {r.min_bets} Wetten)
        {r.test_season ? `, geprüft auf ${r.test_season}` : ""}. <b>„+ Profit Lern“</b> = Profit auf den Lern-Saisons mit Bedingung minus ohne Bedingung
        ({signed(r.base.learn.profit)} auf {r.base.learn.bets} Wetten) – inklusive vermiedener Verluste.
        <b>„Profit gesamt“</b> = Profit mit Bedingung über alle Saisons (Lern + Prüf); ohne Bedingung {signed(r.base.total.profit)} auf {r.base.total.bets} Wetten.
        Rang unter {r.tested} Metriken.
      </div>
      <table>
        <thead><tr><th className="num">Rang</th><th>Bedingung</th><th className="num" title="Mehr Profit auf den Lern-Saisons als ohne die Bedingung">+ Profit Lern</th><th className="num">Lern-Saisons</th>
          {r.test_season && <th className="num">Prüf-Saison</th>}<th className="num" title="Profit mit Bedingung über alle Saisons">Profit gesamt</th><th>Ampel</th><th></th></tr></thead>
        <tbody>
          {top.map((m, i) => line(m, i + 1))}
          {FOCUS_GROUPS.map(([title, list]) => (
            <Fragment key={title}>
              <tr className="grid-group"><td colSpan={8}><b>{title}</b> <span className="tiny muted">(Standard-Metriken, immer gezeigt)</span></td></tr>
              {list.map((n) => {
                const x = focusBy.get(n);
                return x?.metric ? line(x.metric, x.rank, `f-${n}`) : (
                  <tr key={`f-${n}`}><td className="num muted">–</td><td>{nameLabel(n, names)} <div className="tiny muted"><code>{n}</code></div></td>
                    <td colSpan={6} className="muted small">zu wenig Wetten mit diesem Wert oder keine Schwelle sortiert Spiele aus</td></tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type SecondSort = "rank" | "learn" | "test" | "total";

/** Zweite Metrik: die erste bleibt als feste Bedingung, dazu je weiterer Metrik die beste Schwelle – alles verglichen mit „nur die erste“. */
function SecondMetric({ strategy, first, compIds, excludeErrors, names, origin }: {
  strategy: Strategy; first: GridMetric; compIds: number[]; excludeErrors: boolean; names: Names; origin: Origin;
}) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [all, setAll] = useState(false);
  const [sort, setSort] = usePersistentState<SecondSort>("auto.secondSort", "rank");
  const base: Strategy = { ...strategy, rules: [...strategy.rules, { formula: first.formula }] };
  const minBets = Math.max(10, Math.min(30, Math.floor(first.learn.bets / 4)));
  const d = useLoad(() => api.strategyThresholds(base, compIds, excludeErrors, null, minBets, [], 1000),
    [JSON.stringify(base.rules), strategy.min_games, minBets, compIds.join(",")]);
  const title = `${nameLabel(first.name, names)} ${first.op === ">=" ? "≥" : "≤"} ${num(first.value)}`;
  if (d.error) return <div className="error">{d.error}</div>;
  if (!d.data) return <div className="muted small">Rechne jede zweite Metrik zu „{title}“ …</div>;
  const r = d.data;
  // Die erste Metrik selbst nicht noch einmal anbieten; Metriken mit genau demselben Ergebnis (zwei Namen für dasselbe) bekommen denselben Rang
  const same = (m: GridMetric) => [m.op, m.learn.bets, m.learn.profit, m.total.bets, m.total.profit].join("|");
  const ranks = new Map<string, number>();
  const everything = r.metrics.filter((m) => m.name !== first.name).map((m) => {
    const known = ranks.get(same(m));
    if (known === undefined) ranks.set(same(m), ranks.size + 1);
    return { m, rank: known ?? ranks.size, copy: known !== undefined };
  });
  const ranked = everything.filter((x) => !x.copy);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = (words.length ? everything : ranked).filter(({ m }) => { const t = `${m.name} ${nameLabel(m.name, names)}`.toLowerCase(); return words.every((w) => t.includes(w)); });
  // Sortiert wird die ganze Liste, erst danach auf die ersten 10 gekürzt; ohne Prüf-Saison gilt der Rang
  const by = sort === "test" && !r.test_season ? "rank" : sort;
  const value = (m: GridMetric) => (by === "total" ? m.total.profit : by === "learn" ? m.learn.roi : m.test?.bets ? m.test.roi : null) ?? -Infinity;
  const sorted = by === "rank" ? found : [...found].sort((a, b) => { const x = value(a.m), y = value(b.m); return x === y ? a.rank - b.rank : y > x ? 1 : -1; });
  const shown = all || words.length ? sorted : sorted.slice(0, 10);
  const th = (k: SecondSort, label: string, title: string) => { const active = by === k; return (
    <th className={`num sortable${active ? " sorted" : ""}`} title={title} aria-sort={active ? (k === "rank" ? "ascending" : "descending") : undefined}>
      <button className="th-btn" onClick={() => setSort(k)}>{label}{active ? (k === "rank" ? " ▲" : " ▼") : ""}</button></th>
  ); };
  const better = ranked.filter(({ m }) => m.total.profit > r.base.total.profit).length;
  const cell = (p: { roi: number | null; bets: number } | null, of?: number) => (
    <td className="num">{p?.bets ? <span className={tone(p.roi)}>{roiText(p.roi)}</span> : "–"}<div className="tiny muted">{p?.bets ?? 0}{of !== undefined ? ` von ${of}` : ""} W.</div></td>
  );
  return (
    <div className="second-metric">
      <h4>Zweite Metrik zu „{title}“</h4>
      {ranked.length === 0 ? (
        <div className="small muted">Keine zweite Metrik möglich: Es müssen mindestens {r.min_bets} Wetten auf den Lern-Saisons übrig bleiben (jetzt {r.base.learn.bets}).</div>
      ) : (
        <>
          <div className="tiny muted" style={{ marginBottom: 6 }}>
            Beide Bedingungen gelten zusammen, mind. {r.min_bets} Wetten auf den Lern-Saisons. Der Unterschied zählt gegen „nur die erste Metrik“.
            {" "}{better} von {ranked.length} verschiedenen Bedingungen bringen über alle Saisons mehr Profit.
            {r.base.total.bets < 100 && <> <b>Achtung:</b> bei nur {r.base.total.bets} Wetten passt fast immer irgendeine Metrik zufällig gut.</>}
          </div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Metrik suchen …" aria-label="Zweite Metrik suchen" style={{ marginBottom: 6, maxWidth: 260 }} />
          <table>
            <thead><tr>{th("rank", "Rang", "Nach Rang sortieren: meister Profit auf den Lern-Saisons zuerst")}<th>Zweite Bedingung</th>
              {th("learn", "Lern-Saisons", "Nach Rendite der Lern-Saisons sortieren")}
              {r.test_season && th("test", "Prüf-Saison", "Nach Rendite der Prüf-Saison sortieren")}
              {th("total", "Profit gesamt", "Nach Profit über alle Saisons sortieren")}
              <th className="num" title="Profit gesamt mit beiden Metriken minus nur mit der ersten (gleiche Reihenfolge wie Profit gesamt)">Unterschied</th><th>Ampel</th><th></th></tr></thead>
            <tbody>
              <tr className="funnel-normal">
                <td></td><td><b>Nur die erste Metrik</b></td>{cell(r.base.learn)}{r.test_season && cell(r.base.test)}
                <td className="num"><b className={tone(r.base.total.profit)}>{signed(r.base.total.profit)}</b><div className="tiny muted">{roiText(r.base.total.roi)} · {r.base.total.bets} W.</div></td>
                <td></td><td></td><td></td>
              </tr>
              {shown.map(({ m, rank }) => {
                const diff = m.total.profit - r.base.total.profit;
                return (
                  <tr key={m.name}>
                    <td className="num muted">{rank}</td>
                    <td><b>{nameLabel(m.name, names)}</b> {m.op === ">=" ? "≥" : "≤"} <b>{num(m.value)}</b><div className="tiny muted"><code>{m.formula}</code></div></td>
                    {cell(m.learn, r.base.learn.bets)}
                    {r.test_season && cell(m.test, r.base.test?.bets)}
                    <td className="num"><b className={tone(m.total.profit)}>{signed(m.total.profit)}</b><div className="tiny muted">{roiText(m.total.roi)} · {m.total.bets} W.</div></td>
                    <td className={`num ${tone(diff)}`}>{signed(diff)}</td>
                    <td title={m.light_reason}><span style={{ color: LIGHT[m.light][1], fontSize: 16 }}>{LIGHT[m.light][0]}</span></td>
                    <td><button className="secondary small-btn" title="Strategie mit beiden Bedingungen im Baukasten öffnen"
                      onClick={() => navigate("/strategien", { state: builderState({ ...base, name: "", rules: [...base.rules, { formula: m.formula }] }, origin, base) })}>Baukasten</button></td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={8} className="muted small">Keine passende Metrik – entweder anders geschrieben oder zu wenig Wetten.</td></tr>}
            </tbody>
          </table>
          {!words.length && ranked.length > 10 && (
            <button className="link-btn small" onClick={() => setAll(!all)}>{all ? "nur die ersten 10" : `alle ${ranked.length} zeigen`}</button>
          )}
        </>
      )}
    </div>
  );
}

/** Eine Kombination aufgeteilt nach Geschlecht, Liga und Saison. */
/** Bereits gespeicherte Strategien für diesen Bereich – zum Öffnen im Baukasten. */
function Existing({ found }: { found: { exact: SavedRange[]; overlap: SavedRange[] } }) {
  const navigate = useNavigate();
  if (!found.exact.length && !found.overlap.length) return <div className="small muted" style={{ marginBottom: 8 }}>Für diesen Bereich gibt es noch keine gespeicherte Strategie.</div>;
  const item = (x: SavedRange) => (
    <li key={x.s.id}>
      <button className="link-btn" onClick={() => navigate("/strategien", { state: { draft: x.s } })} title="Im Baukasten öffnen">#{x.s.id} {x.s.name}</button>
      {x.s.archived && <span className="tag"> archiviert</span>}
      {x.extra > 0 && <span className="small muted"> · {x.extra} weitere Bedingung{x.extra > 1 ? "en" : ""}</span>}
    </li>
  );
  return (
    <div className="existing">
      {found.exact.length > 0 && <><b>Schon gespeichert (gleicher Quoten- und Linienbereich)</b><ul>{found.exact.map(item)}</ul></>}
      {found.overlap.length > 0 && <><b>Überschneidet sich mit</b><ul>{found.overlap.map(item)}</ul></>}
    </div>
  );
}

function Detail({ row, market, markets, compIds, excludeErrors, competitions, names, origin }: {
  row: GridRow; market: string; markets: Record<string, string>; compIds: number[]; excludeErrors: boolean; competitions: Competition[]; names: Names; origin: Origin;
}) {
  const [gender, setGender] = useState("all");
  const genders = useMemo(() => {
    const set = new Set(compIds);
    return [...new Set(competitions.filter((c) => set.has(c.id)).map((c) => c.gender))].sort();
  }, [compIds, competitions]);
  const ids = useMemo(() => {
    if (gender === "all") return compIds;
    const set = new Set(competitions.filter((c) => c.gender === gender).map((c) => c.id));
    return compIds.filter((id) => set.has(id));
  }, [gender, compIds, competitions]);
  const stage = origin.stage;
  // Im Detail gewähltes Geschlecht gilt auch für den Baukasten
  const detailOrigin = useMemo(() => (gender === "all" ? origin : { ...origin, gender }), [origin, gender]);
  const strategy = useMemo(() => strategyOf(row, market, markets, detailOrigin), [row, market, markets, detailOrigin]);
  const d = useLoad<GridDetail>(() => api.strategyGridDetail({
    competition_ids: ids, exclude_errors: excludeErrors, market, side: row.side,
    odds_range: [row.odds_low, row.odds_high],
    line_range: row.line_low === null || row.line_high === null ? null : [row.line_low, row.line_high],
    min_games: row.min_games, stage,
  }), [key(row), ids.join(","), stage]);
  const groups = useMemo(() => {
    const comp = new Map(competitions.map((c) => [c.id, c]));
    const gender: Record<string, GridSums> = {};
    const league: Record<string, { name: string; gender: string; sums: GridSums }> = {};
    for (const c of d.data?.competitions ?? []) {
      const info = comp.get(c.competition_id);
      const g = info?.gender ?? "?";
      const name = info ? leagueName(info) : `Wettbewerb ${c.competition_id}`;
      gender[g] = add(gender[g], c);
      const k = `${name}|${g}`;
      league[k] = { name, gender: g, sums: add(league[k]?.sums, c) };
    }
    return {
      gender: Object.entries(gender).sort((a, b) => b[1].bets - a[1].bets),
      league: Object.values(league).sort((a, b) => b.sums.bets - a.sums.bets),
    };
  }, [d.data, competitions]);

  const picker = genders.length > 1 && (
    <div className="row" style={{ alignItems: "center", marginBottom: 8 }}>
      <span className="small muted">Details für</span>
      <div className="seg">
        {["all", ...genders].map((g) => (
          <button key={g} className={gender === g ? "" : "secondary"} onClick={() => setGender(g)}>{g === "all" ? "Alle" : GENDER[g] ?? g}</button>
        ))}
      </div>
    </div>
  );
  if (d.error) return <>{picker}<div className="error">{d.error}</div></>;
  if (!d.data) return <>{picker}<div className="muted small">Lade Aufteilung …</div></>;
  if (!d.data.total.bets) return <>{picker}<div className="muted small">Keine Wetten {gender === "all" ? "" : `bei den ${GENDER[gender] ?? gender}`} in dieser Kombination.</div></>;
  const influence = <MetricInfluence strategy={strategy} bets={d.data.total.bets} compIds={ids} excludeErrors={excludeErrors} names={names} origin={detailOrigin} />;
  const head = <><th className="num">Wetten</th><th className="num">Treffer</th><th className="num">Ø Quote</th><th className="num">Profit</th><th className="num">Rendite</th></>;
  const funnel = d.data.funnel ?? [];
  const normal = funnel.find((s) => s.key === "market");
  return (
    <>
    {picker}
    <h4>Wie viele Spiele bleiben übrig?</h4>
    <table className="funnel-table">
      <thead><tr><th>Schritt</th><th className="num">Spiele</th><th className="num" title="Anteil an allen Spielen mit Quote (normal)">Anteil</th>
        <th className="num">Treffer</th><th className="num">Ø Quote</th><th className="num">Profit</th><th className="num">Rendite</th></tr></thead>
      <tbody>
        {funnel.map((s, i) => {
          const last = i === funnel.length - 1;
          return (
            <tr key={s.key} className={last ? "funnel-last" : s.key === "market" ? "funnel-normal" : ""}>
              <td style={{ paddingLeft: 6 + i * 12 }}>{i > 0 ? "↳ " : ""}{s.label}</td>
              <td className="num"><b>{s.games.toLocaleString("de-CH")}</b></td>
              <td className="num muted">{normal && normal.games && s.key !== "finished" ? `${fmt((s.games / normal.games) * 100, 1)} %` : ""}</td>
              <td className="num">{s.hit_rate !== undefined ? pct(s.hit_rate) : ""}</td>
              <td className="num">{s.avg_odds !== undefined ? fmt(s.avg_odds, 2) : ""}</td>
              <td className={`num ${tone(s.profit)}`}>{s.profit !== undefined && s.games ? signed(s.profit) : ""}</td>
              <td className={`num ${tone(s.roi)}`}>{s.roi !== undefined ? roiText(s.roi) : ""}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
    <div className="tiny muted" style={{ margin: "4px 0 10px" }}>
      „Normal“ = auf jedes Spiel mit Quote setzen (Einsatz 1). Jede Zeile darunter zeigt, was nach dem nächsten Filter übrig bleibt
      und ob es besser ist als normal.
    </div>
    <div className="grid-detail">
      <div>
        <h4>Nach Geschlecht</h4>
        <table>
          <thead><tr><th></th>{head}</tr></thead>
          <tbody>
            {groups.gender.map(([g, s]) => <tr key={g}><td>{GENDER[g] ?? g}</td><SumCells s={s} /></tr>)}
          </tbody>
        </table>
        <h4>Nach Saison</h4>
        <table>
          <thead><tr><th></th>{head}</tr></thead>
          <tbody>
            {d.data.seasons.map((s) => <tr key={s.season}><td>{s.season}</td><SumCells s={s} /></tr>)}
          </tbody>
        </table>
      </div>
      <div>
        <h4>Nach Liga</h4>
        <table>
          <thead><tr><th>Liga</th>{head}</tr></thead>
          <tbody>
            {groups.league.map((l) => (
              <tr key={`${l.name}|${l.gender}`}>
                <td>{l.name} <span className="tag">{GENDER[l.gender] ?? l.gender}</span></td>
                <SumCells s={l.sums} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
    {influence}
    </>
  );
}

/** Strategien automatisch erzeugen: alle Kombinationen aus Quotenbereich, Over-Linie und Mindest-Spielen für einen Markt. */
export default function AutoStrategiesPage() {
  const navigate = useNavigate();
  const { competitions } = useCompetition();
  const meta = useLoad(() => api.meta(), []);
  const markets = meta.data?.markets ?? {};
  const names: Names = useMemo(() => {
    const out: Names = {};
    for (const [k, d] of Object.entries(meta.data?.feature_details ?? {})) out[k] = { label: d.label, description: d.description };
    for (const [k, l] of Object.entries(meta.data?.features ?? {})) out[k] ??= { label: l };
    return out;
  }, [meta.data]);
  const gameFilter = useGameFilter(competitions, (c) => c.finished > 0, "auto");

  const [market, setMarket] = usePersistentState("auto.market", "home");
  const [stage, setStage] = usePersistentState<Stage>("auto.stage", "all");
  const [sides, setSides] = usePersistentState<string[]>("auto.sides", ["home", "away"]);
  const [oddsText, setOddsText] = usePersistentState("auto.oddsText", rangesText(DEFAULT_ODDS));
  const [lineText, setLineText] = usePersistentState("auto.lineText", rangesText(DEFAULT_LINES));
  const [noLine, setNoLine] = usePersistentState("auto.noLine", true);
  const [minGames, setMinGames] = usePersistentState<number[]>("auto.minGames", [5, 10, 15, 20]);
  const [minBets, setMinBets] = usePersistentState("auto.minBets", 0);
  const [sort, setSort] = usePersistentState<SortKey>("auto.sort", "order");
  const [groupBy, setGroupBy] = usePersistentState<GroupBy>("auto.groupBy", "odds");
  const [data, setData] = usePersistentState<GridResult | null>("auto.data", null);
  const [query, setQuery] = usePersistentState<{ ids: number[]; origin: Origin } | null>("auto.query", null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = usePersistentState<Record<string, number>>("auto.saved", {});
  const [open, setOpen] = usePersistentState<string | null>("auto.open", null);
  // Beim Zurückkommen (z. B. aus dem Baukasten) wieder an dieselbe Stelle scrollen
  useEffect(() => {
    const y = Number(sessionStorage.getItem("auto.scroll") || 0);
    if (y) setTimeout(() => window.scrollTo(0, y), 50);
    const remember = () => sessionStorage.setItem("auto.scroll", String(window.scrollY));
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, []);
  // Gespeicherte Strategien, um Bereiche zu markieren, die es schon gibt
  const stored = useLoad(() => api.strategies(), [JSON.stringify(saved)]);
  const ranges = useMemo(() => (stored.data ?? []).map(savedRange), [stored.data]);
  const foundFor = (r: GridRow) => existingFor(r, data!.market, ranges, query?.origin);

  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const odds = parseRanges(oddsText);
  const lines = lineText.trim() ? parseRanges(lineText) : [];
  const combos = (odds?.length ?? 0) * sides.length * minGames.length * ((lines?.length ?? 0) + (noLine ? 1 : 0));

  const run = async (testSeason: string | null = null) => {
    if (!odds) return setError("Quotenbereiche nicht lesbar, z. B. „1,1 bis 1,3; 1,31 bis 1,5“");
    if (lines === null) return setError("Over-Linien nicht lesbar, z. B. „45,5 bis 50; 50,5 bis 54,5“");
    setRunning(true); setError(null);
    try {
      const res = await api.strategyGrid({
        competition_ids: gameFilter.ids, exclude_errors: gameFilter.excludeErrors, market, odds_sides: sides,
        odds_ranges: odds, line_ranges: lines, with_no_line: noLine, min_games: minGames, test_season: testSeason, stage,
      });
      setData(res); setSaved({}); setOpen(null);
      setQuery({ ids: gameFilter.ids, origin: { stage, gender: gameFilter.gender, league: gameFilter.league, seasons: gameFilter.seasons, excludeErrors: gameFilter.excludeErrors } });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };

  // Gruppen: je Quotenbereich (und Mindest-Spiele) bzw. je Mindest-Spiele; innerhalb sortiert
  const groups = useMemo(() => {
    const list = (data?.rows ?? []).filter((r) => r.bets >= minBets);
    const sorted = sort === "order" ? list : [...list].sort((a, b) => ((b[sort] ?? -1e9) as number) - ((a[sort] ?? -1e9) as number));
    if (groupBy === "none") return [{ id: "all", title: null as string | null, first: null as GridRow | null, rows: sorted }];
    const map = new Map<string, { id: string; title: string | null; first: GridRow | null; rows: GridRow[] }>();
    for (const r of sorted) {
      const id = groupBy === "odds" ? `${r.min_games}|${r.side}|${r.odds_low}` : `${r.min_games}`;
      const title = groupBy === "odds"
        ? `${SIDE[r.side]} ${num(r.odds_low)} – ${num(r.odds_high)} · ${gamesText(r.min_games)}`
        : gamesText(r.min_games);
      if (!map.has(id)) map.set(id, { id, title, first: r, rows: [] });
      map.get(id)!.rows.push(r);
    }
    return [...map.values()];
  }, [data, minBets, sort, groupBy]);

  const save = async (r: GridRow) => {
    try {
      const res: any = await api.saveStrategy(strategyOf(r, data!.market, markets, query!.origin));
      setSaved({ ...saved, [key(r)]: res?.id });
    } catch (e: any) {
      setError(e.message);
    }
  };

  const multiMin = (data?.rows ?? []).some((r) => r.min_games !== data!.rows[0].min_games);
  const cols = 10 + (multiMin && groupBy === "none" ? 1 : 0) + (data?.test_season ? 1 : 0);
  const th = (k: SortKey, label: string, title?: string) => (
    <th className="num" title={title} onClick={() => setSort(sort === k ? "order" : k)} style={{ cursor: "pointer" }}>
      {label}{sort === k ? " ▼" : ""}
    </th>
  );

  return (
    <>
      <div className="topbar"><h1>Auto-Strategien</h1></div>
      <div className="panel">
        <div className="small muted" style={{ marginBottom: 8 }}>
          Rechnet für einen Markt jede Kombination aus Quotenbereich, Over-Linie und Mindest-Spielen durch. Beispiel Heimsieg:
          zuerst alle Bereiche der <b>Heimquote</b> mit jeder Over-Linie, dann dieselben Bereiche der <b>Gastquote</b>, jeweils
          zusätzlich <b>ohne Over-Linie</b>. Gesetzt wird immer auf den gewählten Markt.
        </div>
        {gameFilter.ui}
        <div className="row" style={{ alignItems: "center", marginTop: 8 }}>
          <b className="small">Spielart</b>
          <div className="seg">
            {(Object.keys(STAGE) as Stage[]).map((k) => (
              <button key={k} className={stage === k ? "" : "secondary"} onClick={() => setStage(k)}>{STAGE[k]}</button>
            ))}
          </div>
        </div>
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
                <label key={s} className="small"><input type="checkbox" checked={sides.includes(s)} onChange={() => setSides(toggle(sides, s))} /> {SIDE[s]}</label>
              ))}
            </div>
          </div>
          <label>Quotenbereiche (mit ; trennen)
            <textarea rows={2} value={oddsText} onChange={(e) => setOddsText(e.target.value)} className={odds ? "" : "invalid"} />
          </label>
          <label>Over-Linien (mit ; trennen, leer = keine)
            <textarea rows={2} value={lineText} onChange={(e) => setLineText(e.target.value)} className={lines ? "" : "invalid"} />
          </label>
          <div>
            <div className="small muted">Beide Teams mindestens … Spiele (mehrere wählbar, jede wird einzeln gerechnet)</div>
            <div className="row">
              {MIN_GAMES.map((n) => (
                <label key={n} className="small"><input type="checkbox" checked={minGames.includes(n)}
                  onChange={() => setMinGames(toggle(minGames, n).sort((a, b) => a - b))} /> {n ? `ab ${n}` : "alle"}</label>
              ))}
            </div>
          </div>
          <div className="row">
            <label className="small"><input type="checkbox" checked={noLine} onChange={(e) => setNoLine(e.target.checked)} /> zusätzlich ohne Over-Linie</label>
            <button className="secondary" onClick={() => { setOddsText(rangesText(DEFAULT_ODDS)); setLineText(rangesText(DEFAULT_LINES)); }}>Standard</button>
          </div>
        </div>
        <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
          <button onClick={() => run()} disabled={running || !sides.length || !minGames.length || !odds || lines === null || !combos || !gameFilter.ids.length}>
            {running ? "Rechne …" : `${combos} Strategien erzeugen`}
          </button>
          <span className="small muted">{gameFilter.ids.length} Wettbewerbe gewählt</span>
        </div>
        {error && <div className="error" style={{ marginTop: 8 }}>{error}</div>}
      </div>

      {data && query && (
        <div className="panel table-wrap">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <h2 style={{ margin: 0 }}>{markets[data.market] ?? data.market}{query.origin.stage !== "all" ? ` · ${STAGE[query.origin.stage]}` : ""}: {data.rows.length} Kombinationen</h2>
            <div className="row" style={{ alignItems: "center" }}>
              <label className="small">Gruppieren{" "}
                <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
                  <option value="odds">nach Quote</option>
                  <option value="min_games">nach Mindest-Spielen</option>
                  <option value="none">nicht gruppieren</option>
                </select>
              </label>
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
            Einsatz 1 je Wette. Spaltenkopf anklicken zum Sortieren (innerhalb der Gruppe). Die Gruppenzeile zeigt, wie viele
            Spiele es mit dieser Quote insgesamt gibt (jede Linie). „Details“ teilt eine Zeile nach Geschlecht, Liga und Saison auf.
            Ampel: Lern-Saisons gegen die Prüf-Saison{data.test_season ? ` ${data.test_season}` : ""}; unter 30 Wetten grau.
          </div>
          <table className="grid-table">
            <thead>
              <tr>
                <th>Quote</th><th>Over-Linie</th>
                {multiMin && groupBy === "none" && <th>Spiele je Team</th>}
                {th("bets", "Wetten")}{th("hit_rate", "Trefferquote")}{th("avg_odds", "Ø Quote", "durchschnittliche Quote des gesetzten Marktes")}
                {th("profit", "Profit")}{th("roi", "Rendite")}
                {data.test_season && <th className="num">Prüf-Saison</th>}
                <th title="Gibt es dafür schon eine gespeicherte Strategie? ✓ = gleicher Quoten- und Linienbereich (und gleiches Geschlecht / gleiche Spielart, falls oben gewählt), ≈ = überschneidet sich. Strategien nur für das andere Geschlecht oder die andere Spielart zählen nicht.">Vorhanden</th>
                <th>Ampel</th><th></th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.id}>
                  {g.title && g.first && (
                    <tr className="grid-group">
                      <td colSpan={cols}>
                        <b>{g.title}</b>
                        {groupBy === "odds" && (
                          <span className="small"> · <b>{g.first.group_bets}</b> Spiele mit dieser Quote · Profit{" "}
                            <span className={tone(g.first.group_profit)}>{signed(g.first.group_profit)}</span> · Rendite{" "}
                            <span className={tone(g.first.group_roi)}>{roiText(g.first.group_roi)}</span></span>
                        )}
                        {groupBy === "min_games" && <span className="small muted"> · {g.rows.length} Kombinationen</span>}
                      </td>
                    </tr>
                  )}
                  {g.rows.map((r) => {
                    const [icon, color] = LIGHT[r.light];
                    const id = saved[key(r)];
                    const isOpen = open === key(r);
                    const found = foundFor(r);
                    const active = found.exact.filter((x) => !x.s.archived);
                    return (
                      <Fragment key={key(r)}>
                        <tr className={`${r.line_low === null ? "grid-noline" : ""} ${isOpen ? "selected" : ""} ${active.length ? "grid-exists" : ""}`}>
                          <td><b>{SIDE[r.side]}</b> {num(r.odds_low)} – {num(r.odds_high)}</td>
                          <td>{rangeText(r.line_low, r.line_high)}</td>
                          {multiMin && groupBy === "none" && <td>{gamesText(r.min_games)}</td>}
                          <td className="num">{r.bets}</td>
                          <td className="num">{pct(r.hit_rate)}<div className="tiny muted">{r.wins}/{r.losses}{r.pushes ? ` · ${r.pushes} zurück` : ""}</div></td>
                          <td className="num">{fmt(r.avg_odds, 2)}</td>
                          <td className={`num ${tone(r.profit)}`}>{r.bets ? signed(r.profit) : "–"}</td>
                          <td className={`num ${tone(r.roi)}`} title={r.roi_low !== null ? `95 %: ${pct(r.roi_low)} bis ${pct(r.roi_high)}` : undefined}>
                            {r.bets ? roiText(r.roi) : "–"}
                          </td>
                          {data.test_season && (
                            <td className={`num ${tone(r.test?.roi)}`}>
                              {r.test?.bets ? roiText(r.test.roi) : "–"}
                              <div className="tiny muted">{r.test?.bets ?? 0} W.</div>
                            </td>
                          )}
                          <td style={{ whiteSpace: "nowrap" }}>
                            {found.exact.length > 0 && (
                              <button className={`tag tag-btn ${active.length ? "good" : ""}`} onClick={() => setOpen(key(r))}
                                title={found.exact.map((x) => `#${x.s.id} ${x.s.name}${x.s.archived ? " (archiviert)" : ""}`).join("\n")}>
                                ✓ {active.length ? `#${active[0].s.id}` : "archiviert"}{found.exact.length > 1 ? ` +${found.exact.length - 1}` : ""}
                              </button>
                            )}
                            {found.overlap.length > 0 && (
                              <button className="tag tag-btn" onClick={() => setOpen(key(r))}
                                title={"Überschneidet sich mit:\n" + found.overlap.map((x) => `#${x.s.id} ${x.s.name}${x.s.archived ? " (archiviert)" : ""}`).join("\n")}>
                                ≈ {found.overlap.length}
                              </button>
                            )}
                          </td>
                          <td title={r.light_reason}><span style={{ color, fontSize: 16 }}>{icon}</span></td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            <button className="secondary small-btn" disabled={!r.bets} onClick={() => setOpen(isOpen ? null : key(r))}>
                              {isOpen ? "Details ▲" : "Details"}
                            </button>{" "}
                            {id ? <span className="tag good">gespeichert #{id}</span> : (
                              <>
                                <button className="secondary small-btn" disabled={!r.bets} onClick={() => save(r)} title="Als Strategie speichern">Speichern</button>{" "}
                                <button className="secondary small-btn" onClick={() => navigate("/strategien", { state: builderState(strategyOf(r, data.market, markets, query.origin), query.origin) })}
                                  title="Im Baukasten öffnen und dort weiter verfeinern">Baukasten</button>
                              </>
                            )}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="grid-detail-row">
                            <td colSpan={cols}>
                              <Existing found={found} />
                              <Detail row={r} market={data.market} markets={markets} compIds={query.ids} excludeErrors={query.origin.excludeErrors} competitions={competitions}
                                names={names} origin={query.origin} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <OuMetricCompare ids={gameFilter.ids} excludeErrors={gameFilter.excludeErrors} seasons={gameFilter.seasons} names={names}
        featureKeys={Object.keys(meta.data?.features ?? {})} />
    </>
  );
}
