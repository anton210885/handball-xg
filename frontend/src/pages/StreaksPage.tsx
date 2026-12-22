import React, { Fragment, useMemo } from "react";
import { api, LastGame, OU, StreakAlarm, StreakCounts, StreakLeague, StreakRuns } from "../api";
import { fmt, pct } from "../labels";
import { useLoad } from "../useLoad";
import OverUnderChart from "../components/OverUnderChart";
import { usePersistentState } from "../usePersistentState";

type Sort = "league" | "current" | "over" | "under";
const KIND: Record<OU, string> = { O: "Over", U: "Under", P: "Push" };

/** Over-Anteil einer Saison: Prozent groß, darunter Over/Under und Spiele. */
function SeasonCell({ c }: { c?: StreakCounts }) {
  if (!c || !c.games) return <td className="num muted">–</td>;
  const lean = c.over_pct === null ? "" : c.over_pct >= 0.55 ? "ou-lean-O" : c.over_pct <= 0.45 ? "ou-lean-U" : "";
  return (
    <td className={`num ${lean}`} title={`${c.over} Over, ${c.under} Under${c.push ? `, ${c.push} Push` : ""} · Ø ${fmt(c.avg_total, 1)} Tore bei Ø Linie ${fmt(c.avg_line, 1)}`}>
      {pct(c.over_pct)}
      <div className="tiny muted">{c.over}–{c.under}{c.push ? `–${c.push}` : ""} · {c.games} Sp.</div>
    </td>
  );
}

function Current({ r }: { r: StreakRuns }) {
  const { kind, length } = r.current;
  if (!kind) return <td>–</td>;
  return (
    <td style={{ whiteSpace: "nowrap" }}>
      <span className={`ou-badge ou-${kind}`}>{length}× {KIND[kind]}</span>
      <AlarmTag a={r.alarm} />
    </td>
  );
}

const num = (x: number) => String(x).replace(".", ",");

/** 🚨 laufende Serie länger als der bisherige Rekord, ⚠️ länger als der Median der Serien ab 2 in Folge. */
function AlarmTag({ a }: { a: StreakAlarm | null | undefined }) {
  if (!a) return null;
  const what = KIND[a.kind];
  return a.level === "record"
    ? <span className="alarm alarm-record" title={`${a.length}× ${what} in Folge – länger als die bisher längste ${what}-Serie (${a.ref})`}>🚨 über Rekord {a.ref}</span>
    : <span className="alarm alarm-median" title={`${a.length}× ${what} in Folge – länger als der Median der ${what}-Serien ab 2 in Folge (${num(a.ref)}); Rekord ${a.record}`}>⚠️ über Median {num(a.ref)}</span>;
}

const hasAlarm = (r: StreakRuns) => !!r.alarm;

/** Letzte Spiele als Kästchen, ältestes links, neuestes rechts; grau „–“ = Spiel ohne Over-Linie (zählt nicht). */
function LastBoxes({ r }: { r: StreakRuns }) {
  const seq = r.recent ?? r.last.slice(-10), games = r.recent_games ?? r.last_games?.slice(-10);
  const tip = (x: string, g?: LastGame) => g
    ? `${new Date(g.date).toLocaleDateString("de-CH")} · ${g.opponent ? `${g.home ? "vs" : "@"} ${g.opponent}` : g.match} · ${g.score}\n`
      + (g.line === null ? `${g.goals} Tore · keine Over-Linie vorhanden – zählt nicht mit` : `${g.goals} Tore bei Linie ${String(g.line).replace(".", ",")} → ${KIND[x as OU]}`)
    : KIND[x as OU];
  return (
    <div className="ou-last">
      {[...seq].map((x, i) => (
        <span key={i} className="ou-col" title={tip(x, games?.[i])}>
          <span className={`ou-dot ou-${x}`}>{x === "N" ? "–" : x}</span>
          {games?.[i] && <span className="ou-goals">{games[i].goals}</span>}
        </span>
      ))}
      {!!r.recent_hidden && <span className="tiny muted" title={`${r.recent_hidden} weitere Spiele ohne Over-Linie in diesem Zeitraum`}>+{r.recent_hidden}</span>}
    </div>
  );
}

function Last({ r }: { r: StreakRuns }) {
  return <td style={{ whiteSpace: "nowrap" }}><LastBoxes r={r} /></td>;
}

/** Over in den letzten n Spielen als Text, z. B. „7/10“. */
const lastN = (seq: string, n: number) => {
  const part = seq.slice(-n), over = [...part].filter((x) => x === "O").length, under = [...part].filter((x) => x === "U").length;
  const share = over + under ? over / (over + under) : null;
  return { text: part.length ? `${over}/${part.length}` : "–", lean: share === null ? "" : share >= 0.55 ? "ou-lean-O" : share <= 0.45 ? "ou-lean-U" : "" };
};

/** Handy: eine Karte statt einer breiten Tabellenzeile. */
function StreakCard({ r, title, sub, seasons, onTitle, children }: {
  r: StreakRuns; title: React.ReactNode; sub?: React.ReactNode; seasons: string[]; onTitle?: () => void; children?: React.ReactNode;
}) {
  const { kind, length } = r.current;
  const chip = (label: string, value: string, lean = "", tip?: string) => (
    <span className={`sc-chip ${lean}`} title={tip}><span className="muted">{label}</span> <b>{value}</b></span>
  );
  const pctLean = (c?: StreakCounts) => (!c || c.over_pct === null ? "" : c.over_pct >= 0.55 ? "ou-lean-O" : c.over_pct <= 0.45 ? "ou-lean-U" : "");
  const l10 = lastN(r.last, 10), l20 = lastN(r.last, 20);
  return (
    <div className="streak-card">
      <div className="sc-head">
        <div className="sc-title">
          {onTitle ? <button className="link-btn" onClick={onTitle}>{title}</button> : <b>{title}</b>}
          {sub && <div className="tiny muted">{sub}</div>}
        </div>
        {kind && <span className={`ou-badge ou-${kind}`}>{length}× {KIND[kind]}</span>}
        <AlarmTag a={r.alarm} />
      </div>
      <LastBoxes r={r} />
      <div className="sc-chips">
        {chip("letzte 10", l10.text, l10.lean, "Over in den letzten 10 Spielen")}
        {chip("letzte 20", l20.text, l20.lean, "Over in den letzten 20 Spielen")}
        {seasons.map((s) => r.seasons[s]?.games ? <Fragment key={s}>{chip(s, pct(r.seasons[s].over_pct), pctLean(r.seasons[s]), `${r.seasons[s].over}–${r.seasons[s].under} in ${r.seasons[s].games} Spielen`)}</Fragment> : null)}
        {chip("gesamt", pct(r.total.over_pct), pctLean(r.total), `${r.total.over}–${r.total.under} in ${r.total.games} Spielen`)}
        {chip("Rekord", `${r.longest_over}× O · ${r.longest_under}× U`, "", "Längste Over- und Under-Serie")}
        {(r.runs_over || r.runs_under) ? chip("Ø Serie", `${fmt(r.avg_over, 1)} O · ${fmt(r.avg_under, 1)} U`, "", RUN_HINT(r)) : null}
        {(r.runs_over || r.runs_under) ? chip("Median", `${fmt(r.median_over, 1)} O · ${fmt(r.median_under, 1)} U`, "", RUN_HINT(r)) : null}
      </div>
      {children}
    </div>
  );
}

/** Over in den letzten n Spielen, z. B. „6 / 10“ und Prozent ohne Push. */
function LastN({ seq, n }: { seq: string; n: number }) {
  const part = seq.slice(-n);
  if (!part.length) return <td className="num muted">–</td>;
  const over = [...part].filter((x) => x === "O").length, under = [...part].filter((x) => x === "U").length;
  const share = over + under ? over / (over + under) : null;
  const lean = share === null ? "" : share >= 0.55 ? "ou-lean-O" : share <= 0.45 ? "ou-lean-U" : "";
  return (
    <td className={`num ${lean}`} title={`Letzte ${part.length} Spiele: ${over} Over, ${under} Under${part.length - over - under ? `, ${part.length - over - under} Push` : ""}`}>
      {over} / {part.length}
      <div className="tiny muted">{pct(share)}</div>
    </td>
  );
}

const RUN_HINT = (r: StreakRuns) =>
  `Länge der Serien ab 2 in Folge (ein einzelnes Over/Under zählt nicht): ${r.runs_over} Over-Serien, ${r.runs_under} Under-Serien`;

/** Längste Serie groß, darunter Durchschnitt und Median der Serien ab 2 in Folge. */
function RunLen({ longest, avg, med, n, kind }: { longest: number; avg: number | null; med: number | null; n: number; kind: string }) {
  return (
    <td className="num" title={`${kind}: längste Serie ${longest}; ${n} Serien ab 2 in Folge – Durchschnitt ${fmt(avg, 2)}, Median ${fmt(med, 1)}`}>
      {longest || "–"}
      {n > 0 && <div className="tiny muted">Ø {fmt(avg, 1)} · Med {fmt(med, 1)}</div>}
    </td>
  );
}

function RunCells({ r, seasons }: { r: StreakRuns; seasons: string[] }) {
  return (
    <>
      {seasons.map((s) => <SeasonCell key={s} c={r.seasons[s]} />)}
      <SeasonCell c={r.total} />
      <LastN seq={r.last} n={10} />
      <LastN seq={r.last} n={20} />
      <RunLen longest={r.longest_over} avg={r.avg_over} med={r.median_over} n={r.runs_over} kind="Over" />
      <RunLen longest={r.longest_under} avg={r.avg_under} med={r.median_under} n={r.runs_under} kind="Under" />
      <Current r={r} />
      <Last r={r} />
    </>
  );
}

const sortRuns = <T extends StreakRuns>(list: T[], sort: Sort, name: (x: T) => string) => {
  const cur = (x: T, k: OU) => (x.current.kind === k ? x.current.length : 0);
  return [...list].sort((a, b) =>
    sort === "current" ? b.current.length - a.current.length || name(a).localeCompare(name(b))
      : sort === "over" ? cur(b, "O") - cur(a, "O") || (b.total.over_pct ?? 0) - (a.total.over_pct ?? 0)
        : sort === "under" ? cur(b, "U") - cur(a, "U") || (a.total.over_pct ?? 1) - (b.total.over_pct ?? 1)
          : name(a).localeCompare(name(b)));
};

function Teams({ league, seasons, sort, onlyAlarm }: { league: StreakLeague; seasons: string[]; sort: Sort; onlyAlarm: boolean }) {
  const teams = sortRuns(onlyAlarm ? league.teams.filter(hasAlarm) : league.teams, sort === "league" ? "current" : sort, (t) => t.team);
  return (
    <>
    <div className="show-m sc-teams">
      {teams.map((t) => (
        <StreakCard key={t.team_id} r={t} title={t.team} seasons={seasons}
          sub={`letztes Spiel ${new Date(t.last_game).toLocaleDateString("de-CH")} · ${t.total.games} Spiele`} />
      ))}
    </div>
    <div className="table-wrap hide-m">
      <table className="streak-table streak-teams">
        <thead>
          <tr>
            <th>Team</th>
            {seasons.map((s) => <th key={s} className="num">Over {s}</th>)}
            <th className="num">Over gesamt</th><th className="num">Over letzte 10</th><th className="num">Over letzte 20</th><th className="num" title="Längste Over-Serie; darunter Durchschnitt und Median der Serien ab 2 in Folge">längste Over</th><th className="num" title="Längste Under-Serie; darunter Durchschnitt und Median der Serien ab 2 in Folge">längste Under</th>
            <th>aktuell</th><th>letzte 10 Spiele</th>
          </tr>
        </thead>
        <tbody>
          {teams.map((t) => (
            <tr key={t.team_id}>
              <td>{t.team}<div className="tiny muted">letztes Spiel {new Date(t.last_game).toLocaleDateString("de-CH")}</div></td>
              <RunCells r={t} seasons={seasons} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

export default function StreaksPage() {
  const [excludeErrors, setExcludeErrors] = usePersistentState("streaks.excludeErrors", true);
  const [gender, setGender] = usePersistentState("streaks.gender", "all");
  const [search, setSearch] = usePersistentState("streaks.search", "");
  const [sort, setSort] = usePersistentState<Sort>("streaks.sort", "league");
  const [open, setOpen] = usePersistentState<string[]>("streaks.open", []);
  const [onlyAlarm, setOnlyAlarm] = usePersistentState("streaks.onlyAlarm", false);
  const d = useLoad(() => api.streaks(excludeErrors), [excludeErrors]);

  const seasons = useMemo(() => (d.data?.seasons ?? []).slice(-3), [d.data]);
  const leagues = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (d.data?.leagues ?? []).filter((l) => (gender === "all" || l.gender === gender) && (!q || l.league.toLowerCase().includes(q))
      && (!onlyAlarm || hasAlarm(l) || l.teams.some(hasAlarm)));
    return sortRuns(list, sort, (l) => `${l.league} ${l.gender_label}`);
  }, [d.data, gender, search, sort, onlyAlarm]);
  const alarms = useMemo(() => {
    let rec = 0, med = 0;
    for (const l of d.data?.leagues ?? []) for (const r of [l, ...l.teams]) {
      if (r.alarm?.level === "record") rec++; else if (r.alarm) med++;
    }
    return { rec, med };
  }, [d.data]);
  const id = (l: StreakLeague) => `${l.league}|${l.gender}`;
  const toggle = (k: string) => setOpen(open.includes(k) ? open.filter((x) => x !== k) : [...open, k]);
  const cols = 9 + seasons.length;

  return (
    <div>
      <h1>Over/Under-Serien</h1>
      <div className="panel">
        <div className="small muted" style={{ marginBottom: 8 }}>
          Jedes beendete Spiel mit Over-Linie des Buchmachers: <b>Over</b> = mehr Tore als die Linie, <b>Under</b> = weniger,
          <b> Push</b> = genau die Linie (beendet eine Serie). Prozent = Over-Anteil ohne Push. Serien laufen über alle Saisons
          in zeitlicher Reihenfolge; <b>aktuell</b> = Serie bis zum letzten gespielten Spiel. Ab 55 % Over grün markiert, ab 55 % Under orange.
          Graues Kästchen <b>–</b> = Spiel mit Ergebnis, aber ohne Over-Linie: Es wird nur gezeigt und zählt nirgends mit.
          Alarm für die laufende Serie (ab 2 in Folge): <b>⚠️</b> länger als der Median der bisherigen Serien derselben Art, <b>🚨</b> länger als die bisher längste.
        </div>
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
          <div className="seg">
            {([["all", "Alle"], ["men", "Männer"], ["women", "Frauen"]] as const).map(([k, label]) => (
              <button key={k} className={gender === k ? "" : "secondary"} onClick={() => setGender(k)}>{label}</button>
            ))}
          </div>
          <input placeholder="Liga suchen …" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 180 }} />
          <label>Sortieren <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="league">nach Liga</option>
            <option value="current">längste aktuelle Serie</option>
            <option value="over">aktuelle Over-Serie</option>
            <option value="under">aktuelle Under-Serie</option>
          </select></label>
          <label className="small" title="Nur Ligen und Teams, deren laufende Serie länger ist als der Median oder der bisherige Rekord">
            <input type="checkbox" checked={onlyAlarm} onChange={(e) => setOnlyAlarm(e.target.checked)} /> nur Alarme
            {d.data && <span className="muted"> (🚨 {alarms.rec} · ⚠️ {alarms.med})</span>}</label>
          <label className="small"><input type="checkbox" checked={excludeErrors} onChange={(e) => setExcludeErrors(e.target.checked)} /> Spiele mit Datenfehlern weglassen</label>
          {open.length > 0 && <button className="secondary" onClick={() => setOpen([])}>alle Teams zuklappen</button>}
        </div>
      </div>

      <div className="panel">
        {d.error && <div className="error">{d.error}</div>}
        {!d.data && !d.error && <div className="muted">Lade Serien … (nach einem Neustart des Servers kann das eine Minute dauern)</div>}
        {d.data && (
          <div className="show-m">
            {leagues.map((l) => {
              const k = id(l), isOpen = open.includes(k);
              return (
                <StreakCard key={k} r={l} seasons={seasons} onTitle={() => toggle(k)}
                  title={<>{isOpen ? "▾" : "▸"} {l.league} <span className="tag">{l.gender_label}</span></>}
                  sub={`${l.teams.length} Teams · letztes Spiel ${new Date(l.last_game).toLocaleDateString("de-CH")}`}>
                  {isOpen && <>
                    <OverUnderChart league={l.league} gender={l.gender} seasons={d.data!.seasons} teams={l.teams} excludeErrors={excludeErrors} />
                    <Teams league={l} seasons={seasons} sort={sort} onlyAlarm={onlyAlarm} />
                  </>}
                </StreakCard>
              );
            })}
            {!leagues.length && <div className="muted">Keine Liga gefunden.</div>}
          </div>
        )}
        {d.data && (
          <div className="table-wrap hide-m">
            <table className="streak-table">
              <thead>
                <tr>
                  <th>Liga</th>
                  {seasons.map((s) => <th key={s} className="num">Over {s}</th>)}
                  <th className="num">Over gesamt</th>
                  <th className="num" title="Wie viele der letzten 10 Spiele über der Linie lagen">Over letzte 10</th>
                  <th className="num" title="Wie viele der letzten 20 Spiele über der Linie lagen">Over letzte 20</th>
                  <th className="num" title="Längste Serie von Over-Spielen in Folge; darunter Durchschnitt (Ø) und Median der Serien ab 2 in Folge">längste Over</th>
                  <th className="num" title="Längste Serie von Under-Spielen in Folge; darunter Durchschnitt (Ø) und Median der Serien ab 2 in Folge">längste Under</th>
                  <th>aktuell</th><th>letzte 10 Spiele</th>
                </tr>
              </thead>
              <tbody>
                {leagues.map((l) => {
                  const k = id(l), isOpen = open.includes(k);
                  return (
                    <Fragment key={k}>
                      <tr className={isOpen ? "selected" : ""}>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button className="link-btn" onClick={() => toggle(k)} title="Verlauf und Teams dieser Liga zeigen">{isOpen ? "▾" : "▸"} {l.league}</button>{" "}
                          <span className="tag">{l.gender_label}</span>
                          <div className="tiny muted">{l.teams.length} Teams · letztes Spiel {new Date(l.last_game).toLocaleDateString("de-CH")}</div>
                        </td>
                        <RunCells r={l} seasons={seasons} />
                      </tr>
                      {isOpen && (
                        <tr className="grid-detail-row"><td colSpan={cols}>
                          <OverUnderChart league={l.league} gender={l.gender} seasons={d.data!.seasons} teams={l.teams} excludeErrors={excludeErrors} />
                          <Teams league={l} seasons={seasons} sort={sort} onlyAlarm={onlyAlarm} />
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
                {!leagues.length && <tr><td colSpan={cols} className="muted">Keine Liga gefunden.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
