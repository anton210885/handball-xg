import { useState } from "react";
import { api } from "../api";
import { fmt } from "../labels";
import { useLoad } from "../useLoad";
import { usePersistentState } from "../usePersistentState";

type Side = "O" | "U";
const NAME = { O: "Over", U: "Under" };
const FEW = 30;
const pc = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? "–" : `${fmt(v * 100, d)} %`);
const signed = (v: number, d = 2) => `${v > 0 ? "+" : ""}${fmt(v, d)}`;
const tone = (v: number | null) => (v && v > 0 ? "pos" : v && v < 0 ? "neg" : "");

/** Over/Under-Simulation: Chance nach Serien, nötige Einsätze ab 1 Einheit und die Probe auf echten Spielen. */
export default function SimulationPage() {
  const lists = useLoad(() => api.streaks(true), []);
  const [key, setKey] = usePersistentState("sim.league", "");
  const [season, setSeason] = usePersistentState("sim.season", "");
  const [team, setTeam] = usePersistentState("sim.team", "");
  const [side, setSide] = usePersistentState<Side>("sim.side", "O");
  const [waitKind, setWaitKind] = usePersistentState<Side>("sim.waitKind", "O");
  const [wait, setWait] = usePersistentState("sim.wait", 1);
  const [steps, setSteps] = usePersistentState("sim.steps", 5);
  const [full, setFull] = usePersistentState("sim.full", true);
  const [oddsText, setOddsText] = useState("");
  const typed = Number(oddsText.replace(",", "."));
  const odds = typed >= 1.05 && typed <= 20 ? typed : undefined;
  const lg = lists.data?.leagues.find((l) => `${l.league}|${l.gender}` === key);
  const [league, gender] = key ? key.split("|") : ["", ""];
  const d = useLoad(() => api.simulation({ league, gender, season, team_id: team, side, wait_kind: waitKind, wait, steps, full: full ? "true" : "false", odds: odds ?? "" }),
    [key, season, team, side, waitKind, wait, steps, full, odds]);
  const r = d.data;
  const chance = (over: number | null) => (over === null ? null : side === "O" ? over : 1 - over);
  const all = r ? chance(r.after.total.p_over) : null;
  const cur = r?.after.current;
  const last = r?.plan.rows[r.plan.rows.length - 1];
  return (
    <div className="simulation">
      <h1>Simulation Over/Under</h1>
      <div className="panel">
        <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <select value={key} aria-label="Liga" onChange={(e) => { setKey(e.target.value); setTeam(""); }}>
            <option value="">alle Ligen (jede für sich gezählt)</option>
            {lists.data?.leagues.map((l) => <option key={`${l.league}|${l.gender}`} value={`${l.league}|${l.gender}`}>{l.league} · {l.gender_label} ({l.total.games})</option>)}
          </select>
          {lg && (
            <select value={team} aria-label="Team" onChange={(e) => setTeam(e.target.value)}>
              <option value="">ganze Liga</option>
              {[...lg.teams].sort((a, b) => a.team.localeCompare(b.team)).map((t) => <option key={t.team_id} value={t.team_id}>{t.team}</option>)}
            </select>
          )}
          <select value={season} aria-label="Saison" onChange={(e) => setSeason(e.target.value)}>
            <option value="">alle Saisons</option>
            {lists.data?.seasons.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <span className="small">Ich setze auf</span>
          <div className="seg">{(["O", "U"] as const).map((k) => <button key={k} className={side === k ? "" : "secondary"} onClick={() => setSide(k)}>{NAME[k]}</button>)}</div>
        </div>
      </div>
      {(d.error || lists.error) && <div className="error">{d.error ?? lists.error}</div>}
      {!r && !d.error && <div className="muted">Rechne … (nach einem Neustart des Servers kann das eine Minute dauern)</div>}
      {r && r.after.total.games === 0 && <div className="note">Für diese Auswahl gibt es keine beendeten Spiele mit Over-Linie.</div>}
      {r && r.after.total.games > 0 && (
        <>
          <div className="panel">
            <h2>1. Wie groß ist die Chance auf {NAME[side]}?</h2>
            <div className="small" style={{ marginBottom: 6 }}>
              Ohne auf Serien zu schauen: <b>{pc(all)}</b> aus {r.after.total.games} Spielen.
              {cur?.kind && <> Gerade steht es bei <b>{cur.length}× {NAME[cur.kind]}</b>.</>}
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Davor in Folge</th><th className="num">Spiele</th><th className="num">danach {NAME[side]}</th><th className="num">Zufallsbereich</th><th>Unterschied</th></tr></thead>
                <tbody>
                  {r.after.rows.map((x) => {
                    const lo = side === "O" ? x.low : x.high === null ? null : 1 - x.high;
                    const hi = side === "O" ? x.high : x.low === null ? null : 1 - x.low;
                    const real = lo !== null && hi !== null && all !== null && (lo > all || hi < all);
                    const now = cur?.kind === x.kind && Math.min(cur.length, r.after.max) === x.length;
                    return (
                      <tr key={x.kind + x.length} className={now ? "sim-now" : ""}>
                        <td>{x.length === r.after.max ? "ab " : ""}{x.length}× {NAME[x.kind]}{now && <b> ◄ jetzt</b>}</td>
                        <td className="num">{x.games}{x.games < FEW && <div className="tiny muted">wenig</div>}</td>
                        <td className="num"><b>{pc(chance(x.p_over))}</b></td>
                        <td className="num small muted">{lo === null ? "–" : `${fmt(lo * 100, 0)}–${fmt(hi! * 100, 0)} %`}</td>
                        <td className="small">{real ? <b>auffällig</b> : <span className="muted">Zufall möglich</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="tiny muted" style={{ marginTop: 6 }}>
              Rein mathematisch hat ein Spiel kein Gedächtnis: Nach 3× Over ist die Chance so groß wie immer. „Auffällig“ heißt, der normale Wert liegt
              außerhalb des Zufallsbereichs. Bei zehn Zeilen passiert das auch ohne echten Grund ab und zu.
            </div>
          </div>

          <div className="panel">
            <h2>2. Wie viel muss ich einsetzen, um wieder im Plus zu sein?</h2>
            <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
              <label className="small">Quote <input style={{ width: 70 }} inputMode="decimal" value={oddsText} placeholder={fmt(r.plan.odds, 2)} onChange={(e) => setOddsText(e.target.value)} /></label>
              <label className="small">höchstens <select value={steps} onChange={(e) => setSteps(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select> Stufen</label>
              <select value={full ? "1" : "0"} aria-label="Ziel" onChange={(e) => setFull(e.target.value === "1")}>
                <option value="1">Verluste zurück + normaler Gewinn</option>
                <option value="0">nur Verluste zurück (±0)</option>
              </select>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Wette</th><th className="num">Einsatz</th><th className="num">bisher gesamt</th><th className="num">Plus bei Treffer</th><th className="num">Treffer bis hier</th></tr></thead>
                <tbody>
                  {r.plan.rows.map((x) => (
                    <tr key={x.step}><td>{x.step}.<span className="tiny muted">{x.step === 1 ? " Start" : ` nach ${x.step - 1}× verloren`}</span></td>
                      <td className="num"><b>{fmt(x.stake, 2)}</b></td><td className="num">{fmt(x.total, 2)}</td>
                      <td className={`num ${tone(x.profit > 0.004 ? 1 : 0)}`}>{signed(Math.abs(x.profit) < 0.005 ? 0 : x.profit)}</td><td className="num">{pc(x.p_won)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {last && r.plan.p_bust !== null && (
              <div className="note" style={{ marginTop: 8 }}>
                <b>Das Risiko:</b> Mit {pc(r.plan.p_bust, 2)} gehen alle {steps} Wetten verloren, dann sind <b className="neg">{fmt(r.plan.loss, 2)} Einheiten</b> weg.
                Spielst du das 100-mal, passiert es mit {pc(r.plan.bust_100, 0)} mindestens einmal.
                Im Schnitt bringt ein Durchgang <b className={tone(r.plan.expected)}>{signed(r.plan.expected ?? 0, 3)}</b> Einheiten.
                Für Plus brauchst du bei Quote {fmt(r.plan.odds, 2)} mehr als <b>{pc(r.plan.break_even)}</b> Treffer, bisher sind es {pc(r.plan.p)}.
              </div>
            )}
            <div className="tiny muted" style={{ marginTop: 6 }}>
              {odds ? "Eigene Quote. " : r.avg_odds ? `Quote = Durchschnitt aus ${r.odds_games} Spielen mit echter Quote. ` : "Keine echten Quoten gespeichert, gerechnet mit der Standardquote. "}
              Höhere Einsätze ändern nur, wann du verlierst: viele kleine Gewinne, dafür selten ein großer Verlust. Die Rendite je Einsatz bleibt auf Dauer gleich.
            </div>
          </div>

          <div className="panel">
            <h2>3. Probe mit echten Spielen</h2>
            <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
              <span className="small">Auf {NAME[side]} einsteigen</span>
              <select value={wait} aria-label="Einstieg" onChange={(e) => setWait(Number(e.target.value))}>
                <option value={0}>sofort, bei jedem Spiel</option>
                {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>nach mind. {n}×</option>)}
              </select>
              {wait > 0 && <div className="seg">{(["O", "U"] as const).map((k) => <button key={k} className={waitKind === k ? "" : "secondary"} onClick={() => setWaitKind(k)}>{NAME[k]}</button>)}</div>}
            </div>
            {r.replay.bets === 0 ? <div className="note">So eine Serie kam in dieser Auswahl nie vor einem Spiel vor.</div> : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>{r.replay.bets} Wetten</th><th className="num">Profit</th><th className="num">Rendite</th><th className="num">größter Einsatz</th><th className="num">tiefster Rückgang</th></tr></thead>
                    <tbody>
                      {([["immer 1 Einheit", r.replay.flat], ["mit Erhöhen", r.replay.ladder]] as const).map(([t, x]) => (
                        <tr key={t}><td>{t}</td><td className={`num ${tone(x.profit)}`}><b>{signed(x.profit)}</b></td><td className={`num ${tone(x.roi)}`}>{x.roi === null ? "–" : `${signed(x.roi * 100, 1)} %`}</td>
                          <td className="num">{fmt(x.max_stake, 2)}</td><td className="num">{x.max_drop ? `−${fmt(x.max_drop, 2)}` : "0"}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="small" style={{ marginTop: 6 }}>
                  {r.replay.won}× zurück ins Plus geholt, <b className={r.replay.busts ? "neg" : ""}>{r.replay.busts}× alle {steps} Stufen verloren</b>.
                  {r.replay.open_loss > 0 && <> Noch offen: −{fmt(r.replay.open_loss, 2)}.</>}
                </div>
                <div className="tiny muted" style={{ marginTop: 6 }}>
                  Nach einem Verlust geht es mit dem nächsten Spiel weiter, das erst nach dem Ergebnis beginnt.{key ? "" : " Jede Liga läuft für sich."}
                  {" "}{r.replay.real_odds} von {r.replay.bets} Wetten mit echter Quote, sonst mit {fmt(r.plan.odds, 2)}.
                  {" "}Ein Plus mit Erhöhen ist in einer einzelnen Liga oft Glück: Ein einziger Komplettverlust mehr kostet rund {fmt(r.plan.loss, 0)} Einheiten. Vergleiche mit „alle Ligen“.
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
