import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, MetricDetails, StatusOverviewRow, VerifyRow, VerifyStats } from "../api";
import ProfitCurve, { Sparkline } from "../components/ProfitCurve";
import VerifyGames, { GameMetrics } from "../components/VerifyGames";
import TelegramPanel from "../components/TelegramPanel";
import ConflictsPanel from "../components/ConflictsPanel";
import { dateTime, fmt, pct } from "../labels";
import { useLoad } from "../useLoad";
import { usePersistentState } from "../usePersistentState";
import StatusBar, { statusNow, StatusBadge, StatusChoice, statusText } from "../components/StatusBar";
import { StatusExplorer } from "../components/StatusFilter";
import StrategyStatusView from "../components/StrategyStatusView";

type SortKey = "profit" | "roi" | "hit_rate" | "settled" | "current_loss" | "max_loss" | "name";

/** Hintergrund nach Wert: bester Gewinn = kräftig grün, größter Verlust = kräftig rot, dazwischen abgestuft. */
function heat(v: number | null | undefined, maxPos: number, minNeg: number): React.CSSProperties {
  if (v === null || v === undefined || v === 0) return {};
  const share = v > 0 ? (maxPos > 0 ? v / maxPos : 0) : (minNeg < 0 ? v / minNeg : 0);
  const pctMix = Math.round(12 + 63 * Math.min(1, Math.max(0, share)));
  const color = v > 0 ? "var(--heat-pos)" : "var(--heat-neg)";
  return { background: `color-mix(in srgb, ${color} ${pctMix}%, var(--panel))`, color: pctMix > 50 ? "#fff" : undefined, fontWeight: 600 };
}

function Streak({ s }: { s: VerifyStats }) {
  if (!s.current_kind) return <span className="muted">–</span>;
  return s.current_kind === "loss"
    ? <span className="neg">{s.current} ohne Gewinn</span>
    : <span className="pos">{s.current} {s.current === 1 ? "Gewinn" : "Gewinne"}</span>;
}

/** Profit der Tipps, die bisher unter dem jetzigen Status der Strategie gespielt wurden. */
function NowProfit({ r }: { r: VerifyRow }) {
  const now = statusNow(r);
  const x = now === null ? undefined : r.by_status.find((b) => b.status === now && b.settled > 0);
  if (!x) return <span className="muted">–</span>;
  return <><b className={x.profit > 0 ? "pos" : x.profit < 0 ? "neg" : ""}>{x.profit > 0 ? "+" : ""}{fmt(x.profit, 2)}</b><div className="tiny muted">{x.wins}–{x.losses}</div></>;
}

export default function VerifyPage() {
  const data = useLoad(() => api.verifyOverview(), []);
  const meta = useLoad(() => api.meta(), []);
  const markets = meta.data?.markets ?? {};
  const details = meta.data?.feature_details ?? {};
  const [sort, setSort] = useState<SortKey>("profit");
  const [onlyWithPicks, setOnlyWithPicks] = useState(false);
  const location = useLocation();
  // Aus dem Strategie-Fenster der Prognosen: diese Strategie gleich aufklappen
  const [picked, setPicked] = useState<number | null>((location.state as any)?.strategyId ?? null);
  useEffect(() => {
    if (data.data && (location.state as any)?.strategyId) {
      setTimeout(() => document.querySelector("tr.selected")?.scrollIntoView({ block: "center" }), 50);
    }
  }, [data.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setView] = usePersistentState<"table" | "tips" | "backtest">("verify.view", "table");
  const [status, setStatus] = usePersistentState<StatusChoice>("verify.lossStatus", "all");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const rows = useMemo(() => {
    let list = (data.data?.strategies ?? []).filter((r) => !onlyWithPicks || r.picks > 0);
    // Status gewählt: jede Zeile zählt nur die Tipps, die unter diesem Status gespielt wurden
    if (view === "table" && status !== "all") {
      list = list.flatMap((r) => {
        const part = r.by_status.find((x) => x.status === status);
        return part ? [{ ...r, ...part, status: r.status }] : [];
      });
    }
    const val = (r: VerifyRow): number => (sort === "name" ? 0 : (r[sort] as number | null) ?? -1e9);
    return [...list].sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : val(b) - val(a) || a.name.localeCompare(b.name)));
  }, [data.data, sort, onlyWithPicks, status, view]);
  const filtered = status !== "all";
  const choose = (id: number) => setPicked(picked === id ? null : id);
  const maxPos = Math.max(0, ...rows.map((r) => r.profit));
  const minNeg = Math.min(0, ...rows.map((r) => r.profit));
  const roiPos = Math.max(0, ...rows.map((r) => r.roi ?? 0));
  const roiNeg = Math.min(0, ...rows.map((r) => r.roi ?? 0));
  const total = rows.reduce((a, r) => ({ picks: a.picks + r.picks, open: a.open + r.open, profit: a.profit + r.profit }), { picks: 0, open: 0, profit: 0 });

  const refresh = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.verifyRefresh();
      setMsg(`${r.added} neue Tipps, ${r.updated} aktualisiert, ${r.removed} entfernt`);
      await data.reload();
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const head = (key: SortKey, label: string, title?: string, num = true) => (
    <th className={`${num ? "num " : ""}sortable${sort === key ? " sorted" : ""}`} title={title} onClick={() => setSort(key)}>{label}{sort === key ? " ▾" : ""}</th>
  );

  return (
    <>
      <div className="panel">
        <h2>Verifikator</h2>
        <div className="small muted" style={{ marginBottom: 8 }}>
          Ab jetzt läuft jede gespeicherte Strategie mit, ohne Rückblick: Vor Anpfiff werden alle Spiele, auf die sie passt, als Tipp
          festgehalten – mit Linie und Quote von diesem Moment (alle 20 Minuten im Hintergrund, solange Handball xG läuft).
          Bis zum Anpfiff folgt der Tipp den aktuellen Linien; danach ist er eingefroren und wird nach dem Spiel abgerechnet.
          Serien: <b>ohne Gewinn</b> = verlorene Tipps in Folge, <b>Gewinne</b> = gewonnene in Folge; „zurück“ (Push) zählt nicht und unterbricht nicht.
        </div>
        <div className="row" style={{ gap: 12, alignItems: "center" }}>
          <button onClick={refresh} disabled={busy}>{busy ? "Suche …" : "Jetzt Tipps festhalten"}</button>
          <label className="small"><input type="checkbox" checked={onlyWithPicks} onChange={(e) => setOnlyWithPicks(e.target.checked)} /> nur Strategien mit Tipps</label>
          <span className="small muted">
            {msg ?? (data.data?.status.last_run ? `Zuletzt gesucht ${dateTime(data.data.status.last_run + "Z")}: ${data.data.status.message}` : "Noch nicht gesucht seit dem Start")}
          </span>
        </div>
      </div>

      <TelegramPanel />

      <ConflictsPanel />

      <div className="panel table-wrap" id="verify-overview">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
          <h2 style={{ margin: 0 }}>Übersicht</h2>
          <span className="small muted">{total.picks} Tipps · {total.open} offen · Profit gesamt <b className={total.profit >= 0 ? "pos" : "neg"}>{fmt(total.profit, 2)}</b></span>
        </div>
        {data.error && <div className="error">{data.error}</div>}
        {data.loading && !data.data && <div className="muted small">Lade …</div>}
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
          <div className="seg">
            <button className={view === "table" ? "" : "secondary"} onClick={() => setView("table")}>Übersicht</button>
            <button className={view === "table" ? "secondary" : ""} onClick={() => setView(view === "table" ? "backtest" : view)}>Nach Status filtern</button>
          </div>
          {view !== "table" && (
            <div className="seg">
              <button className={view === "backtest" ? "" : "secondary"} onClick={() => setView("backtest")}>ganze Strategie</button>
              <button className={view === "tips" ? "" : "secondary"} onClick={() => setView("tips")}>nur echte Tipps</button>
            </div>
          )}
        </div>
        {view !== "table" && data.data && <StatusSteps view={view} rows={rows} markets={markets} onPick={(id) => setPicked(id)} />}
        {view === "table" && <>
        <StatusBar rows={(data.data?.strategies ?? []).flatMap((r) => r.by_status)} value={status} onChange={setStatus} />
        {filtered && <div className="small" style={{ marginBottom: 6 }}>Alle Werte zählen nur Tipps mit Status <b>{status}</b> ({statusText(status as number)}).</div>}
        <table className="verify-table">
          <thead>
            <tr>
              {head("name", "Strategie", undefined, false)}
              <th className="num" title="Unter diesem Status wird der nächste Tipp gespielt">Status jetzt</th>
              <th className="num" title="Bisheriger Profit der Tipps, die unter diesem Status gespielt wurden">Profit dabei</th>
              <th>Markt</th>
              {head("settled", "Tipps", "abgerechnet (offen)")}
              <th className="num">G / V / Z</th>
              {head("hit_rate", "Treffer")}
              <th className="num">Ø Quote</th>
              {head("profit", "Profit", "Einsatz der Strategie je Tipp")}
              {head("roi", "Rendite")}
              {!filtered && <>
              {head("current_loss", "aktuelle Serie", "laufende Serie ohne Gewinn bzw. mit Gewinn")}
              {head("max_loss", "max. ohne Gewinn")}
              <th className="num" title="Median der Serien ohne Gewinn">Median ohne Gewinn</th>
              <th className="num">max. Gewinne</th>
              <th className="num" title="Median der Gewinnserien">Median Gewinne</th>
              </>}
              <th>Verlauf</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={picked === r.id ? "selected" : ""} onClick={() => choose(r.id)} style={{ cursor: "pointer" }}>
                <td>{r.name || <span className="muted">(ohne Namen)</span>}</td>
                <td className="num"><StatusBadge status={statusNow(r)} /></td>
                <td className="num"><NowProfit r={r} /></td>
                <td className="small">{markets[r.market] ?? r.market}</td>
                <td className="num">{r.settled}{r.open ? <span className="muted"> ({r.open})</span> : null}</td>
                <td className="num">{r.wins} / {r.losses} / {r.pushes}</td>
                <td className="num">{pct(r.hit_rate)}</td>
                <td className="num">{fmt(r.avg_odds, 2)}</td>
                <td className="num" style={heat(r.profit, maxPos, minNeg)}>{r.settled ? fmt(r.profit, 2) : "–"}</td>
                <td className="num" style={heat(r.roi, roiPos, roiNeg)}>{pct(r.roi)}</td>
                {!filtered && <>
                <td className="num"><Streak s={r} /></td>
                <td className="num">{r.settled ? r.max_loss : "–"}</td>
                <td className="num">{fmt(r.median_loss, 1)}</td>
                <td className="num">{r.settled ? r.max_win : "–"}</td>
                <td className="num">{fmt(r.median_win, 1)}</td>
                </>}
                <td><Sparkline values={r.curve} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.loading && rows.length === 0 && <div className="small muted">{filtered ? "Unter diesem Status wurde noch kein Tipp gespielt." : "Keine Strategien gespeichert."}</div>}
        <div className="small muted" style={{ marginTop: 6 }}>Strategie anklicken: Verlauf und alle Spiele, bei jedem steht der Status dabei. Spalten anklicken zum Sortieren.</div>
        </>}
      </div>

      {picked !== null && <VerifyDetailPanel key={picked} id={picked} start={view === "table" ? status : "all"} markets={markets} details={details} />}

      <VerifyGames markets={markets} details={details} />
    </>
  );
}

/** Profit des nächsten Spiels nach dem gewählten Status – aus dem Backtest der ganzen Strategie oder nur aus den echten Tipps. */
function StatusSteps({ view, rows, markets, onPick }: { view: "tips" | "backtest"; rows: VerifyRow[]; markets: Record<string, string>; onPick: (id: number) => void }) {
  const back = useLoad(() => (view === "backtest" ? api.strategiesStatus() : Promise.resolve(null)), [view]);
  const shown = new Set(rows.map((r) => r.id));
  const list: StatusOverviewRow[] | null = view === "tips"
    ? rows.flatMap((r) => (r.status ? [{ id: r.id, name: r.name, market: r.market, stake: r.stake, ...r.status }] : []))
    : back.data?.filter((r) => shown.has(r.id)) ?? null;
  const pick = (id: number) => {
    onPick(id);
    document.getElementById("verify-detail")?.scrollIntoView();  // schon offen: hinspringen
  };
  if (view === "backtest" && back.error) return <div className="error">{back.error}</div>;
  if (!list) return <div className="muted small">Rechne …</div>;
  if (!list.length) return <div className="note">Noch keine abgerechneten Tipps. Unter „ganze Strategie“ siehst du die Werte aus allen Spielen.</div>;
  return (
    <StatusExplorer key={view} data={list} markets={markets} onPick={pick} name={`verify.status.${view}`} few={view === "tips" ? 0 : 10}
      source={view === "tips" ? "Nur echte Tipps, die der Verifikator vor Anpfiff festgehalten hat." : "Backtest der ganzen Strategie über alle Ligen und Saisons."} />
  );
}

function VerifyDetailPanel({ id, start, markets, details }: { id: number; start: StatusChoice; markets: Record<string, string>; details: Record<string, MetricDetails> }) {
  const d = useLoad(() => api.verifyDetail(id), [id]);
  const back = useLoad(() => api.strategyStatus(id), [id]);
  const [open, setOpen] = useState<number | null>(null);
  const [status, setStatus] = useState<StatusChoice>(start);
  useEffect(() => setStatus(start), [start]);
  const x = d.data;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (d.data) box.current?.scrollIntoView(); }, [d.data]);  // nach dem Laden zu den Details springen
  let sum = 0;  // bei gewähltem Status nur dessen Tipps summieren
  const picks = (x?.picks ?? []).filter((p) => status === "all" || p.status === status)
    .map((p) => ({ ...p, cum: p.result ? (sum += p.profit ?? 0) : null }));
  const settled = picks.filter((p) => p.result);
  const points = settled.map((p) => ({
    y: p.cum ?? 0, label: dateTime(p.start),
    detail: `${p.home} – ${p.away} ${p.home_score}:${p.away_score} · ${p.result === "win" ? "gewonnen" : p.result === "push" ? "zurück" : "verloren"} ${fmt(p.profit, 2)}`,
  }));
  return (
    <div className="panel" id="verify-detail" ref={box}>
      <button className="secondary" style={{ float: "right" }} onClick={() => document.getElementById("verify-overview")?.scrollIntoView()}>▲ zur Übersicht</button>
      <h2>{x?.name ?? "…"} <span className="muted small">· {x ? markets[x.market] ?? x.market : ""}</span></h2>
      {d.error && <div className="error">{d.error}</div>}
      {x && (
        <>
          <div className="kpis" style={{ marginBottom: 10 }}>
            <div className="kpi"><b>{x.settled}</b><span>abgerechnet{x.open ? ` · ${x.open} offen` : ""}</span></div>
            <div className="kpi"><b>{pct(x.hit_rate)}</b><span>Trefferquote</span></div>
            <div className="kpi"><b className={x.profit >= 0 ? "pos" : "neg"}>{fmt(x.profit, 2)}</b><span>Profit</span></div>
            <div className="kpi"><b className={(x.roi ?? 0) >= 0 ? "pos" : "neg"}>{pct(x.roi)}</b><span>Rendite</span></div>
            <div className="kpi"><b><Streak s={x} /></b><span>aktuelle Serie</span></div>
            <div className="kpi"><b>{x.max_loss} / {fmt(x.median_loss, 1)}</b><span>ohne Gewinn: max. / Median</span></div>
            <div className="kpi"><b>{x.max_win} / {fmt(x.median_win, 1)}</b><span>Gewinne: max. / Median</span></div>
          </div>
          <StatusBar rows={x.by_status} value={status} onChange={setStatus} />
          <h3 style={{ margin: "6px 0" }}>Profit summiert{status !== "all" && ` · nur Status ${status} (${statusText(status)})`}</h3>
          <ProfitCurve points={points} />
          <h3 style={{ margin: "12px 0 0" }}>Gespielte Spiele ({picks.length})</h3>
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr><th>Status</th><th>Spiel</th><th>Anpfiff</th><th className="num">Linie</th><th className="num">Quote</th><th className="num">Einsatz</th>
                  <th>Ergebnis</th><th className="num">Profit</th><th className="num">summiert</th><th>festgehalten</th></tr>
              </thead>
              <tbody>
                {[...picks].reverse().map((p) => (
                  <Fragment key={p.game_id}>
                  <tr className={open === p.game_id ? "selected" : ""} onClick={() => setOpen(open === p.game_id ? null : p.game_id)} style={{ cursor: "pointer" }}>
                    <td><StatusBadge status={p.status} /></td>
                    <td><Link to={`/spiele/${p.game_id}`} onClick={(e) => e.stopPropagation()}>{p.home} – {p.away}</Link></td>
                    <td className="small">{dateTime(p.start)}</td>
                    <td className="num">{fmt(p.line, 1)}</td>
                    <td className="num">{fmt(p.odds, 2)}</td>
                    <td className="num">{fmt(p.stake, 2)}</td>
                    <td>{p.result ? <>{p.home_score}:{p.away_score} <span className={p.result === "win" ? "tag good" : p.result === "loss" ? "tag bad" : "tag"}>
                      {p.result === "win" ? "gewonnen" : p.result === "loss" ? "verloren" : "zurück"}</span></> : <span className="muted">offen</span>}</td>
                    <td className={`num ${p.profit && p.profit > 0 ? "pos" : p.profit && p.profit < 0 ? "neg" : ""}`}>{fmt(p.profit, 2)}</td>
                    <td className="num">{fmt(p.cum, 2)}</td>
                    <td className="small muted">{dateTime(p.created_at + "Z")}</td>
                  </tr>
                  {open === p.game_id && <tr className="expanded"><td colSpan={10}><GameMetrics gameId={p.game_id} details={details} markets={markets} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {x.picks.length === 0 && <div className="small muted">Noch keine Tipps – sobald ein kommendes Spiel passt, erscheint es hier.</div>}
            {x.picks.length > 0 && <div className="small muted" style={{ marginTop: 6 }}>Tipp anklicken für alle Metriken und Quoten des Spiels.</div>}
          </div>
          <div className="status-pair" style={{ marginTop: 12 }}>
            <StrategyStatusView s={back.data} title="Status: ganze Strategie (Backtest)" />
            <StrategyStatusView s={x.status} title="Status: nur echte Tipps" source="nur Tipps aus dem Verifikator" />
          </div>
        </>
      )}
    </div>
  );
}
