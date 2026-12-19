import { useMemo, useState } from "react";
import { api, TelegramStrategy } from "../api";
import { dateTime } from "../labels";
import { useLoad } from "../useLoad";

const LIGHT_NAME: Record<string, string> = { green: "grün", yellow: "gelb", red: "rot", grey: "grau" };
const LIGHT_DOT: Record<string, string> = { green: "var(--good)", yellow: "#d4a017", red: "var(--bad)", grey: "var(--muted)" };
const MARKET: Record<string, string> = { over: "Over", under: "Under", home: "Heimsieg", draw: "Unentschieden", away: "Auswärtssieg",
  hdp_home: "Handicap Heim", hdp_away: "Handicap Gast" };

/** Telegram: Einrichtung prüfen, Chat verbinden, Testnachricht, jetzt senden. */
export default function TelegramPanel() {
  const st = useLoad(() => api.telegramStatus(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (name: string, fn: () => Promise<any>, ok: (r: any) => string) => {
    setBusy(name); setMsg(null);
    try {
      setMsg(ok(await fn()));
      await st.reload();
    } catch (e: any) {
      setMsg(`Fehler: ${e.message}`);
    } finally {
      setBusy(null);
    }
  };
  const s = st.data;
  return (
    <div className="panel">
      <h2>Telegram</h2>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Nachricht bei jedem neuen Tipp{s?.mode === "selected" ? ` der ${s.selected} ausgewählten Strategien` : s && !s.lights.includes("all") ? ` von Strategien mit ${s.lights.map((l) => LIGHT_NAME[l] ?? l).join(" oder ")}er Ampel` : ""}, jeden Morgen um {s?.daily_hour ?? 8} Uhr
        (Schweizer Zeit) eine Übersicht der Tipps des Tages, einen Serien-Alarm für Spiele des Tages (Team-Serie über Median ⚠️ oder
        über Rekord 🚨) und nach dem Spiel das Ergebnis. Jede Nachricht kommt nur einmal.
      </div>
      {s && !s.token && (
        <div className="small" style={{ marginBottom: 8 }}>
          ⚠️ Noch kein Bot eingetragen: <code>TELEGRAM_BOT_TOKEN=…</code> in <code>backend/.env</code> auf dem Server ergänzen und den Dienst neu starten.
        </div>
      )}
      {s?.token && !s.chat && (
        <div className="small" style={{ marginBottom: 8 }}>
          Bot gefunden. Schreib deinem Bot in Telegram kurz etwas (z. B. „hallo“) und tippe dann auf <b>Telegram verbinden</b>.
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span className={`tag ${s?.token && s?.chat ? "good" : ""}`}>{!s ? "…" : s.token && s.chat ? "✓ verbunden" : s.token ? "Bot da, Chat fehlt" : "nicht eingerichtet"}</span>
        <button className="secondary" disabled={!s?.token || !!busy} onClick={() => act("connect", api.telegramConnect, (r) => `Verbunden${r.chat ? ` mit ${r.chat}` : ""} – Bestätigung wurde geschickt.`)}>
          {busy === "connect" ? "Verbinde …" : "Telegram verbinden"}</button>
        <button className="secondary" disabled={!s?.chat || !!busy} onClick={() => act("test", api.telegramTest, () => "Testnachricht geschickt.")}>
          {busy === "test" ? "Sende …" : "Testnachricht senden"}</button>
        <button className="secondary" disabled={!s?.chat || !!busy} onClick={() => act("run", api.telegramRun,
          (r) => r.skipped ? `Nichts gesendet: ${r.skipped}` : `${r.picks ?? 0} neue Tipps, ${r.daily ?? 0} Übersicht, ${r.results ?? 0} Ergebnisse gesendet.`)}>
          {busy === "run" ? "Prüfe …" : "Jetzt prüfen und senden"}</button>
        <span className="small muted">{msg ?? (s?.last_run ? `Zuletzt ${dateTime(s.last_run + "Z")}: ${s.message}` : "")}</span>
      </div>
      {s && <StrategyPicker lights={s.lights} onChange={st.reload} />}
    </div>
  );
}

/** Welche Strategien per Telegram kommen: automatisch nach Ampel oder nur die angehakten. */
function StrategyPicker({ lights, onChange }: { lights: string[]; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const list = useLoad(() => (open ? api.telegramStrategies() : Promise.resolve(null)), [open]);
  const [err, setErr] = useState<string | null>(null);
  const [market, setMarket] = useState("");
  const d = list.data;
  const chosen = useMemo(() => new Set((d?.strategies ?? []).filter((x) => x.selected).map((x) => x.id)), [d]);
  const rows = (d?.strategies ?? []).filter((x) => !market || x.market === market);
  const markets = [...new Set((d?.strategies ?? []).map((x) => x.market))];

  const save = async (mode: "lights" | "selected", ids: Set<number>) => {
    setErr(null);
    try {
      await api.telegramSetStrategies(mode, [...ids]);
      await list.reload();
      onChange();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const toggle = (x: TelegramStrategy) => {
    const next = new Set(chosen);
    next.has(x.id) ? next.delete(x.id) : next.add(x.id);
    save("selected", next);
  };
  // Beim Wechsel auf „nur ausgewählte“ ohne Auswahl: die übernehmen, die gerade per Ampel kommen
  const toSelected = () =>
    save("selected", chosen.size ? chosen : new Set((d?.strategies ?? []).filter((x) => x.sent).map((x) => x.id)));
  const byLight = () => new Set((d?.strategies ?? []).filter((x) => lights.includes(x.light)).map((x) => x.id));

  return (
    <div style={{ marginTop: 12 }}>
      <button className="secondary" onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Strategien für Telegram auswählen</button>
      {open && (
        <div style={{ marginTop: 8 }}>
          {list.loading && !d && <div className="small muted">Lade Strategien und Ampeln …</div>}
          {(err || list.error) && <div className="small neg">Fehler: {err || list.error}</div>}
          {d && (
            <>
              <div className="row" style={{ gap: 16, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                <label className="small">
                  <input type="radio" checked={d.mode === "lights"} onChange={() => save("lights", chosen)} /> automatisch nach Ampel
                  ({lights.map((l) => LIGHT_NAME[l] ?? l).join(", ")})
                </label>
                <label className="small">
                  <input type="radio" checked={d.mode === "selected"} onChange={toSelected} /> nur die angehakten Strategien
                </label>
                <span className="small muted">{d.strategies.filter((x) => x.sent).length} von {d.strategies.length} Strategien kommen per Telegram</span>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                <select value={market} onChange={(e) => setMarket(e.target.value)}>
                  <option value="">alle Märkte</option>
                  {markets.map((m) => <option key={m} value={m}>{MARKET[m] ?? m}</option>)}
                </select>
                <button className="secondary" onClick={() => save("selected", byLight())}>Alle {lights.map((l) => LIGHT_NAME[l] ?? l).join("/")} anhaken</button>
                <button className="secondary" onClick={() => save("selected", new Set())}>Keine</button>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th title="Kommt per Telegram, wenn „nur die angehakten“ gewählt ist">✓</th><th>Ampel</th><th>Strategie</th><th>Markt</th>
                      <th className="num">ROI</th><th className="num">Wetten</th><th title="Kommt mit der aktuellen Einstellung per Telegram">Telegram</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((x) => (
                      <tr key={x.id} style={{ opacity: x.sent ? 1 : 0.6 }}>
                        <td><input type="checkbox" checked={x.selected} onChange={() => toggle(x)} /></td>
                        <td><span style={{ color: LIGHT_DOT[x.light] }}>●</span> <span className="small muted">{LIGHT_NAME[x.light] ?? x.light}</span></td>
                        <td>#{x.id} {x.name}</td>
                        <td className="small">{MARKET[x.market] ?? x.market}</td>
                        <td className={"num" + (x.roi != null ? (x.roi >= 0 ? " pos" : " neg") : "")}>{x.roi != null ? `${(x.roi * 100).toFixed(1)} %` : "–"}</td>
                        <td className="num">{x.bets}</td>
                        <td>{x.sent ? "✓ kommt" : <span className="muted small">–</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {d.mode === "lights" && (
                <div className="small muted" style={{ marginTop: 6 }}>
                  Ein Häkchen wechselt automatisch auf „nur die angehakten Strategien“.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
