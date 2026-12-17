import { useState } from "react";
import { api } from "../api";
import { dateTime } from "../labels";
import { useLoad } from "../useLoad";

const LIGHT_NAME: Record<string, string> = { green: "grün", yellow: "gelb", red: "rot", grey: "grau" };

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
        Nachricht bei jedem neuen Tipp{s && !s.lights.includes("all") ? ` von Strategien mit ${s.lights.map((l) => LIGHT_NAME[l] ?? l).join(" oder ")}er Ampel` : ""}, jeden Morgen um {s?.daily_hour ?? 8} Uhr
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
    </div>
  );
}
