import { useState } from "react";
import { Link } from "react-router-dom";
import { api, Line, MissingLine } from "../api";
import { dateTime } from "../labels";
import { useLoad } from "../useLoad";

const FIELDS: [keyof Line & string, string, string][] = [
  ["over_line", "Over-Linie", "z. B. 49,5"], ["odds_over", "Over", "1,80"], ["odds_under", "Under", "1,80"],
  ["odds_home", "1", ""], ["odds_draw", "X", ""], ["odds_away", "2", ""],
];
const GENDER: Record<string, string> = { men: "Männer", women: "Frauen" };
const parse = (s: string) => Number(s.trim().replace(",", "."));

function Row({ g, onSaved }: { g: MissingLine; onSaved: (id: number, text: string) => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const filled = Object.entries(v).filter(([, x]) => x.trim());
    const line = Object.fromEntries(filled.map(([k, x]) => [k, parse(x)])) as Record<string, number>;
    if (!(line.over_line >= 20 && line.over_line <= 100)) return setErr("Over-Linie zwischen 20 und 100 eingeben");
    if (filled.some(([k]) => k !== "over_line" && !(line[k] > 1 && line[k] <= 100))) return setErr("Quoten müssen über 1 liegen");
    setBusy(true);
    try {
      await api.setLine(g.id, line);
      onSaved(g.id, `${g.home} – ${g.away}: Linie ${String(line.over_line).replace(".", ",")} gespeichert.`);
    } catch (ex: any) {
      setErr(`Nicht gespeichert: ${ex.message}`);
      setBusy(false);
    }
  };
  return (
    <form className="missing-row" onSubmit={save}>
      <div className="missing-game">
        <div className="tiny muted">{dateTime(g.start)} · {g.league} · {GENDER[g.gender] ?? g.gender}</div>
        <Link to={`/spiele/${g.id}`}>{g.home} – {g.away}</Link>
        {g.finished && <b> {g.home_score}:{g.away_score}</b>}
      </div>
      <div className="missing-fields">
        {FIELDS.map(([k, label, hint]) => (
          <label key={k} className="tiny muted">{label}
            <input inputMode="decimal" className="cell" placeholder={hint || (g[k as "odds_home"] != null ? String(g[k as "odds_home"]) : "")}
              value={v[k] ?? ""} onChange={(e) => { setV({ ...v, [k]: e.target.value }); setErr(null); }} />
          </label>
        ))}
        <button disabled={busy || !v.over_line?.trim()}>Speichern</button>
      </div>
      {err && <div className="neg small">{err}</div>}
    </form>
  );
}

/** Kasten auf „Linien & Quoten“: alle Spiele ohne Over-Linie (ohne Kroatien) mit Direkteingabe. */
export default function MissingLines({ onSaved }: { onSaved: () => void }) {
  const { data, reload } = useLoad(() => api.missingLines(), []);
  const [msg, setMsg] = useState<string | null>(null);
  const saved = (_: number, text: string) => { setMsg(text); reload(); onSaved(); };
  if (!data) return null;
  const { upcoming, recent } = data;
  return (
    <div className="panel" id="fehlende-linien">
      <b>{upcoming.length || recent.length ? "⚠️ Over-Linie fehlt" : "✓ Keine Over-Linie fehlt"}</b>
      <span className="small muted"> · alle Ligen außer Kroatien</span>
      {msg && <div className="small pos">✓ {msg}</div>}
      {(upcoming.length > 0 || recent.length > 0) && (
        <div className="small muted" style={{ marginTop: 4 }}>
          Linie eintippen und speichern; die Quoten sind freiwillig (Over/Under sonst 1,80). Der automatische Abgleich überschreibt deinen Eintrag nicht.
        </div>
      )}
      {upcoming.length > 0 && <h3>Kommende 2 Tage ({upcoming.length})</h3>}
      {upcoming.map((g) => <Row key={g.id} g={g} onSaved={saved} />)}
      {recent.length > 0 && (
        <details open={!upcoming.length}>
          <summary>Beendet, letzte 30 Tage ({recent.length}) – fehlen in den Over/Under-Serien</summary>
          {recent.map((g) => <Row key={g.id} g={g} onSaved={saved} />)}
        </details>
      )}
    </div>
  );
}

/** Meldung auf der Prognosen-Seite, solange kommenden Spielen die Linie fehlt. */
export function MissingLinesNotice() {
  const { data } = useLoad(() => api.missingLines(), []);
  const n = data?.upcoming.length ?? 0;
  if (!n) return null;
  return (
    <div className="note warn small">
      ⚠️ <b>{n === 1 ? "Bei 1 Spiel" : `Bei ${n} Spielen`} fehlt die Over-Linie:</b>{" "}
      {data!.upcoming.slice(0, 3).map((g) => `${g.start.slice(8, 10)}.${g.start.slice(5, 7)}. ${g.home} – ${g.away}`).join(", ")}{n > 3 ? ` und ${n - 3} weitere` : ""} ·{" "}
      <Link to="/linien">Linie eintragen</Link>
    </div>
  );
}
