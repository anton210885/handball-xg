import { api, StatusOverviewRow } from "../api";
import { fmt } from "../labels";
import { useLoad } from "../useLoad";
import { usePersistentState } from "../usePersistentState";

type Kind = "steps" | "loss" | "win" | "now";
type Sort = "profit" | "roi" | "diff" | "bets";
type Sums = { bets: number; wins: number; losses: number; profit: number };
const WORD = { win: "gewonnen", loss: "verloren", steps: "verloren" };
const FEW = 30;
const tone = (v: number | null) => (v && v > 0 ? "pos" : v && v < 0 ? "neg" : "");
const signed = (v: number) => `${v > 0 ? "+" : ""}${fmt(v, 2)}`;
const pctText = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${fmt(v * 100, 1)} %`);

/** Alle aktiven Strategien nach Status filtern: Profit der nächsten Wette nach der gewählten Serie. */
export default function StatusFilter({ markets, onPick, version }: { markets: Record<string, string>; onPick: (id: number) => void; version: unknown }) {
  const d = useLoad(() => (version ? api.strategiesStatus() : Promise.resolve(null)), [version]);
  return (
    <div className="panel">
      <h2>Nach Status filtern</h2>
      {d.error && <div className="error">{d.error}</div>}
      {!d.data && !d.error && <div className="muted small">Rechne …</div>}
      {d.data && <StatusExplorer data={d.data} markets={markets} onPick={onPick} name="status"
        source="Backtest aller aktiven Strategien über alle Ligen und Saisons, ohne Spiele mit Datenfehlern (die Auswahl ganz oben gilt hier nicht)." />}
    </div>
  );
}

/** Auswahl des Status mit Gesamtprofit und Liste je Strategie; `name` trennt die gemerkte Auswahl der Seiten. */
export function StatusExplorer({ data, markets, onPick, source, name, few = 10 }: {
  data: StatusOverviewRow[]; markets: Record<string, string>; onPick: (id: number) => void; source: string; name: string; few?: number;
}) {
  const [kind, setKind] = usePersistentState<Kind>(`${name}.view`, "steps");
  const [length, setLength] = usePersistentState(`${name}.length`, 1);
  const [atLeast, setAtLeast] = usePersistentState(`${name}.atLeast`, false);
  const [onlyNow, setOnlyNow] = usePersistentState(`${name}.onlyNow`, false);
  const [minBets, setMinBets] = usePersistentState(`${name}.minBets`, few);
  const [market, setMarket] = usePersistentState(`${name}.market`, "");
  const [sort, setSort] = usePersistentState<Sort>(`${name}.sort`, "profit");
  const max = data[0]?.max ?? 10;
  const open = atLeast || length === max;  // die längste Stufe heißt immer „ab“

  /** Passt eine Serie zur Auswahl? Bei „aktueller Status“ gilt die eigene Serie der Strategie. */
  const fits = (s: StatusOverviewRow, k: string | null, n: number) =>
    kind === "now" ? k === s.current.kind && Math.min(n, max) === Math.min(s.current.length, max)
      : k === kind && (open ? n >= length : n === length);
  const list = data.filter((s) => (!market || s.market === market) && (kind === "now" ? !!s.current.kind : !onlyNow || fits(s, s.current.kind, s.current.length)))
    .map((s) => {
      const sum = s.rows.filter((r) => fits(s, r.kind, r.length)).reduce<Sums>((a, r) =>
        ({ bets: a.bets + r.bets, wins: a.wins + r.wins, losses: a.losses + r.losses, profit: a.profit + r.profit }), { bets: 0, wins: 0, losses: 0, profit: 0 });
      const roi = sum.bets ? sum.profit / (sum.bets * s.stake) : null;
      const all = s.total.bets ? s.total.profit / (s.total.bets * s.stake) : null;
      return { s, ...sum, roi, all, diff: roi !== null && all !== null ? roi - all : null };
    });
  const shown = list.filter((x) => x.bets >= Math.max(minBets, 1)).sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity) || a.s.id - b.s.id);
  const plus = list.filter((x) => x.profit > 0).length;
  const used = list.filter((x) => x.bets > 0);
  const total = add(used);
  const label = kind === "now" ? "dem aktuellen Status der Strategie" : `${open ? "mind. " : ""}${length}× ${WORD[kind]}`;
  const th = (k: Sort, text: string, title: string) => (
    <th className={`num sortable${sort === k ? " sorted" : ""}`} title={title} aria-sort={sort === k ? "descending" : undefined}>
      <button className="th-btn" onClick={() => setSort(k)}>{text}{sort === k ? " ▼" : ""}</button></th>
  );
  return (
    <div className="status-filter">
      <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <div className="seg">
          {([["steps", "alle Verlust-Stufen"], ["loss", "verloren"], ["win", "gewonnen"], ["now", "aktueller Status"]] as const).map(([k, t]) => (
            <button key={k} className={kind === k ? "" : "secondary"} onClick={() => setKind(k)}>{t}</button>
          ))}
        </div>
        {(kind === "loss" || kind === "win") && (
          <>
            <div className="seg seg-wrap" role="group" aria-label="Serienlänge">
              {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
                <button key={n} className={length === n ? "" : "secondary"} onClick={() => setLength(n)}>{n === max ? `${n}+` : `${n}×`}</button>
              ))}
            </div>
            <label className="small"><input type="checkbox" checked={open} disabled={length === max} onChange={(e) => setAtLeast(e.target.checked)} /> oder mehr</label>
            <label className="small"><input type="checkbox" checked={onlyNow} onChange={(e) => setOnlyNow(e.target.checked)} /> nur Strategien, die gerade so stehen</label>
          </>
        )}
        <label className="small">mind. <select value={minBets} onChange={(e) => setMinBets(Number(e.target.value))}>
          {[0, 5, 10, 20, 30, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> Wetten</label>
        <select value={market} onChange={(e) => setMarket(e.target.value)} aria-label="Markt">
          <option value="">alle Märkte</option>
          {Object.entries(markets).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      {kind === "steps" && <LossSteps rows={data.filter((s) => !market || s.market === market)} max={max} minBets={minBets} markets={markets} onPick={onPick} source={source} />}
      {kind !== "steps" && (
        <>
          <div className="note status-total" style={{ marginBottom: 8 }}>
            <div className="small">Gesamter Profit der nächsten Wette nach <b>{label}</b></div>
            {total.bets ? <>
              <b className={`big ${tone(total.profit)}`}>{signed(total.profit)}</b>
              <div className="small">{total.bets} Wetten · {total.wins}–{total.losses} · {Math.round((total.wins / Math.max(1, total.wins + total.losses)) * 100)} % Treffer
                {" "}· {signed((total.profit / total.bets) * 100)} je 100 Wetten{total.bets < FEW && " · wenig"}</div>
              <div className="small muted">aus {used.length} {used.length === 1 ? "Strategie" : "Strategien"}, davon {plus} im Plus</div>
            </> : <b>noch keine Wette nach diesem Status</b>}
          </div>
          {used.length > shown.length && <div className="small muted" style={{ marginBottom: 6 }}>
            {used.length - shown.length} mit unter {minBets} Wetten {shown.length ? "fehlen in der Liste" : "sind ausgeblendet"}, zählen aber im Gesamtprofit mit. Mit „mind. 0“ siehst du alle.</div>}
          {shown.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 480, overflowY: "auto" }}>
              <table>
                <thead><tr><th>Strategie</th>{th("bets", "Wetten", "So oft folgte eine Wette auf diesen Status")}<th className="num">Treffer</th>
                  {th("profit", "Profit", "Profit dieser Wetten")}{th("roi", "Rendite", "Rendite dieser Wetten")}
                  {th("diff", "gegen alle", "Rendite nach diesem Status minus Rendite aller Wetten der Strategie, in Prozentpunkten")}</tr></thead>
                <tbody>
                  {shown.map(({ s, bets, wins, losses, profit, roi, all, diff }) => (
                    <tr key={s.id}>
                      <td><a href="#" onClick={(e) => { e.preventDefault(); onPick(s.id); }}>{s.name || `Strategie ${s.id}`}</a>
                        <div className="tiny muted">#{s.id} · {(markets[s.market] ?? s.market).replace(/ \(.*\)/, "")}
                          {s.current.kind && <> · jetzt <span className={s.current.kind === "win" ? "pos" : "neg"}>{s.current.length}× {WORD[s.current.kind]}</span></>}</div></td>
                      <td className="num">{bets}{bets < FEW && <div className="tiny muted">wenig</div>}</td>
                      <td className="num">{wins + losses ? `${Math.round((wins / (wins + losses)) * 100)} %` : "–"}<div className="tiny muted">{wins}/{losses}</div></td>
                      <td className={`num ${tone(profit)}`}><b>{signed(profit)}</b></td>
                      <td className={`num ${tone(roi)}`}>{pctText(roi)}</td>
                      <td className="num" title={`Alle ${s.total.bets} Wetten: ${pctText(all)}`}><span className={tone(diff)}>{diff === null ? "–" : `${diff > 0 ? "+" : ""}${fmt(diff * 100, 1)}`}</span>
                        <div className="tiny muted">alle {pctText(all)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="tiny muted" style={{ marginTop: 6 }}>
            {source} Setzen mehrere Strategien auf dasselbe Spiel, zählt es im Gesamtprofit mehrfach.
            Bei so vielen Strategien stehen einige allein durch Glück oben, vor allem mit unter {FEW} Wetten.
          </div>
        </>
      )}
    </div>
  );
}

const AFTER = -1;  // Spalte „nach Verlust“: alle Stufen zusammen
const add = (list: Sums[]) => list.reduce<Sums>((a, x) => ({ bets: a.bets + x.bets, wins: a.wins + x.wins, losses: a.losses + x.losses, profit: a.profit + x.profit }),
  { bets: 0, wins: 0, losses: 0, profit: 0 });
const afterLoss = (s: StatusOverviewRow) => add(s.rows.filter((r) => r.kind === "loss"));

/** Alle Stufen nebeneinander: nach n× verloren auf das nächste Spiel gesetzt – welcher Profit kam dabei heraus? */
function LossSteps({ rows, max, minBets, markets, onPick, source }: {
  rows: StatusOverviewRow[]; max: number; minBets: number; markets: Record<string, string>; onPick: (id: number) => void; source: string;
}) {
  const [by, setBy] = usePersistentState("status.stepSortBy", AFTER);
  const [base, setBase] = usePersistentState<"all" | "minus" | "plus">("status.base", "all");
  const steps = Array.from({ length: max }, (_, i) => i + 1);
  const cell = (s: StatusOverviewRow, n: number) => s.rows.find((r) => r.kind === "loss" && r.length === n);
  const enough = (s: StatusOverviewRow, n: number) => (cell(s, n)?.bets ?? 0) >= Math.max(minBets, 1);
  const value = (s: StatusOverviewRow) => (by === 0 ? s.total.profit : by === AFTER ? afterLoss(s).profit : enough(s, by) ? cell(s, by)!.profit : -Infinity);
  const chosen = rows.filter((s) => base === "all" || (base === "minus" ? s.total.profit < 0 : s.total.profit > 0));
  const sumCell = (x: Sums, key: string) => (
    <td key={key} className="num" title={`${x.bets} Wetten`}>{x.bets ? <><b className={tone(x.profit)}>{signed(x.profit)}</b><div className="tiny muted">{x.wins}–{x.losses}</div></> : "–"}</td>
  );
  const total = add(chosen.map(afterLoss));
  const totalAll = add(chosen.map((s) => s.total));
  const shown = chosen.filter((s) => steps.some((n) => enough(s, n))).sort((a, b) => value(b) - value(a) || a.id - b.id);
  return (
    <>
      <div className="small" style={{ marginBottom: 6 }}>
        So oft hintereinander verloren, dann auf das <b>nächste Spiel</b> gesetzt: Profit nur dieser einen Wette. „2×“ heißt also: zweimal verloren, das dritte Spiel gespielt. „Nach Verlust“ = alle Stufen zusammen.
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <span className="small">Strategien, die insgesamt</span>
        <div className="seg">{([["all", "alle"], ["minus", "im Minus"], ["plus", "im Plus"]] as const).map(([k, t]) => (
          <button key={k} className={base === k ? "" : "secondary"} onClick={() => setBase(k)}>{t}</button>))}</div>
      </div>
      <div className="note" style={{ marginBottom: 8 }}>
        <b>Gesamt aus {chosen.length} {chosen.length === 1 ? "Strategie" : "Strategien"}:</b> nur nach einem Verlust gesetzt{" "}
        <b className={tone(total.profit)}>{signed(total.profit)}</b> ({total.bets} Wetten{total.bets ? `, ${signed((total.profit / total.bets) * 100)} je 100 Wetten` : ""}) ·
        {" "}immer gesetzt <b className={tone(totalAll.profit)}>{signed(totalAll.profit)}</b> ({totalAll.bets} Wetten{totalAll.bets ? `, ${signed((totalAll.profit / totalAll.bets) * 100)} je 100` : ""})
      </div>
      <div className="table-wrap" style={{ maxHeight: 480, overflowY: "auto" }}>
        <table className="loss-steps">
          <thead><tr><th>Strategie</th>
            <th className={`num sortable${by === AFTER ? " sorted" : ""}`} aria-sort={by === AFTER ? "descending" : undefined} title="Die Wette davor war verloren: Profit des nächsten Spiels, alle Stufen zusammen">
              <button className="th-btn" onClick={() => setBy(AFTER)}>nach Verlust{by === AFTER ? " ▼" : ""}</button></th>
            {steps.map((n) => (
            <th key={n} className={`num sortable${by === n ? " sorted" : ""}`} aria-sort={by === n ? "descending" : undefined}
              title={`Nach ${n === max ? "mindestens " : ""}${n}× verloren in Folge: Profit des nächsten Spiels. Klick sortiert`}>
              <button className="th-btn" onClick={() => setBy(n)}>{n}×{n === max ? "+" : ""}{by === n ? " ▼" : ""}</button></th>
          ))}
            <th className={`num sortable${by === 0 ? " sorted" : ""}`} aria-sort={by === 0 ? "descending" : undefined} title="Profit aller Wetten der Strategie, zum Vergleich">
              <button className="th-btn" onClick={() => setBy(0)}>alle{by === 0 ? " ▼" : ""}</button></th></tr></thead>
          <tbody>
            <tr className="sum-row">
              <td><b>Gesamt</b><div className="tiny muted">{chosen.length} Strategien</div></td>
              {sumCell(total, "after")}
              {steps.map((n) => sumCell(add(chosen.flatMap((s) => cell(s, n) ?? [])), `s${n}`))}
              {sumCell(totalAll, "all")}
            </tr>
            {shown.map((s) => (
              <tr key={s.id}>
                <td><a href="#" onClick={(e) => { e.preventDefault(); onPick(s.id); }}>{s.name || `Strategie ${s.id}`}</a>
                  <div className="tiny muted">#{s.id} · {(markets[s.market] ?? s.market).replace(/ \(.*\)/, "")}</div></td>
                {sumCell(afterLoss(s), "after")}
                {steps.map((n) => {
                  const r = cell(s, n);
                  const now = s.current.kind === "loss" && Math.min(s.current.length, max) === n;
                  return (
                    <td key={n} className={`num${now ? " now" : ""}`} style={r && !enough(s, n) ? { opacity: 0.45 } : undefined}
                      title={r ? `${r.bets} Wetten · Rendite ${pctText(r.profit / (r.bets * s.stake))}${now ? " · steht gerade hier" : ""}` : now ? "steht gerade hier" : undefined}>
                      {r ? <><b className={tone(r.profit)}>{signed(r.profit)}</b><div className="tiny muted">{r.wins}–{r.losses}</div></> : "–"}
                    </td>
                  );
                })}
                <td className="num"><b className={tone(s.total.profit)}>{signed(s.total.profit)}</b><div className="tiny muted">{s.total.wins}–{s.total.losses}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        Darunter jeweils gewonnen–verloren.
        {chosen.length > shown.length && ` ${chosen.length - shown.length} Strategien mit zu wenigen Wetten fehlen in der Liste, zählen aber in „Gesamt“ mit.`}
        {" "}Setzen mehrere Strategien auf dasselbe Spiel, zählt es in „Gesamt“ mehrfach. Blau = die Strategie steht gerade genau dort, das nächste Spiel wäre diese Wette.{minBets > 1 && ` Blass = unter ${minBets} Wetten.`}
        {" "}{source} Unter {FEW} Wetten ist das Ergebnis meist Zufall.
      </div>
    </>
  );
}
