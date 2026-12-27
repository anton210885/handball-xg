import { StrategyStatus } from "../api";
import { fmt, pct } from "../labels";

const FEW = 30;  // darunter sagt eine Zeile fast nichts
const tone = (v: number | null) => (v && v > 0 ? "pos" : v && v < 0 ? "neg" : "");
const signed = (v: number) => `${v > 0 ? "+" : ""}${fmt(v, 2)}`;
const roi = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${fmt(v * 100, 1)} %`);
const WORD = { win: "gewonnen", loss: "verloren" };

/** Status: Profit der nächsten Wette, je nachdem wie oft die Strategie davor in Folge gewonnen oder verloren hat. */
export default function StrategyStatusView({ s, title = "Status: Profit nach Serien", source = "aus dem Backtest" }: {
  s: StrategyStatus | null | undefined; title?: string; source?: string;
}) {
  if (!s || !s.total.bets) return null;
  const { kind, length } = s.current;
  const isNow = (k: string, n: number) => k === kind && n === Math.min(length, s.max);
  const row = (key: string, label: string, r: StrategyStatus["total"], opts: { now?: boolean; sum?: boolean } = {}) => (
    <tr key={key} className={`${opts.now ? "status-now" : ""}${opts.sum ? " status-sum" : ""}`}
      title={r.roi_low !== null ? `Zufallsbereich der Rendite (95 %): ${roi(r.roi_low)} bis ${roi(r.roi_high)}` : undefined}>
      <td>{label}{opts.now && <b> ◄ jetzt</b>}</td>
      <td className="num">{r.bets}{r.bets < FEW && <div className="tiny muted">wenig</div>}</td>
      <td className="num">{pct(r.hit_rate)}<div className="tiny muted">{r.wins}/{r.losses}</div></td>
      <td className={`num ${tone(r.profit)}`}>{signed(r.profit)}</td>
      <td className={`num ${tone(r.roi)}`}>{roi(r.roi)}</td>
    </tr>
  );
  return (
    <div className="strategy-status">
      <h3>{title}</h3>
      <div className="small">
        Aktuell {kind ? <b className={kind === "win" ? "pos" : "neg"}>{length}× {WORD[kind]}</b> : "keine Serie"}
        <span className="muted"> · längste Serie: {s.longest.win}× gewonnen, {s.longest.loss}× verloren</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Davor in Folge</th><th className="num" title="So oft folgte eine Wette auf diese Serie">Wetten</th><th className="num">Treffer</th><th className="num">Profit</th><th className="num">Rendite</th></tr></thead>
          <tbody>
            {(["loss", "win"] as const).map((k) => [
              ...s.rows.filter((r) => r.kind === k).map((r) =>
                row(`${k}${r.length}`, `${r.length === s.max ? "ab " : ""}${r.length}× ${WORD[k]}`, r, { now: isNow(k, r.length) })),
              s.any[k].bets > 0 && row(`${k}-any`, `alle nach ${k === "loss" ? "Verlust" : "Gewinn"}`, s.any[k], { sum: true }),
            ])}
            {row("total", "alle Wetten", s.total, { sum: true })}
          </tbody>
        </table>
      </div>
      <div className="tiny muted">
        Jede Zeile zeigt nur die <b>nächste</b> Wette nach so einer Serie, {source}. Gezählt wird, was vor Anpfiff schon feststand.
        Unter {FEW} Wetten ist der Unterschied zu „alle Wetten“ meist Zufall.
      </div>
    </div>
  );
}
