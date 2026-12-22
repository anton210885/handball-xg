import { useEffect, useMemo, useRef, useState } from "react";
import { api, HistoryGame, NoLineGame, OU, StreakTeam } from "../api";
import { fmt } from "../labels";
import { useLoad } from "../useLoad";
import { usePersistentState } from "../usePersistentState";

const PAD_L = 40, PAD_R = 12;
const KIND: Record<string, string> = { O: "Over", U: "Under", P: "Push" };
const date = (iso: string) => new Date(iso).toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "2-digit" });
const num = (x: number) => String(x).replace(".", ",");

type Hover = { i: number; x: number; y: number; w: number } | null;
type Mode = "game" | "round";
/** Ein Balken: ein Spiel oder eine Runde (alle Spiele eines Spieltags zusammen). */
type Unit = { key: string; date: string; diff: number; outcome: OU | "N"; label: string; games: HistoryGame[]; noLine: NoLineGame[] };
const pair = (g: NoLineGame | HistoryGame) => (g.opponent ? `${g.home ? "vs" : "@"} ${g.opponent}` : g.match);

const sign = (v: number) => `${v >= 0 ? "+" : ""}${fmt(v, 1)}`;

function unitsOf(games: HistoryGame[], noLine: NoLineGame[], mode: Mode): Unit[] {
  if (mode === "game") {
    const counted: Unit[] = games.map((g, i) => ({ key: String(g.game_id), date: g.date, diff: g.diff, outcome: g.outcome, label: `Spiel ${i + 1} von ${games.length}`, games: [g], noLine: [] }));
    const grey: Unit[] = noLine.map((g) => ({ key: String(g.game_id), date: g.date, diff: 0, outcome: "N", label: "ohne Linie", games: [], noLine: [g] }));
    return [...counted, ...grey].sort((a, b) => a.date.localeCompare(b.date));
  }
  const seasons = [...new Set(games.map((g) => g.season))];
  const map = new Map<string, HistoryGame[]>();
  for (const g of games) {
    const k = `${g.season}|${g.round ?? 0}`;
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(g);
  }
  return [...map.entries()]
    .sort(([a], [b]) => {
      const [sa, ra] = a.split("|"), [sb, rb] = b.split("|");
      return seasons.indexOf(sa) - seasons.indexOf(sb) || Number(ra) - Number(rb);
    })
    .map(([k, gs]) => {
      const o = gs.filter((g) => g.outcome === "O").length, u = gs.filter((g) => g.outcome === "U").length;
      const [season, round] = k.split("|");
      return {
        key: k, date: gs[0].date, games: gs, noLine: noLine.filter((g) => `${g.season}|${g.round ?? 0}` === k), outcome: (o > u ? "O" : u > o ? "U" : "P") as OU,
        diff: gs.reduce((sum, g) => sum + g.diff, 0) / gs.length,
        label: `${seasons.length > 1 ? `${season} · ` : ""}${Number(round) ? `Runde ${round}` : "ohne Runde"}`,
      };
    });
}

/** Verlauf einer Liga (oder eines Teams) in einer Saison: jedes Spiel als Balken „Tore minus Over-Linie“
 *  (nach oben = Over, nach unten = Under) und darunter der laufende Over-Anteil. */
export default function OverUnderChart({ league, gender, seasons, teams, excludeErrors }: {
  league: string; gender: string; seasons: string[]; teams: StreakTeam[]; excludeErrors: boolean;
}) {
  const key = `streaks.chart.${league}|${gender}`;
  const [season, setSeason] = usePersistentState<string>(`${key}.season`, seasons[seasons.length - 1] ?? "");
  const [teamId, setTeamId] = usePersistentState<number | null>(`${key}.team`, null);
  const [mode, setMode] = usePersistentState<Mode>("streaks.chart.mode", "game");
  const d = useLoad(() => api.streakHistory(league, gender, season || null, teamId, excludeErrors), [league, gender, season, teamId, excludeErrors]);
  const games = d.data?.games ?? [];
  const noLine = d.data?.no_line ?? [];
  const allSeasons = d.data?.seasons?.length ? d.data.seasons : seasons;
  const sortedTeams = useMemo(() => [...teams].sort((a, b) => a.team.localeCompare(b.team)), [teams]);

  const sum = useMemo(() => {
    const over = games.filter((g) => g.outcome === "O").length, under = games.filter((g) => g.outcome === "U").length;
    const avg = (f: (g: HistoryGame) => number) => (games.length ? games.reduce((s, g) => s + f(g), 0) / games.length : null);
    return { over, under, push: games.length - over - under, share: over + under ? over / (over + under) : null,
      goals: avg((g) => g.goals), line: avg((g) => g.line), diff: avg((g) => g.diff) };
  }, [games]);

  return (
    <div className="ou-chart">
      <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <b>Verlauf Over/Under</b>
        <label className="small">Saison <select value={season} onChange={(e) => setSeason(e.target.value)}>
          <option value="">alle</option>
          {allSeasons.map((s) => <option key={s} value={s}>{s}</option>)}
        </select></label>
        <label className="small">Team <select value={teamId ?? ""} onChange={(e) => setTeamId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">ganze Liga</option>
          {sortedTeams.map((t) => <option key={t.team_id} value={t.team_id}>{t.team}</option>)}
        </select></label>
        <div className="seg">
          <button className={mode === "game" ? "" : "secondary"} onClick={() => setMode("game")}>pro Spiel</button>
          <button className={mode === "round" ? "" : "secondary"} onClick={() => setMode("round")}
            title="Alle Spiele eines Spieltags zusammen: Balken = Ø Tore minus Linie, Farbe = mehr Over oder mehr Under">pro Runde</button>
        </div>
        {games.length > 0 && (
          <span className="small muted">
            {games.length} Spiele · <span className="ou-lean-O">{sum.over} Over</span> · <span className="ou-lean-U">{sum.under} Under</span>
            {sum.push ? ` · ${sum.push} Push` : ""} · <b>{sum.share === null ? "–" : `${Math.round(sum.share * 100)} % Over`}</b>
            {" "}· Ø {fmt(sum.goals, 1)} Tore bei Ø Linie {fmt(sum.line, 1)} ({sum.diff !== null && sum.diff >= 0 ? "+" : ""}{fmt(sum.diff, 1)})
            {noLine.length > 0 && <span title="Spiele mit Ergebnis, aber ohne Over-Linie: grau gezeigt, nicht mitgezählt"> · {noLine.length} ohne Linie</span>}
          </span>
        )}
      </div>
      {d.error && <div className="error">{d.error}</div>}
      {d.loading && !d.data && <div className="muted small">Lade Verlauf …</div>}
      {d.data && !games.length && <div className="muted small">Keine beendeten Spiele mit Over-Linie in dieser Auswahl.</div>}
      {games.length > 0 && <Charts games={games} noLine={noLine} teamView={teamId !== null} mode={mode} />}
    </div>
  );
}

function Charts({ games, noLine, teamView, mode }: { games: HistoryGame[]; noLine: NoLineGame[]; teamView: boolean; mode: Mode }) {
  const units = useMemo(() => unitsOf(games, noLine, mode), [games, noLine, mode]);
  const byRound = mode === "round";
  const rollN = byRound ? 3 : 10;
  const [hover, setHover] = useState<Hover>(null);
  // Zeichenbreite = tatsächliche Breite, damit Schrift und Balken auf dem Handy nicht winzig werden
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(820);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.min(980, el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = units.length;
  const plotW = W - PAD_L - PAD_R;
  const step = plotW / n;
  const barW = Math.max(1.5, Math.min(byRound ? 28 : 14, step - 2));
  const xOf = (i: number) => PAD_L + step * i + step / 2;

  // Balken: Tore minus Linie, symmetrische Achse
  const H1 = 190, top1 = 10, mid = top1 + (H1 - 20) / 2;
  const maxAbs = Math.max(4, ...units.map((u) => Math.abs(u.diff)));
  const lim = Math.ceil(maxAbs / 4) * 4;
  const yDiff = (v: number) => mid - (v / lim) * ((H1 - 20) / 2);
  const ticks1 = [-lim, -lim / 2, 0, lim / 2, lim];

  // Over-Anteil: laufend über die Auswahl und über die letzten 10 Spiele
  const H2 = 130, top2 = 8, bottom2 = H2 - 18;
  const yPct = (v: number) => bottom2 - v * (bottom2 - top2);
  const share = (part: HistoryGame[]) => {
    const o = part.filter((g) => g.outcome === "O").length, u = part.filter((g) => g.outcome === "U").length;
    return o + u ? o / (o + u) : null;
  };
  const flat = (part: Unit[]) => part.flatMap((u) => u.games);
  // „letzte 10“ zählt nur Spiele mit Linie; ein graues Spiel übernimmt den Stand davor
  const cum = units.map((_, i) => share(flat(units.slice(0, i + 1))));
  const roll = units.map((_, i) => {
    const part = units.slice(0, i + 1).filter((u) => u.games.length);
    return part.length > (byRound ? 1 : 4) ? share(flat(part.slice(-rollN))) : null;
  });
  const path = (vals: (number | null)[]) => vals.map((v, i) => (v === null ? "" : `${vals[i - 1] == null ? "M" : "L"}${xOf(i).toFixed(1)},${yPct(v).toFixed(1)}`)).join(" ");

  // Monatsmarken auf der x-Achse (bei vielen Spielen nur jede zweite)
  const months = useMemo(() => {
    const out: { i: number; label: string }[] = [];
    let last = "";
    units.forEach((g, i) => {
      const d = new Date(g.date), k = `${d.getFullYear()}-${d.getMonth()}`;
      if (k !== last) { out.push({ i, label: d.toLocaleDateString("de-CH", { month: "short", year: "2-digit" }) }); last = k; }
    });
    const minGap = 46 / step;
    return out.filter((m, j) => j === 0 || m.i - out[j - 1].i >= minGap);
  }, [units, step]);

  const g = hover ? units[hover.i] : null;
  const enter = (i: number) => (e: React.MouseEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    setHover({ i, x: (xOf(i) / W) * box.width, y: e.clientY - box.top, w: box.width });
  };

  return (
    <div className="ou-chart-wrap" ref={ref} onMouseLeave={() => setHover(null)}>
      <div className="tiny muted">{byRound ? "Ø Tore minus Over-Linie je Runde (▲ mehr Over, ▼ mehr Under, grau = gleich viele)" : `Tore minus Over-Linie je Spiel (▲ Over, ▼ Under${noLine.length ? ", grau = ohne Linie" : ""})`}</div>
      <svg viewBox={`0 0 ${W} ${H1}`} className="ou-svg" role="img" aria-label={byRound ? "Tore minus Over-Linie je Runde" : "Tore minus Over-Linie je Spiel"}>
        {ticks1.map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W - PAD_R} y1={yDiff(t)} y2={yDiff(t)} className={t === 0 ? "ou-axis" : "ou-grid"} />
            <text x={PAD_L - 6} y={yDiff(t) + 4} className="ou-tick" textAnchor="end">{t > 0 ? `+${t}` : t}</text>
          </g>
        ))}
        {units.map((x, i) => {
          const y0 = yDiff(0), y1 = yDiff(x.diff);
          if (x.outcome === "N") return <rect key={x.key} x={xOf(i) - barW / 2} width={barW} y={y0 - 5} height={10} rx={Math.min(2, barW / 2)}
            className={`ou-bar ou-bar-N${hover?.i === i ? " is-hover" : ""}`} />;
          const h = Math.max(1.5, Math.abs(y1 - y0));
          return <rect key={x.key} x={xOf(i) - barW / 2} width={barW} y={x.diff >= 0 ? y0 - h : y0} height={h} rx={Math.min(2, barW / 2)}
            className={`ou-bar ou-bar-${x.outcome}${hover?.i === i ? " is-hover" : ""}`} />;
        })}
        {months.map((m) => <text key={m.i} x={xOf(m.i)} y={H1 - 4} className="ou-tick" textAnchor="start">{m.label}</text>)}
        {units.map((x, i) => <rect key={`h${x.key}`} x={PAD_L + step * i} width={step} y={top1} height={H1 - 20 - top1 + 10}
          fill="transparent" onMouseEnter={enter(i)} />)}
      </svg>

      <div className="row tiny muted" style={{ gap: 14, marginTop: 4 }}>
        <span>Over-Anteil:</span>
        <span><i className="ou-key ou-key-cum" /> laufend über die Auswahl{teamView ? " (Team)" : ""}</span>
        <span><i className="ou-key ou-key-roll" /> {byRound ? "letzte 3 Runden" : "letzte 10 Spiele"}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H2}`} className="ou-svg" role="img" aria-label="Laufender Over-Anteil">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W - PAD_R} y1={yPct(t)} y2={yPct(t)} className={t === 0.5 ? "ou-axis ou-half" : "ou-grid"} />
            <text x={PAD_L - 6} y={yPct(t) + 4} className="ou-tick" textAnchor="end">{Math.round(t * 100)} %</text>
          </g>
        ))}
        <path d={path(roll)} className="ou-line ou-line-roll" />
        <path d={path(cum)} className="ou-line ou-line-cum" />
        {hover && cum[hover.i] !== null && <circle cx={xOf(hover.i)} cy={yPct(cum[hover.i]!)} r={4} className="ou-dot-cum" />}
        {hover && roll[hover.i] != null && <circle cx={xOf(hover.i)} cy={yPct(roll[hover.i]!)} r={4} className="ou-dot-roll" />}
        {hover && <line x1={xOf(hover.i)} x2={xOf(hover.i)} y1={top2} y2={bottom2} className="ou-cross" />}
        {units.map((x, i) => <rect key={`h2${x.key}`} x={PAD_L + step * i} width={step} y={top2} height={bottom2 - top2}
          fill="transparent" onMouseEnter={enter(i)} />)}
      </svg>

      {g && hover && (
        <div className="ou-tip" style={{ left: Math.max(0, Math.min(hover.w - 244, hover.x > hover.w * 0.6 ? hover.x - 252 : hover.x + 12)), top: hover.y + 12 }}>
          {byRound ? (
            <>
              <div className="tiny muted">{g.label} · {date(g.games[0].date)}{g.games.length > 1 && date(g.games[g.games.length - 1].date) !== date(g.games[0].date) ? ` – ${date(g.games[g.games.length - 1].date)}` : ""}</div>
              <div><b className="ou-lean-O">{g.games.filter((x) => x.outcome === "O").length} Over</b> · <b className="ou-lean-U">{g.games.filter((x) => x.outcome === "U").length} Under</b>
                {g.games.some((x) => x.outcome === "P") ? ` · ${g.games.filter((x) => x.outcome === "P").length} Push` : ""} · Ø <b>{sign(g.diff)}</b></div>
              {g.games.slice(0, 8).map((x) => (
                <div key={x.game_id} className="tiny">{x.opponent ? `${x.home ? "vs" : "@"} ${x.opponent}` : x.match} {x.score} <span className={`ou-lean-${x.outcome}`}>{sign(x.diff)}</span></div>
              ))}
              {g.games.length > 8 && <div className="tiny muted">… und {g.games.length - 8} weitere</div>}
              {g.noLine.slice(0, 4).map((x) => <div key={x.game_id} className="tiny muted">{pair(x)} {x.score} ohne Linie</div>)}
            </>
          ) : g.outcome === "N" ? (
            <>
              <div className="tiny muted">{date(g.date)} · ohne Linie</div>
              <div><b>{pair(g.noLine[0])}</b> {g.noLine[0].score}</div>
              <div>{g.noLine[0].goals} Tore · keine Over-Linie, zählt nicht mit</div>
            </>
          ) : (
            <>
              <div className="tiny muted">{date(g.date)} · {g.label}</div>
              <div><b>{g.games[0].opponent ? `${g.games[0].home ? "vs" : "@"} ${g.games[0].opponent}` : g.games[0].match}</b> {g.games[0].score}</div>
              <div>{g.games[0].goals} Tore bei Linie {num(g.games[0].line)} → <b className={`ou-lean-${g.outcome}`}>{KIND[g.outcome]} ({g.diff >= 0 ? "+" : ""}{num(g.diff)})</b></div>
            </>
          )}
          <div className="tiny muted">Over-Anteil laufend {cum[hover.i] === null ? "–" : `${Math.round(cum[hover.i]! * 100)} %`}
            {roll[hover.i] != null ? ` · ${byRound ? "letzte 3 Runden" : "letzte 10"}: ${Math.round(roll[hover.i]! * 100)} %` : ""}</div>
        </div>
      )}
    </div>
  );
}
