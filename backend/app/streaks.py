"""Over/Under-Serien je Liga und Team: wie oft fällt ein Spiel über bzw. unter die Over-Linie des Buchmachers,
wie viele Spiele in Folge, und wie lautet die aktuelle Serie."""
from __future__ import annotations

from collections import defaultdict
from statistics import median

from .goal_correlation import _season_key
from .pregame import league_label

GENDER_LABEL = {"men": "Männer", "women": "Frauen"}
MIN_RUN = 2  # ab so vielen gleichen Ausgängen in Folge zählt es als Serie


def outcome(game, features: dict) -> str | None:
    """'O' (mehr Tore als die Linie), 'U' (weniger), 'P' (genau die Linie) oder None (kein Ergebnis / keine Linie)."""
    line = features.get("over_line")
    if not game.finished or game.home_score is None or game.away_score is None or line is None:
        return None
    total = game.home_score + game.away_score
    return "O" if total > line else ("U" if total < line else "P")


def without_line(game, features: dict) -> bool:
    """Beendetes Spiel mit Ergebnis, aber ohne Over-Linie: wird angezeigt, zählt aber in keiner Serie und keinem Anteil."""
    return bool(game.finished) and game.home_score is not None and game.away_score is not None and features.get("over_line") is None


def recent_with_gaps(counted: list[tuple], gaps: list[tuple], n: int = 10, max_gaps: int = 5) -> tuple[list[tuple], int]:
    """Die letzten n gewerteten Spiele und die Spiele ohne Linie dazwischen und danach (höchstens die max_gaps neuesten),
    dazu die Zahl der weggelassenen Spiele ohne Linie.

    Einträge: (Beginn, Spiel-ID, Ausgang, Spiel-Angaben); Spiele ohne Linie haben den Ausgang „N“."""
    part = counted[-n:]
    since = part[0][:2] if part else None
    inside = sorted((x for x in gaps if since is None or x[:2] > since), key=lambda x: x[:2])
    return sorted(part + inside[-max_gaps:], key=lambda x: x[:2]), max(0, len(inside) - max_gaps)


def alarm(kind: str | None, length: int, history: dict[str, list[int]]) -> dict | None:
    """Alarm für die laufende Serie, gemessen an den abgeschlossenen Serien derselben Art:
    „record“ = länger als die bisher längste, „median“ = länger als der Median der Serien ab 2 in Folge."""
    if kind not in ("O", "U") or length < MIN_RUN:
        return None
    past = history.get(kind) or []
    real = [n for n in past if n >= MIN_RUN]
    if not real:
        return None
    prev_max, med = max(past), median(real)
    if length > prev_max:
        return {"level": "record", "kind": kind, "length": length, "ref": prev_max, "median": med}
    if length > med:
        return {"level": "median", "kind": kind, "length": length, "ref": med, "median": med, "record": prev_max}
    return None


def runs(seq: list[str]) -> dict:
    """Längste Over- und Under-Serie, die aktuelle Serie (vom letzten Spiel rückwärts) sowie Durchschnitt und Median
    der Serienlängen. Als Serie zählt erst, was mindestens 2-mal in Folge kam; ein einzelnes Over oder Under nicht.
    Ein Push (Tore = Linie) beendet eine Serie."""
    longest = {"O": 0, "U": 0}
    blocks: dict[str, list[int]] = {"O": [], "U": []}
    cur_kind, cur_len = None, 0
    for x in seq:
        if x == cur_kind:
            cur_len += 1
        else:
            if cur_kind in blocks:
                blocks[cur_kind].append(cur_len)
            cur_kind, cur_len = x, 1
        if x in longest:
            longest[x] = max(longest[x], cur_len)
    history = {k: list(v) for k, v in blocks.items()}  # nur abgeschlossene Serien – Maßstab für den Alarm
    if cur_kind in blocks:
        blocks[cur_kind].append(cur_len)  # die laufende Serie zählt mit
    out = {"longest_over": longest["O"], "longest_under": longest["U"], "current": {"kind": cur_kind, "length": cur_len}}
    out["alarm"] = alarm(cur_kind, cur_len, history)
    for k, name in (("O", "over"), ("U", "under")):
        real = [n for n in blocks[k] if n >= MIN_RUN]
        out[f"runs_{name}"] = len(real)
        out[f"avg_{name}"] = sum(real) / len(real) if real else None
        out[f"median_{name}"] = median(real) if real else None
    return out


def _counts(items: list[tuple]) -> dict:
    """items: (outcome, total, line)."""
    n = len(items)
    over = sum(o == "O" for o, _, _ in items)
    under = sum(o == "U" for o, _, _ in items)
    push = n - over - under
    decided = over + under
    return {
        "games": n, "over": over, "under": under, "push": push,
        "over_pct": over / decided if decided else None,
        "avg_total": sum(t for _, t, _ in items) / n if n else None,
        "avg_line": sum(line for _, _, line in items) / n if n else None,
    }


def _last_game(g, total: int, line: float | None, start, team_names: dict[int, str], team_id: int | None = None) -> dict:
    """Ein Spiel der Folge „letzte Spiele“: Tore, Linie, Datum, Paarung (bei Teams: Gegner und Heim/Auswärts)."""
    home, away = team_names.get(g.home_team_id, "?"), team_names.get(g.away_team_id, "?")
    d = {"goals": total, "line": line, "date": start.isoformat(), "score": f"{g.home_score}:{g.away_score}", "match": f"{home} – {away}"}
    if team_id is not None:
        d["opponent"] = away if team_id == g.home_team_id else home
        d["home"] = team_id == g.home_team_id
    return d


def _numbered_rounds(games) -> dict[int, int]:
    """Spielnummern, die schon Runden sind (Deutschland, Kroatien, Rumänien, EHF: viele Spiele je Nummer).

    In Russland ist die Nummer dagegen je Spiel eindeutig – dort ist sie keine Runde."""
    by_comp: dict[int, list] = defaultdict(list)
    for g in games:
        by_comp[g.competition_id].append(g)
    out = {}
    for comp_games in by_comp.values():
        nums = [getattr(g, "game_number", None) for g in comp_games]
        if len(comp_games) < 4 or not all(n and str(n).strip().isdigit() for n in nums):
            continue
        if len(set(nums)) <= 0.6 * len(nums):
            out.update({g.id: int(g.game_number) for g in comp_games})
    return out


def game_rounds(rows: list[dict]) -> dict[int, int]:
    """Runde (Spieltag) je beendetem Spiel.

    Vorrang hat die echte Runde der Quelle (``round_no`` aus koreahandball.com bzw. HandballAPI, sonst
    eine Spielnummer, die eine Runde ist). Fehlt sie, wird sie abgeleitet: je Wettbewerb zählt jedes Team
    seine Spiele in zeitlicher Folge; Runde = die höhere der beiden Spielnummern."""
    count: dict[tuple, int] = defaultdict(int)
    out = {}
    finished = sorted((r["game"] for r in rows if r["game"].finished), key=lambda g: (g.start_moscow, g.id))
    numbered = _numbered_rounds(finished)
    for g in finished:
        h, a = (g.competition_id, g.home_team_id), (g.competition_id, g.away_team_id)
        count[h] += 1
        count[a] += 1
        real = getattr(g, "round_no", None) or numbered.get(g.id)
        out[g.id] = real or max(count[h], count[a])
    return out


def league_history(rows: list[dict], team_names: dict[int, str], league: str, gender: str,
                   season: str | None = None, team_id: int | None = None) -> dict:
    """Alle Spiele einer Liga (optional einer Saison bzw. eines Teams) in zeitlicher Folge:
    Tore, Linie, Tore minus Linie und Over/Under – Grundlage für die Verlaufsgrafik."""
    games, no_line, seasons = [], [], set()
    league_rows = [r for r in rows if r["game"].competition is not None
                   and league_label(r["game"].competition) == league and r["game"].competition.gender == gender]
    rounds = game_rounds(league_rows)
    for r in league_rows:
        g, f = r["game"], r["features"]
        comp = g.competition
        if team_id is not None and team_id not in (g.home_team_id, g.away_team_id):
            continue
        o = outcome(g, f)
        gap = o is None and without_line(g, f)
        if o is None and not gap:
            continue
        if not gap:
            seasons.add(comp.season)
        if season and comp.season != season:
            continue
        total = g.home_score + g.away_score
        if gap:
            d = _last_game(g, total, None, g.start_moscow, team_names, team_id)
            d.update(game_id=g.id, season=comp.season, diff=None, outcome="N", round=rounds.get(g.id))
            no_line.append(d)
            continue
        d = _last_game(g, total, f["over_line"], g.start_moscow, team_names, team_id)
        d.update(game_id=g.id, season=comp.season, diff=total - f["over_line"], outcome=o, round=rounds.get(g.id))
        games.append(d)
    games.sort(key=lambda x: (x["date"], x["game_id"]))
    no_line.sort(key=lambda x: (x["date"], x["game_id"]))
    return {"league": league, "gender": gender, "season": season, "team_id": team_id,
            "team": team_names.get(team_id) if team_id is not None else None,
            "seasons": sorted(seasons, key=_season_key), "games": games,
            "no_line": [d for d in no_line if d["season"] in seasons]}


def league_streaks(rows: list[dict], team_names: dict[int, str], last_n: int = 20) -> dict:
    """Je Liga (mit Geschlecht): Over-Anteil je Saison, Serien über alle Spiele der Liga, und je Team dasselbe."""
    leagues: dict[tuple, list] = defaultdict(list)
    gaps: dict[tuple, list] = defaultdict(list)  # beendete Spiele ohne Over-Linie
    for r in rows:
        g, f = r["game"], r["features"]
        o = outcome(g, f)
        if o is None:
            if g.competition is not None and without_line(g, f):
                gaps[(league_label(g.competition), g.competition.gender)].append(g)
            continue
        comp = g.competition
        leagues[(league_label(comp), comp.gender)].append((g.start_moscow, g.id, comp.season, o,
                                                            g.home_score + g.away_score, f["over_line"], g))
    seasons_all: set[str] = set()
    out = []
    for (name, gender), games in leagues.items():
        games.sort(key=lambda x: (x[0], x[1]))
        by_season: dict[str, list] = defaultdict(list)
        teams: dict[int, list] = defaultdict(list)
        for start, gid, season, o, total, line, g in games:
            by_season[season].append((o, total, line))
            seasons_all.add(season)
            for tid in (g.home_team_id, g.away_team_id):
                teams[tid].append((season, o, total, line, start, g, tid))
        league_gaps = gaps.get((name, gender), [])

        def recent(counted: list[tuple], team_id: int | None = None) -> dict:
            """Kästchen „letzte 10“ samt grauen Spielen ohne Linie; counted: (Beginn, Ausgang, Tore, Linie, Spiel)."""
            done = [(start, g.id, o, _last_game(g, total, line, start, team_names, team_id)) for start, o, total, line, g in counted[-10:]]
            missing = [(g.start_moscow, g.id, "N", _last_game(g, g.home_score + g.away_score, None, g.start_moscow, team_names, team_id))
                       for g in league_gaps if team_id is None or team_id in (g.home_team_id, g.away_team_id)]
            shown, hidden = recent_with_gaps(done, missing)
            return {"recent_hidden": hidden, "recent": "".join(x[2] for x in shown), "recent_games": [x[3] for x in shown], "last_game": shown[-1][0].isoformat()}
        seq = [x[3] for x in games]
        team_rows = []
        for tid, tg in teams.items():
            t_seq = [x[1] for x in tg]
            t_season: dict[str, list] = defaultdict(list)
            for season, o, total, line, *_ in tg:
                t_season[season].append((o, total, line))
            team_rows.append({
                "team_id": tid, "team": team_names.get(tid, f"Team {tid}"),
                **runs(t_seq), "last": "".join(t_seq[-last_n:]),
                **recent([(start, o, total, line, g) for _, o, total, line, start, g, _ in tg], tid),
                "last_games": [_last_game(g, total, line, start, team_names, tid)
                               for _, _, total, line, start, g, tid in tg[-last_n:]],
                "total": _counts([(o, t, ln) for _, o, t, ln, *_ in tg]),
                "seasons": {s: _counts(v) for s, v in t_season.items()},
            })
        team_rows.sort(key=lambda t: (-t["current"]["length"], t["team"]))
        out.append({
            "league": name, "gender": gender, "gender_label": GENDER_LABEL.get(gender, gender or "?"),
            **runs(seq), "last": "".join(seq[-last_n:]),
            **recent([(start, o, total, line, g) for start, _, _, o, total, line, g in games]),
            "last_games": [_last_game(g, total, line, start, team_names) for start, _, _, _, total, line, g in games[-last_n:]],
            "total": _counts([(x[3], x[4], x[5]) for x in games]),
            "seasons": {s: _counts(v) for s, v in by_season.items()},
            "teams": team_rows,
        })
    out.sort(key=lambda x: (x["league"], x["gender"]))
    return {"seasons": sorted(seasons_all, key=_season_key), "leagues": out}
