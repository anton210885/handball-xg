import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, Competition, Game, LeagueResult, Line, TelegramStrategy, VerifyRow } from "../api";
import { useCompetition } from "../App";
import { leagueName } from "../analysisFilters";
import { fmt } from "../labels";
import { useLoad } from "../useLoad";
import { usePersistentState } from "../usePersistentState";
import { MissingLinesNotice } from "../components/MissingLines";
import { GoalLine } from "../components/GoalStatsView";
import StageTag from "../components/StageTag";
import { StatusProfit } from "../components/StatusBar";
import StrategyPopup from "../components/StrategyPopup";

const SOURCE: Record<string, string> = {
  "oddspapi-pre": "OddsPapi (vor dem Spiel)",
  "oddspapi-close": "OddsPapi (Schlusskurs)",
  access: "Access",
  manual: "von Hand",
  handballapi: "HandballAPI",
};
const DAYS = 3;  // heute, morgen, übermorgen
const DAY_NAMES = ["Heute", "Morgen", "Übermorgen"];
const MARKET: Record<string, string> = { over: "Over", under: "Under", home: "Heimsieg", draw: "Unentschieden", away: "Auswärtssieg",
  hdp_home: "Handicap Heim", hdp_away: "Handicap Gast" };
const LIGHT_ORDER: Record<string, number> = { green: 0, yellow: 1, red: 2, grey: 3 };
const LIGHT_COLOR: Record<string, string> = { green: "var(--good)", yellow: "#d4a017", red: "var(--bad)", grey: "var(--muted)" };
const LIGHT_NAME: Record<string, string> = { green: "grün", yellow: "gelb", red: "rot", grey: "grau" };

type Above = { id: number; text: string; full: string };
type Hit = { id: number; name: string; market: string; line: number | null; odds: number | null; above?: Above[] };
type Tip = { h: Hit; variants: { h: Hit; above: Above }[] };
type Medians = {
  home: number | null; home_min: number | null; home_max: number | null;
  away: number | null; away_min: number | null; away_max: number | null;
  total: number | null; total_min: number | null; total_max: number | null;
  home_total: number | null; away_total: number | null; home_games: number; away_games: number;
};
type Streak = { kind: "O" | "U" | "P" | null; length: number; last: string; over10: number; season_over: number | null;
  longest_over: number; longest_under: number; median_over: number | null; median_under: number | null;
  alarm: { level: "median" | "record"; kind: string; length: number; ref: number } | null };
type Streaks = { season: string | null; league: Streak; home: Streak | null; away: Streak | null };
type PredGame = Game & { strategies: Hit[]; league_key: string; medians: Medians | null; streaks: Streaks | null };
type Record_ = VerifyRow | undefined;
type Light = TelegramStrategy | undefined;
type LightFilter = "all" | "lit" | "telegram";

/** Quelle und Stand der Quoten als Tooltip. */
function lineTitle(line: Line | null) {
  if (!line) return "keine Quoten";
  const when = line.updated_at ? new Date(line.updated_at + "Z").toLocaleString("de-DE") : "";
  return `${SOURCE[line.source ?? ""] ?? line.source ?? ""}${when ? ` · Stand ${when}` : ""}`;
}

/** Datum „JJJJ-MM-TT“ in Moskauer Zeit, heute + offset Tage. */
function moscowDay(offset: number) {
  return new Date(Date.now() + 3 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
}

function dayTitle(day: string, index: number) {
  const d = new Date(day + "T12:00:00");
  const date = d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
  return `${DAY_NAMES[index] ?? date} · ${date}`;
}

/** „Over 58,5 @ 1,85“, „Heimsieg @ 1,45“, „Handicap Heim −3,5 @ 1,90“ */
function betText(h: Hit) {
  let s = MARKET[h.market] ?? h.market;
  if (h.line !== null && h.line !== undefined) s += ` ${h.market.startsWith("hdp") && h.line > 0 ? "+" : ""}${fmt(h.line)}`;
  return h.odds ? `${s} @ ${fmt(h.odds, 2)}` : s;
}

const signed = (v: number | null | undefined) => (v === null || v === undefined ? "–" : (v > 0 ? "+" : "") + fmt(v));
const sign = (v: number | null | undefined) => (v && v > 0 ? "pos" : v && v < 0 ? "neg" : "");
const league = (c: Competition | undefined) => (c ? `${leagueName(c)} · ${c.gender === "women" ? "Frauen" : "Männer"}` : "");

const range = (lo: number | null, hi: number | null) => (lo === null || hi === null ? "" : `(${lo}–${hi})`);

/** Median der Tore dieser Saison: erzielte Tore von Heim und Gast, Gesamttore in den Spielen beider Teams (gegen die Linie). */
function MedianLine({ g }: { g: PredGame }) {
  const m = g.medians;
  if (!m) return null;
  const line = g.line?.over_line;
  const diff = m.total !== null && line !== null && line !== undefined ? m.total - line : null;
  return (
    <div className="tiny muted" title={`Median, in Klammern Minimum–Maximum dieser Saison · Heim aus ${m.home_games}, Gast aus ${m.away_games} Spielen · `
      + `Gesamt = Gesamttore in den Spielen beider Teams (Heimteam ${fmt(m.home_total)}, Gastteam ${fmt(m.away_total)})`}>
      Median Tore (min–max): Heim <b>{fmt(m.home)}</b> {range(m.home_min, m.home_max)} · Gast <b>{fmt(m.away)}</b> {range(m.away_min, m.away_max)}
      {" "}· Gesamt <b>{fmt(m.total)}</b> {range(m.total_min, m.total_max)}
      {diff !== null && <> (<span className={sign(diff)}>{signed(diff)}</span> zur Linie)</>}
    </div>
  );
}

/** Eine Zeile Over/Under-Serie: aktuelle Serie (mit Alarm), letzte 10 als Kästchen, Over-Anteil. */
function StreakRow({ label, r, season }: { label: string; r: Streak; season: string | null }) {
  const alarm = r.alarm ? (r.alarm.level === "record" ? " 🚨" : " ⚠️") : "";
  const alarmTitle = r.alarm ? (r.alarm.level === "record" ? `länger als der Rekord (${r.alarm.ref})` : `länger als der Median der Serien (${r.alarm.ref})`) : "";
  return (
    <div className="streak-row" title={`Rekord ${r.longest_over}× Over / ${r.longest_under}× Under · Median der Serien O ${fmt(r.median_over)} / U ${fmt(r.median_under)}${alarmTitle ? ` · Alarm: ${alarmTitle}` : ""}`}>
      <span className="streak-label">{label}</span>
      <span className="streak-cur">{r.kind && r.length >= 2 ? <b>{r.length}× {r.kind === "P" ? "Push" : r.kind}</b> : <span className="muted">–</span>}{alarm}</span>
      <span className="ou-last">{[...r.last].map((x, i) => <span key={i} className={`ou-dot ou-mini ou-${x}`}>{x}</span>)}</span>
      <span className="muted" title={`Over in den letzten ${r.last.length} Spielen${r.season_over !== null && season ? ` · Over-Anteil Saison ${season}` : ""}`}>
        {r.over10}/{r.last.length}{r.season_over !== null ? ` · ${Math.round(r.season_over * 100)} %` : ""}
      </span>
    </div>
  );
}

function StreakBlock({ g }: { g: PredGame }) {
  const st = g.streaks;
  if (!st) return null;
  return (
    <div className="streak-block tiny">
      <div className="muted">Over/Under-Serien (letzte 10 · Over-Anteil {st.season ?? "Saison"})</div>
      <StreakRow label="Liga" r={st.league} season={st.season} />
      {st.home && <StreakRow label="🏠" r={st.home} season={st.season} />}
      {st.away && <StreakRow label="✈️" r={st.away} season={st.season} />}
    </div>
  );
}

/** Bilanz der Strategie im Verifikator (echte Tipps seit dem Start). */
function recordText(r: Record_) {
  if (!r || !r.settled) return null;
  const cur = r.current_kind && r.current >= 2 ? ` · aktuell ${r.current}× ${r.current_kind === "win" ? "gewonnen" : "verloren"}` : "";
  return `${r.wins}–${r.losses}${r.pushes ? `–${r.pushes}` : ""} · ${r.profit >= 0 ? "+" : ""}${fmt(r.profit, 2)}${cur}`;
}

const resultText = (r: LeagueResult) => `${r.wins}–${r.losses}${r.pushes ? `–${r.pushes}` : ""}`;
const money = (v: number) => `${v >= 0 ? "+" : ""}${fmt(v, 2)}`;

/** Ergebnis der Strategie nur in der Liga dieses Spiels, über alle Saisons (Backtest); auf Wunsch mit den einzelnen Saisons. */
function LeagueLine({ light, g, seasons = false }: { light: Light; g: PredGame; seasons?: boolean }) {
  if (!light?.leagues) return null;  // Ampeln werden noch berechnet
  const r = light.leagues[g.league_key];
  if (!r) return <div className="tiny muted league-line">Diese Liga: noch keine Wetten</div>;
  const perSeason = r.seasons.map((s) => `${s.season}: ${resultText(s)} (${money(s.profit)})`);
  return (
    <div className="tiny league-line" title={`Diese Strategie nur in dieser Liga, alle Saisons (gewonnen–verloren${r.pushes ? "–Push" : ""})\n${perSeason.join("\n")}`}>
      <span className="muted">Diese Liga:</span> <b>{resultText(r)}</b>
      {r.hit_rate !== null && <> · {Math.round(r.hit_rate * 100)} %</>}
      {" "}· <b className={sign(r.profit)}>{money(r.profit)}</b>
      {r.roi !== null && <span className="muted"> · ROI {(r.roi * 100).toFixed(1)} %</span>}
      {seasons && <div className="muted">{perSeason.join(" · ")}</div>}
    </div>
  );
}

/** Tipps eines Spiels: Varianten unter ihrer Hauptstrategie – es ist dieselbe Wette, kein zusätzlicher Tipp.
 *  Ist die Hauptstrategie ausgefiltert, übernimmt die nächste sichtbare. */
function groupTips(hits: Hit[]): Tip[] {
  const shown = new Set(hits.map((h) => h.id));
  const heads = new Map<number, Tip>();
  for (const h of hits) if (!h.above?.some((a) => shown.has(a.id))) heads.set(h.id, { h, variants: [] });
  for (const h of hits) {
    const above = heads.has(h.id) ? undefined : h.above?.find((a) => heads.has(a.id));
    if (above) heads.get(above.id)!.variants.push({ h, above });
  }
  return [...heads.values()];
}

/** Status im Backtest: aktuelle Serie und wie die nächste Wette nach so einer Serie bisher ausging. */
function StatusLine({ light }: { light: Light }) {
  const st = light?.status;
  if (!st) return null;
  const a = st.after;
  return (
    <div className="tiny" title="Backtest über alle beendeten Spiele. „Danach bisher“ = Ergebnis der jeweils nächsten Wette nach einer gleich langen Serie">
      Serie im Backtest: <b className={st.kind === "win" ? "pos" : "neg"}>{st.length}× {st.kind === "win" ? "gewonnen" : "verloren"}</b>
      {a ? <> · danach bisher {a.wins}–{a.losses}, <b className={sign(a.profit)}>{money(a.profit)}</b>
        {a.roi !== null && <> · ROI {(a.roi * 100).toFixed(1)} %</>} <span className="muted">({a.bets} {a.bets === 1 ? "Wette" : "Wetten"}{a.bets < 30 ? ", wenig" : ""})</span></>
        : <span className="muted"> · so eine Serie gab es vor einer Wette noch nie</span>}
      {!!st.after_losses?.length && (
        <div className="after-losses">
          <span className="muted">Nächstes Spiel nach Verlusten:</span>
          {st.after_losses.map((r) => (
            <span key={r.length} className={`loss-step${st.kind === "loss" && Math.min(st.length, st.max) === r.length ? " now" : ""}`}
              title={`Nach ${r.length === st.max ? "mindestens " : ""}${r.length}× verloren in Folge auf das nächste Spiel gesetzt: ${r.wins} gewonnen, ${r.losses} verloren${r.roi !== null ? `, ROI ${(r.roi * 100).toFixed(1)} %` : ""}`}>
              {r.length}×{r.length === st.max ? "+" : ""} verloren → <b className={sign(r.profit)}>{money(r.profit)}</b> <span className="muted">({r.wins}–{r.losses})</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Dot({ light }: { light: Light }) {
  if (!light) return <span className="muted">●</span>;
  return <span style={{ color: LIGHT_COLOR[light.light] }} title={`Ampel ${LIGHT_NAME[light.light] ?? light.light}`}>●</span>;
}

export default function PredictionsPage() {
  const { competitions } = useCompetition();
  const { data, error, loading } = useLoad(() => api.predictions(undefined, DAYS), []);
  // Ampeln und Telegram-Auswahl kommen getrennt – die Seite erscheint, bevor sie berechnet sind
  const lightsRes = useLoad(() => api.telegramStrategies(), []);
  const verifyRes = useLoad(() => api.verifyOverview(), []);
  const records = useMemo(() => Object.fromEntries((verifyRes.data?.strategies ?? []).map((s) => [s.id, s])) as Record<number, VerifyRow>,
    [verifyRes.data]);
  const [day, setDay] = usePersistentState<string | null>("pred.day", null);
  const [view, setView] = usePersistentState<"games" | "strategies">("pred.view", "games");
  const [onlyTips, setOnlyTips] = usePersistentState("pred.onlyTips", false);
  const [lightFilter, setLightFilter] = usePersistentState<LightFilter>("pred.lights", "all");
  const [strategyId, setStrategyId] = useState<number | null>(null);

  const days = Array.from({ length: DAYS }, (_, i) => moscowDay(i));
  const activeDay = day && days.includes(day) ? day : null;  // gespeicherter Tag kann veraltet sein
  const comp = Object.fromEntries(competitions.map((c) => [c.id, c]));
  const lights = useMemo(() => Object.fromEntries((lightsRes.data?.strategies ?? []).map((s) => [s.id, s])), [lightsRes.data]);
  const keep = (h: Hit) => {
    const l = lights[h.id];
    if (lightFilter === "lit") return !!l && (l.light === "green" || l.light === "yellow");
    if (lightFilter === "telegram") return !!l?.sent;
    return true;
  };
  const games = ((data ?? []) as PredGame[]).map((g) => ({ ...g, strategies: g.strategies.filter(keep)
    .sort((a, b) => (LIGHT_ORDER[lights[a.id]?.light ?? "grey"] ?? 9) - (LIGHT_ORDER[lights[b.id]?.light ?? "grey"] ?? 9)) }));
  const byDay = days.map((d) => games.filter((g) => g.start.slice(0, 10) === d));
  const inDays = games.filter((g) => !activeDay || g.start.slice(0, 10) === activeDay);
  const withTips = inDays.filter((g) => g.strategies.length).length;
  const shownDays = days.map((d, i) => ({ d, i, list: byDay[i].filter((g) => !onlyTips || g.strategies.length) }))
    .filter((x) => !activeDay || x.d === activeDay);

  return (
    <>
      <div className="topbar">
        <h1>Prognosen</h1>
        <span className="muted small hide-m">
          Alle offenen Spiele von heute, morgen und übermorgen (Moskauer Zeit), alle Ligen · Werte aus den bisherigen Spielen beider Teams ·
          Maus über eine Quote zeigt Quelle und Stand
        </span>
      </div>
      <MissingLinesNotice />
      <div className="seg" style={{ marginBottom: 8 }}>
        <button className={view === "games" ? "" : "secondary"} onClick={() => setView("games")}>Spiele</button>
        <button className={view === "strategies" ? "" : "secondary"} onClick={() => setView("strategies")}>Strategien</button>
      </div>
      <div className="row" style={{ marginBottom: 8, flexWrap: "wrap", gap: 6 }}>
        <button className={activeDay === null ? "" : "secondary"} onClick={() => setDay(null)}>Alle ({games.length})</button>
        {days.map((d, i) => (
          <button key={d} className={activeDay === d ? "" : "secondary"} onClick={() => setDay(d)}>{DAY_NAMES[i]} ({byDay[i].length})</button>
        ))}
      </div>
      <div className="row small" style={{ marginBottom: 12, flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        {view === "games" && (
          <label><input type="checkbox" checked={onlyTips} onChange={(e) => setOnlyTips(e.target.checked)} /> nur Spiele mit Tipp ({withTips})</label>
        )}
        <label>
          Strategien:{" "}
          <select value={lightFilter} onChange={(e) => setLightFilter(e.target.value as LightFilter)}>
            <option value="all">alle</option>
            <option value="lit">nur grün/gelb</option>
            <option value="telegram">nur die per Telegram</option>
          </select>
        </label>
        {lightsRes.loading && <span className="muted">Ampeln werden berechnet …</span>}
      </div>
      {error && <div className="error">{error}</div>}
      {loading && <div className="muted">Lade …</div>}
      {!loading && !error && games.length === 0 && (
        <div className="note">Keine offenen Spiele in den nächsten drei Tagen. Spielpläne kommen über „Daten-Import“.</div>
      )}

      {!loading && view === "strategies" && (
        <StrategyView games={inDays} days={days} comp={comp} lights={lights} records={records} onStrategy={setStrategyId} />
      )}

      {!loading && view === "games" && shownDays.map(({ d, i, list }) => (
        <div key={d} className="panel table-wrap">
          <h2>{dayTitle(d, i)} <span className="muted small">– {list.length} {list.length === 1 ? "Spiel" : "Spiele"}</span></h2>
          {list.length === 0 ? <div className="small muted">{onlyTips ? "Keine Tipps." : "Keine offenen Spiele."}</div> : (
            <>
              <div className="show-m">
                {list.map((g) => <GameCard key={g.id} g={g} c={comp[g.competition_id]} lights={lights} records={records} onStrategy={setStrategyId} />)}
              </div>
              <GameTable list={list} comp={comp} lights={lights} records={records} onStrategy={setStrategyId} />
            </>
          )}
        </div>
      ))}
      {strategyId !== null && <StrategyPopup id={strategyId} onClose={() => setStrategyId(null)} />}
    </>
  );
}

/** Ein Tipp: Ampel, Wette, Strategie – Tippen öffnet die Ergebnisse der Strategie. */
function TipLine({ h, g, light, record, onStrategy, showName = true }: { h: Hit; g: PredGame; light: Light; record: Record_; onStrategy: (id: number) => void; showName?: boolean }) {
  const rec = recordText(record);
  return (
    <button className="tip-line" onClick={() => onStrategy(h.id)} title={`#${h.id} ${h.name}${rec ? ` · Verifikator ${rec}` : ""} – Ergebnisse dieser Strategie anzeigen`}>
      <Dot light={light} /> <b>{betText(h)}</b>
      {light?.sent && <span title="kommt per Telegram"> 📨</span>}
      <span className="muted tiny tip-name"> #{h.id}{showName ? ` ${h.name}` : ""}</span>
      {rec && showName && <span className="tiny tip-rec"> · <span className={sign(record?.profit)}>{rec}</span></span>}
      <StatusProfit record={record} light={light} />
      <LeagueLine light={light} g={g} />
    </button>
  );
}

/** Alle Tipps eines Spiels, Varianten als Zusatzzeile. */
function Tips({ g, lights, records, onStrategy, showName = true }: { g: PredGame; lights: Record<number, TelegramStrategy>; records: Record<number, VerifyRow>; onStrategy: (id: number) => void; showName?: boolean }) {
  return (
    <>
      {groupTips(g.strategies).map(({ h, variants }) => (
        <div key={h.id}>
          <TipLine h={h} g={g} light={lights[h.id]} record={records[h.id]} onStrategy={onStrategy} showName={showName} />
          {variants.map(({ h: v, above }) => (
            <button key={v.id} className="tip-line tip-variant" onClick={() => onStrategy(v.id)}
              title={`#${v.id} ${v.name}\nVariante von #${h.id}: ${above.full}\nDieselbe Wette, kein zusätzlicher Tipp`}>
              <span className="tiny">↳ <Dot light={lights[v.id]} /> auch #{v.id}{lights[v.id]?.sent ? " 📨" : ""} <span className="muted">{above.text}</span></span>
              <StatusProfit record={records[v.id]} light={lights[v.id]} />
              <LeagueLine light={lights[v.id]} g={g} />
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

function GameCard({ g, c, lights, records, onStrategy }: { g: PredGame; c: Competition | undefined; lights: Record<number, TelegramStrategy>; records: Record<number, VerifyRow>; onStrategy: (id: number) => void }) {
  const f = g.features;
  const line = g.line;
  const hasLine = line?.over_line !== null && line?.over_line !== undefined;
  return (
    <div className={"game-card" + (g.strategies.length ? " has-tip" : "")}>
      <div className="muted tiny">{g.start.slice(11, 16)} · {league(c)}</div>
      <div><Link to={`/spiele/${g.id}`}><b>{g.home.name} – {g.away.name}</b></Link> <StageTag game={g} /></div>
      <Tips g={g} lights={lights} records={records} onStrategy={onStrategy} />
      <div className="card-stats small">
        <span>erw. <b>{fmt(f?.pred_total)}</b> Tore{hasLine && <> · Linie {fmt(line?.over_line)} <b className={sign(f?.pred_total_minus_line)}>{signed(f?.pred_total_minus_line)}</b></>}</span>
        <span className="muted">{fmt(f?.pred_home)} : {fmt(f?.pred_away)}</span>
      </div>
      <MedianLine g={g} />
      <StreakBlock g={g} />
      {line && (
        <div className="card-stats tiny muted">
          {hasLine && <span>O {fmt(line.odds_over, 2)} · U {fmt(line.odds_under, 2)}</span>}
          {line.odds_home && <span>1 {fmt(line.odds_home, 2)} · X {fmt(line.odds_draw, 2)} · 2 {fmt(line.odds_away, 2)}</span>}
          {line.hdp_line !== null && line.hdp_line !== undefined && <span>HC {signed(line.hdp_line)}</span>}
        </div>
      )}
    </div>
  );
}

function GameTable({ list, comp, lights, records, onStrategy }: { list: PredGame[]; comp: Record<number, Competition>; lights: Record<number, TelegramStrategy>; records: Record<number, VerifyRow>; onStrategy: (id: number) => void }) {
  return (
    <table className="hide-m">
      <thead>
        <tr>
          <th>Zeit</th><th>Liga</th><th>Spiel</th><th>Strategien</th>
          <th className="num">erw. Heim</th><th className="num">erw. Gast</th><th className="num">erw. gesamt</th>
          <th className="num">Over-Linie</th><th className="num">Differenz</th>
          <th className="num">Over</th><th className="num">Under</th><th className="num">1</th><th className="num">X</th><th className="num">2</th>
          <th className="num">Handicap</th>
        </tr>
      </thead>
      <tbody>
        {list.map((g) => {
          const diff = g.features?.pred_total_minus_line;
          const line = g.line;
          const c = comp[g.competition_id];
          // Over/Under-Quote nur zusammen mit einer Linie zeigen (sonst ist es der Platzhalter 1,80)
          const hasLine = line?.over_line !== null && line?.over_line !== undefined;
          const odds = (v: number | null | undefined) => <td className="num" title={lineTitle(line)}>{v ? fmt(v, 2) : "–"}</td>;
          return (
            <tr key={g.id}>
              <td>{g.start.slice(11, 16)}</td>
              <td className="small">{c ? <>{leagueName(c)}<div className="muted">{c.gender === "women" ? "Frauen" : "Männer"}</div></> : "–"}</td>
              <td>
                <Link to={`/spiele/${g.id}`}>{g.home.name} – {g.away.name}</Link> <StageTag game={g} />
                <MedianLine g={g} />
                <StreakBlock g={g} />
              </td>
              <td>
                <Tips g={g} lights={lights} records={records} onStrategy={onStrategy} showName={false} />
              </td>
              <td className="num">{fmt(g.features?.pred_home)}</td>
              <td className="num">{fmt(g.features?.pred_away)}</td>
              <td className="num"><b>{fmt(g.features?.pred_total)}</b></td>
              <td className="num">{fmt(line?.over_line)}</td>
              <td className={`num ${sign(diff)}`}>{signed(diff)}</td>
              {odds(hasLine ? line?.odds_over : null)}
              {odds(hasLine ? line?.odds_under : null)}
              {odds(line?.odds_home)}
              {odds(line?.odds_draw)}
              {odds(line?.odds_away)}
              <td className="num" title={lineTitle(line)}>{line?.hdp_line !== null && line?.hdp_line !== undefined ? signed(line.hdp_line) : "–"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Je Strategie ihre Tipps der gewählten Tage – sortiert nach Ampel, dann nach Anzahl Tipps. */
function StrategyView({ games, days, comp, lights, records, onStrategy }: {
  games: PredGame[]; days: string[]; comp: Record<number, Competition>; lights: Record<number, TelegramStrategy>; records: Record<number, VerifyRow>; onStrategy: (id: number) => void;
}) {
  const groups = new Map<number, { hit: Hit; tips: { g: PredGame; h: Hit }[] }>();
  for (const g of games) {
    for (const h of g.strategies) {
      const grp = groups.get(h.id) ?? { hit: h, tips: [] };
      grp.tips.push({ g, h });
      groups.set(h.id, grp);
    }
  }
  const list = [...groups.values()].sort((a, b) =>
    (LIGHT_ORDER[lights[a.hit.id]?.light ?? "grey"] ?? 9) - (LIGHT_ORDER[lights[b.hit.id]?.light ?? "grey"] ?? 9)
    || b.tips.length - a.tips.length || a.hit.id - b.hit.id);
  if (!list.length) return <div className="note">Keine Strategie hat in diesem Zeitraum einen Tipp.</div>;
  const dayName = (iso: string) => DAY_NAMES[days.indexOf(iso.slice(0, 10))] ?? iso.slice(0, 10);
  return (
    <>
      {list.map(({ hit, tips }) => {
        const l = lights[hit.id];
        const rec = records[hit.id];
        return (
          <div key={hit.id} className="panel strat-group">
            <button className="strat-head" onClick={() => onStrategy(hit.id)} title="Ergebnisse dieser Strategie anzeigen">
              <Dot light={l} /> <b>#{hit.id} {hit.name}</b>
              <div className="muted tiny">
                {MARKET[hit.market] ?? hit.market}
                {l && <> · Ampel {LIGHT_NAME[l.light] ?? l.light}{l.roi !== null && <> · ROI <span className={sign(l.roi)}>{(l.roi * 100).toFixed(1)} %</span></>} · {l.bets} Wetten</>}
                {l?.sent && " · 📨 Telegram"}
                {" · "}{tips.length} {tips.length === 1 ? "Tipp" : "Tipps"}
              </div>
              <div className="tiny">
                {rec && rec.settled ? (
                  <>Verifikator: {rec.settled} Tipps · {rec.wins} gewonnen / {rec.losses} verloren{rec.pushes ? ` / ${rec.pushes} Push` : ""}
                    {" · "}Profit <b className={sign(rec.profit)}>{rec.profit >= 0 ? "+" : ""}{fmt(rec.profit, 2)}</b>
                    {rec.hit_rate !== null && <> · Trefferquote {Math.round(rec.hit_rate * 100)} %</>}
                    {rec.current_kind && rec.current >= 2 && <> · aktuell <b className={rec.current_kind === "win" ? "pos" : "neg"}>{rec.current}× {rec.current_kind === "win" ? "gewonnen" : "verloren"}</b></>}
                    {rec.open ? ` · ${rec.open} offen` : ""}</>
                ) : <span className="muted">Verifikator: noch keine abgerechneten Tipps</span>}
              </div>
              <StatusProfit record={rec} light={l} />
              <StatusLine light={l} />
              <GoalLine g={l?.goals} />
            </button>
            {tips.map(({ g, h }) => (
              <div key={g.id} className="strat-tip">
                <div className="muted tiny">{dayName(g.start)} {g.start.slice(11, 16)} · {league(comp[g.competition_id])}</div>
                <div><Link to={`/spiele/${g.id}`}>{g.home.name} – {g.away.name}</Link></div>
                <div className="small">
                  <b>{betText(h)}</b>
                  {!!h.above?.length && <span className="muted" title={h.above[0].full}> · auch bei Hauptstrategie #{h.above[0].id}</span>}
                  {g.features?.pred_total !== undefined && g.features?.pred_total !== null && (
                    <span className="muted"> · erw. {fmt(g.features.pred_total)} Tore{g.line?.over_line != null && <> ({signed(g.features.pred_total_minus_line)})</>}</span>
                  )}
                </div>
                <LeagueLine light={l} g={g} seasons />
                <MedianLine g={g} />
                <StreakBlock g={g} />
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}
