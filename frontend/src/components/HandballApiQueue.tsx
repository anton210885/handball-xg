import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, HapiQueueComp } from "../api";
import { dateTime } from "../labels";
import { useLoad } from "../useLoad";

const KIND: Record<string, string> = { season: "Spielplan", upcoming: "nächste Spiele", lineups: "Spielerstatistik" };
const PER_DAY = 45; // 50 pro Tag, 5 bleiben als Reserve
const utc = (iso: string) => new Date(iso.endsWith("Z") ? iso : iso + "Z").toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
const gender = (g: string) => (g === "women" ? "Frauen" : "Männer");

/** Tägliche HandballAPI-Warteschlange: Kontingent, Fortschritt je Saison und welche Spiele von dort geladen wurden. */
export default function HandballApiQueue() {
  const res = useLoad(() => api.hapiQueue(), []);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const d = res.data;

  // Während ein Lauf aktiv ist, alle 5 Sekunden neu laden
  useEffect(() => {
    if (!d?.status.running) return;
    const t = window.setTimeout(() => res.reload(), 5000);
    return () => window.clearTimeout(t);
  }, [d]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await res.reload();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const comps = d?.competitions ?? [];
  const queued = comps.filter((c) => c.auto);
  const open = queued.reduce((n, c) => n + c.open, 0);
  const shown = showAll ? comps : queued;

  return (
    <div className="panel table-wrap">
      <h2>HandballAPI – tägliches Nachladen</h2>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Für die markierten Saisons lädt das Tool bei jedem automatischen Import erst den Spielplan, dann die Spielerstatistik
        (Würfe, Tore, Paraden) – eine Abfrage pro Spiel, die neuesten zuerst. Das Gratis-Abo erlaubt 50 Abfragen am Tag; 5 bleiben
        als Reserve. Ist das Tageslimit erreicht, geht es am nächsten Tag (UTC) automatisch weiter. Jede Antwort wird gespeichert
        und nie zweimal geholt.
      </div>
      {d && (
        <div className="row" style={{ gap: 16, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
          <span>
            Heute übrig: <b>{d.remaining ?? "?"}</b> von {d.limit}
            {d.remaining == null && <span className="muted small"> (noch keine Abfrage heute)</span>}
          </span>
          <span>
            Offen: <b>{open}</b> Spiele{open > 0 && <span className="muted small"> (≈ {Math.ceil(open / PER_DAY)} Tage)</span>}
          </span>
          <button disabled={d.status.running || !queued.length} onClick={() => act(() => api.hapiQueueRun())}>
            {d.status.running ? "Lädt …" : "Jetzt laden"}
          </button>
          {d.status.message && (
            <span className="small muted">
              Letzter Lauf{d.status.last_run ? ` ${utc(d.status.last_run)}` : ""}: {d.status.message}
            </span>
          )}
        </div>
      )}
      {(error || res.error) && <div className="small neg">Fehler: {error || res.error}</div>}

      <table>
        <thead>
          <tr>
            <th>Liga</th>
            <th>Saison</th>
            <th className="num">Spiele</th>
            <th className="num">beendet</th>
            <th className="num" title="Beendete Spiele mit Wurfdaten aus irgendeiner Quelle">mit Würfen</th>
            <th className="num" title="Davon mit Spielerstatistik aus der HandballAPI">davon HandballAPI</th>
            <th className="num" title="Beendete Spiele, deren Spielerstatistik noch geholt wird">offen</th>
            <th>Spielplan</th>
            <th title="In der täglichen Warteschlange">automatisch</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => (
            <tr key={c.id}>
              <td>{c.league} {gender(c.gender)} <span className="muted small">{c.country}</span></td>
              <td>{c.season}</td>
              <td className="num">{c.games}</td>
              <td className="num">{c.finished}</td>
              <td className="num">{c.with_shots}</td>
              <td className="num">{c.from_api}</td>
              <td className="num">{c.auto ? c.open : "–"}</td>
              <td className="small">
                {!c.auto ? "–" : c.schedule_done ? (c.last_refresh ? `komplett · aktualisiert ${c.last_refresh}` : "komplett") : `läuft (Seite ${c.pages + 1})`}
              </td>
              <td>
                <input type="checkbox" checked={c.auto} onChange={(e) => act(() => api.hapiQueueToggle(c.id, e.target.checked))} />
              </td>
            </tr>
          ))}
          {!shown.length && (
            <tr>
              <td colSpan={9} className="muted small">Noch keine Saison in der Warteschlange – unten eine hinzufügen.</td>
            </tr>
          )}
        </tbody>
      </table>
      <label className="small" style={{ display: "block", margin: "6px 0 12px" }}>
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> auch Saisons mit HandballAPI-ID zeigen, die nicht in der Warteschlange sind
      </label>

      <AddSeason comps={comps} onAdd={(body) => act(() => api.hapiQueueAdd(body))} />

      {!!d?.per_day.length && (
        <>
          <h3>Abfragen je Tag</h3>
          <table style={{ width: "auto" }}>
            <thead>
              <tr><th>Tag (UTC)</th><th className="num">Spielplan</th><th className="num">nächste Spiele</th><th className="num">Spielerstatistik</th><th className="num">gesamt</th></tr>
            </thead>
            <tbody>
              {d.per_day.map((r) => (
                <tr key={r.day}>
                  <td>{r.day}</td><td className="num">{r.season}</td><td className="num">{r.upcoming}</td><td className="num">{r.lineups}</td>
                  <td className="num"><b>{r.season + r.upcoming + r.lineups}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {!!d?.recent.length && (
        <>
          <h3>Zuletzt über HandballAPI geladen</h3>
          <table>
            <thead>
              <tr><th>Abgefragt</th><th>Was</th><th>Liga</th><th>Spiel</th><th>Ergebnis</th><th>Antwort</th></tr>
            </thead>
            <tbody>
              {d.recent.map((r, i) => (
                <tr key={i}>
                  <td className="small">{utc(r.at)}</td>
                  <td className="small">{KIND[r.kind] ?? r.kind}</td>
                  <td className="small">{r.competition}</td>
                  <td>
                    {r.game_id ? <Link to={`/spiele/${r.game_id}`}>{r.match}</Link> : <span className="muted">–</span>}
                    {r.date && <div className="muted tiny">{dateTime(r.date)}</div>}
                  </td>
                  <td>{r.score ?? ""}</td>
                  <td className={"small" + (r.result === "ohne Wurfdaten" ? " neg" : "")}>{r.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

type AddBody = { tournament_id: number; season_id: number; season: string; country: string; league: string; gender: string };

/** Neue Saison einer Liga, die schon eine HandballAPI-Turnier-ID hat. Die Saisonliste kostet eine Abfrage. */
function AddSeason({ comps, onAdd }: { comps: HapiQueueComp[]; onAdd: (b: AddBody) => void }) {
  const leagues = useMemo(() => {
    const m = new Map<string, { tournament_id: number; country: string; league: string; gender: string }>();
    for (const c of comps) {
      if (c.country && c.league) m.set(`${c.tournament_id}|${c.gender}`, { tournament_id: c.tournament_id, country: c.country, league: c.league, gender: c.gender });
    }
    return [...m.entries()].sort((a, b) => `${a[1].country}${a[1].league}${a[1].gender}`.localeCompare(`${b[1].country}${b[1].league}${b[1].gender}`));
  }, [comps]);
  const [key, setKey] = useState("");
  const [seasons, setSeasons] = useState<{ id: number; name: string | null; year: string | null }[] | null>(null);
  const [seasonId, setSeasonId] = useState("");
  const [label, setLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const lg = leagues.find(([k]) => k === key)?.[1];

  const loadSeasons = async () => {
    if (!lg) return;
    setErr(null);
    try {
      setSeasons((await api.hapiSeasons(lg.tournament_id)).seasons);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const pickSeason = (id: string) => {
    setSeasonId(id);
    const s = seasons?.find((x) => String(x.id) === id);
    const m = (s?.year || s?.name || "").match(/(\d{2})\/(\d{2})/);
    setLabel(m ? `${m[1]}/${m[2]}` : "");
  };

  return (
    <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
      <b className="small">Saison hinzufügen:</b>
      <select value={key} onChange={(e) => { setKey(e.target.value); setSeasons(null); setSeasonId(""); setLabel(""); }}>
        <option value="">Liga wählen …</option>
        {leagues.map(([k, l]) => (
          <option key={k} value={k}>{l.country} · {l.league} {gender(l.gender)}</option>
        ))}
      </select>
      {lg && !seasons && (
        <button className="secondary" onClick={loadSeasons} title="Kostet eine HandballAPI-Abfrage">Saisons laden (1 Abfrage)</button>
      )}
      {seasons && (
        <select value={seasonId} onChange={(e) => pickSeason(e.target.value)}>
          <option value="">Saison wählen …</option>
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>{s.name ?? s.year} ({s.id})</option>
          ))}
        </select>
      )}
      {seasonId && (
        <>
          <input className="cell" style={{ width: 70 }} placeholder="25/26" value={label} onChange={(e) => setLabel(e.target.value)} />
          <button disabled={!/^\d{2}\/\d{2}$/.test(label)}
            onClick={() => lg && onAdd({ tournament_id: lg.tournament_id, season_id: Number(seasonId), season: label, country: lg.country, league: lg.league, gender: lg.gender })}>
            In Warteschlange
          </button>
        </>
      )}
      {err && <span className="small neg">{err}</span>}
    </div>
  );
}
