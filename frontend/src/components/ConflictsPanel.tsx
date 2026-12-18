import { Fragment, useMemo, useState } from "react";
import { api, ConflictGame, ConflictStrategy } from "../api";
import { dateTime, fmt, pct } from "../labels";
import { useLoad } from "../useLoad";

const MARKET: Record<string, string> = {
  home: "Heimsieg", away: "Auswärtssieg", draw: "Unentschieden", over: "Over", under: "Under",
  hdp_home: "Handicap Heim", hdp_away: "Handicap Gast",
};
const LIGHT: Record<string, { color: string; name: string }> = {
  green: { color: "var(--good)", name: "grün" }, yellow: { color: "var(--warn)", name: "gelb" },
  red: { color: "var(--bad)", name: "rot" }, grey: { color: "var(--muted)", name: "grau" },
};
const active = (s: ConflictStrategy) => s.light === "green" || s.light === "yellow";

function Strat({ s }: { s: ConflictStrategy }) {
  const l = LIGHT[s.light] ?? LIGHT.grey;
  return (
    <span title={`Ampel ${l.name}${s.roi != null ? ` · ROI ${pct(s.roi)} · ${s.bets} Wetten` : ""}`}>
      <span style={{ color: l.color }}>●</span> {s.name} <span className="muted small">({MARKET[s.market] ?? s.market})</span>
    </span>
  );
}

function Game({ g }: { g: ConflictGame }) {
  return (
    <span>
      <span className="muted">{dateTime(g.start)}</span> {g.home} – {g.away}
      {g.finished && g.home_score != null ? <b> {g.home_score}:{g.away_score}</b> : null}
      {g.league ? <span className="muted small"> · {g.league}</span> : null}
    </span>
  );
}

/** Widersprüche: Spiele, auf die zwei aktive Strategien Gegensätzliches tippen (Heim/Auswärts, Over/Under …). */
export default function ConflictsPanel() {
  const res = useLoad(() => api.verifyConflicts(), []);
  const [onlyLit, setOnlyLit] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const d = res.data;
  const pairs = useMemo(() => (d?.pairs ?? []).filter((p) => !onlyLit || (active(p.a) && active(p.b))), [d, onlyLit]);
  const upcoming = useMemo(
    () => (d?.upcoming ?? []).map((g) => ({ ...g, pairs: g.pairs.filter((p) => !onlyLit || (active(p.a) && active(p.b))) }))
      .filter((g) => g.pairs.length), [d, onlyLit]);

  return (
    <div className="panel table-wrap">
      <h2>Widersprüche zwischen Strategien</h2>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Spiele, auf die zwei aktive Strategien Gegensätzliches tippen würden – Heimsieg gegen Auswärtssieg oder Unentschieden,
        Over gegen Under, Handicap Heim gegen Gast. Höchstens einer der beiden Tipps kann gewinnen; zusammen kosten sie fast immer
        Geld. Geprüft über alle bisherigen und kommenden Spiele (ohne Spiele mit Datenfehlern).
      </div>
      <div className="row" style={{ gap: 12, alignItems: "center", marginBottom: 8 }}>
        <label className="small">
          <input type="checkbox" checked={onlyLit} onChange={(e) => setOnlyLit(e.target.checked)} /> nur Strategien mit grüner oder gelber Ampel (die auch per Telegram kommen)
        </label>
        {res.loading && <span className="small muted">Prüfe alle Strategien … (beim ersten Mal bis zu einer Minute)</span>}
        {res.error && <span className="small neg">Fehler: {res.error}</span>}
      </div>

      {d && (
        <>
          <h3 style={{ margin: "8px 0 4px" }}>
            Kommende Spiele {upcoming.length ? <span className="neg">· {upcoming.length} mit Widerspruch</span> : null}
          </h3>
          {upcoming.length === 0 ? (
            <div className="small">✅ Kein kommendes Spiel mit widersprüchlichen Tipps.</div>
          ) : (
            <table>
              <tbody>
                {upcoming.map((g) => (
                  <tr key={g.game_id}>
                    <td style={{ whiteSpace: "nowrap" }}><Game g={g} /></td>
                    <td>{g.pairs.map((p, i) => <div key={i}>⚠️ <Strat s={p.a} /> ↔ <Strat s={p.b} /></div>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3 style={{ margin: "14px 0 4px" }}>
            Strategie-Paare {pairs.length ? <span className="neg">· {pairs.length} mit gemeinsamen Spielen</span> : null}
            <span className="muted small"> von {d.strategies} aktiven Strategien</span>
          </h3>
          {pairs.length === 0 ? (
            <div className="small">✅ Keine widersprüchlichen Strategien gefunden.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Strategie A</th><th>Strategie B</th>
                  <th className="num" title="Spiele, auf die beide passen (beendet + kommend)">gemeinsam</th>
                  <th className="num" title="Anteil an allen Tipps von A bzw. B">Anteil A / B</th>
                  <th className="num" title="Beendete gemeinsame Spiele: A gewann / B gewann / keiner (z. B. Push oder Unentschieden)">A / B / keiner</th>
                  <th className="num" title="Gewinn beider Tipps zusammen auf den gemeinsamen beendeten Spielen">Profit zusammen</th>
                  <th className="num">kommend</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((p) => {
                  const key = `${p.a.id}-${p.b.id}`;
                  return (
                    <Fragment key={key}>
                      <tr className={`click${open === key ? " selected" : ""}`} onClick={() => setOpen(open === key ? null : key)}>
                        <td><Strat s={p.a} /></td>
                        <td><Strat s={p.b} /></td>
                        <td className="num">{p.games}</td>
                        <td className="num">{pct(p.games / Math.max(1, p.a_bets))} / {pct(p.games / Math.max(1, p.b_bets))}</td>
                        <td className="num">{p.a_wins} / {p.b_wins} / {p.neither}</td>
                        <td className={`num ${p.profit >= 0 ? "pos" : "neg"}`}>{fmt(p.profit, 2)}</td>
                        <td className={`num${p.open ? " neg" : ""}`}>{p.open || "–"}</td>
                      </tr>
                      {open === key && (
                        <tr className="expanded">
                          <td colSpan={7} className="small">
                            {p.upcoming.length > 0 && <div><b>Kommend:</b> {p.upcoming.map((g) => <div key={g.game_id}><Game g={g} /></div>)}</div>}
                            {p.recent.length > 0 && <div style={{ marginTop: 4 }}><b>Zuletzt gemeinsam ({Math.min(10, p.finished)} von {p.finished}):</b>
                              {p.recent.map((g) => <div key={g.game_id}><Game g={g} /></div>)}</div>}
                            <div className="muted" style={{ marginTop: 4 }}>
                              Tipp: die Regeln so anpassen, dass sich die Bereiche nicht überschneiden (z. B. Grenze der einen Strategie
                              enger setzen), oder die schwächere Strategie archivieren.
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
