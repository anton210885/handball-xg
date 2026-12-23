import { GoalStats } from "../api";
import { fmt } from "../labels";

const med = (v: number) => fmt(v, Number.isInteger(v) ? 0 : 1);
const HINT = "Tore in allen beendeten Spielen, auf die die Strategie gewettet hätte: Median, in Klammern Minimum–Maximum";

/** Eine Zeile: Tore Heim · Gast · Gesamt, je Median (min–max). */
export function GoalLine({ g }: { g: GoalStats | null | undefined }) {
  if (!g) return null;
  return (
    <div className="tiny" title={`${HINT} · ${g.games} Spiele`}>
      <span className="muted">Tore je Spiel, Median (min–max):</span> Heim <b>{med(g.home)}</b> ({g.home_min}–{g.home_max}) · Gast <b>{med(g.away)}</b> ({g.away_min}–{g.away_max})
      {" "}· Gesamt <b>{med(g.total)}</b> ({g.total_min}–{g.total_max})
    </div>
  );
}

/** Drei Kacheln für Baukasten und Strategie-Fenster. */
export function GoalKpis({ g }: { g: GoalStats | null | undefined }) {
  if (!g) return null;
  const box = (label: string, m: number, lo: number, hi: number) => (
    <div className="kpi"><b>{med(m)}</b><span>{label} · min {lo} / max {hi}</span></div>
  );
  return (
    <>
      <h3 title={HINT}>Tore je Spiel (Median, {g.games} Spiele)</h3>
      <div className="kpis">
        {box("Heim", g.home, g.home_min, g.home_max)}
        {box("Gast", g.away, g.away_min, g.away_max)}
        {box("Gesamt", g.total, g.total_min, g.total_max)}
      </div>
    </>
  );
}

/** Tabellenzelle: Median groß, darunter min–max. */
export function GoalCell({ m, lo, hi }: { m?: number; lo?: number; hi?: number }) {
  if (m === undefined) return <td className="num muted">–</td>;
  return <td className="num" style={{ whiteSpace: "nowrap" }}>{med(m)}<div className="small muted">{lo}–{hi}</div></td>;
}
