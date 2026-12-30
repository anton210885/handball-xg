import { TelegramStrategy, VerifyByStatus, VerifyRow } from "../api";
import { fmt } from "../labels";

export type StatusChoice = "all" | number;
const MAX = 10;  // wie STATUS_MAX im Backend; die letzte Stufe heißt „10 oder mehr“
const tone = (v: number) => (v > 0 ? "pos" : v < 0 ? "neg" : "");

/** 0 = Wette davor gewonnen, n = davor n× in Folge verloren */
export const statusText = (n: number) => (n === 0 ? "Wette davor gewonnen" : `davor ${n === MAX ? "mind. " : ""}${n}× verloren`);

export function StatusBadge({ status }: { status: number | null }) {
  if (status === null) return <span className="status-badge" title="erster Tipp, noch keine Wette davor">–</span>;
  return <span className={`status-badge ${status ? "s1" : "s0"}`} title={statusText(status)}>{status}{status === MAX ? "+" : ""}</span>;
}

/** Status, unter dem der nächste Tipp der Strategie gespielt wird; null = noch nichts abgerechnet. */
export const statusNow = (r: Pick<VerifyRow, "current_kind" | "current_loss"> | undefined) => (r?.current_kind ? Math.min(r.current_loss, MAX) : null);

/** Status jetzt und der bisherige Profit unter genau diesem Status: echte Tipps und Backtest. */
export function StatusProfit({ record, light }: { record: VerifyRow | undefined; light: TelegramStrategy | undefined }) {
  const back = light?.status;
  const real = statusNow(record);
  const now = real ?? (back ? (back.kind === "win" ? 0 : Math.min(back.length, MAX)) : null);  // ohne echte Tipps: Stand im Backtest
  if (now === null) return null;
  const tips = record?.by_status.find((x) => x.status === now && x.settled > 0);
  const all = now === 0 ? back?.after_win : back?.after_losses?.find((x) => x.length === now);
  const part = (x: { profit: number; wins: number; losses: number } | null | undefined) => (x
    ? <><b className={tone(x.profit)}>{x.profit > 0 ? "+" : ""}{fmt(x.profit, 2)}</b> ({x.wins}–{x.losses})</> : <>–</>);
  return (
    <div className="tiny league-line status-profit" title={`Status ${now}: ${statusText(now)}${real === null ? " (laut Backtest, noch keine echten Tipps)" : ""}\nBisheriger Profit der Wetten, die unter genau diesem Status gespielt wurden (gewonnen–verloren)`}>
      Status <StatusBadge status={now} /> <span className="muted">· echte Tipps</span> {part(tips)} <span className="muted">· Backtest</span> {part(all)}
    </div>
  );
}

/** Leiste Alle · 0 · 1 · 2 … mit Profit und Zahl der Tipps je Status; Klick filtert. */
export default function StatusBar({ rows, value, onChange }: { rows: VerifyByStatus[]; value: StatusChoice; onChange: (v: StatusChoice) => void }) {
  const sum = (list: VerifyByStatus[]) => list.reduce((a, r) => ({ n: a.n + r.settled, open: a.open + r.open, profit: a.profit + r.profit }), { n: 0, open: 0, profit: 0 });
  const all = sum(rows);
  const first = sum(rows.filter((r) => r.status === null));
  const chip = (key: StatusChoice, label: string, title: string, x: { n: number; open: number; profit: number }) => (
    <button key={key} type="button" className={value === key ? "on" : ""} aria-pressed={value === key} title={title} disabled={!x.n && !x.open && value !== key} onClick={() => onChange(key)}>
      <b>{label}</b>
      <span className={`small ${tone(x.profit)}`}>{x.n ? `${x.profit > 0 ? "+" : ""}${fmt(x.profit, 2)}` : "–"}</span>
      <span className="tiny muted">{x.n} {x.n === 1 ? "Tipp" : "Tipps"}</span>
    </button>
  );
  return (
    <div>
      <div className="small"><b>Status</b> <span className="muted">· 0 = Wette davor gewonnen · 1 = davor 1× verloren · 2 = davor 2× verloren in Folge …</span></div>
      <div className="status-bar" role="group" aria-label="Status">
        {chip("all", "Alle", "alle Tipps", all)}
        {Array.from({ length: MAX + 1 }, (_, n) => chip(n, n === MAX ? `${n}+` : `${n}`, statusText(n), sum(rows.filter((r) => r.status === n))))}
      </div>
      {first.n + first.open > 0 && <div className="tiny muted" style={{ marginBottom: 6 }}>
        {first.n + first.open} {first.n + first.open === 1 ? "Tipp hatte" : "Tipps hatten"} noch keine abgerechnete Wette davor (Status „–“) und {first.n + first.open === 1 ? "zählt" : "zählen"} nur bei „Alle“.</div>}
    </div>
  );
}
