"""Over/Under-Serien je Liga und Team: wie oft fällt ein Spiel über bzw. unter die Over-Linie des Buchmachers,
wie viele Spiele in Folge, und wie lautet die aktuelle Serie."""
from __future__ import annotations

from collections import defaultdict

from .goal_correlation import _season_key
from .pregame import league_label

GENDER_LABEL = {"men": "Männer", "women": "Frauen"}


def outcome(game, features: dict) -> str | None:
    """'O' (mehr Tore als die Linie), 'U' (weniger), 'P' (genau die Linie) oder None (kein Ergebnis / keine Linie)."""
    line = features.get("over_line")
    if not game.finished or game.home_score is None or game.away_score is None or line is None:
        return None
    total = game.home_score + game.away_score
    return "O" if total > line else ("U" if total < line else "P")


def runs(seq: list[str]) -> dict:
    """Längste Over- und Under-Serie sowie die aktuelle Serie (vom letzten Spiel rückwärts).
    Ein Push (Tore = Linie) beendet eine Serie."""
    longest = {"O": 0, "U": 0}
    cur_kind, cur_len = None, 0
    for x in seq:
        if x == cur_kind:
            cur_len += 1
        else:
            cur_kind, cur_len = x, 1
        if x in longest:
            longest[x] = max(longest[x], cur_len)
    return {"longest_over": longest["O"], "longest_under": longest["U"], "current": {"kind": cur_kind, "length": cur_len}}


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


def _last_game(g, total: int, line: float, start, team_names: dict[int, str], team_id: int | None = None) -> dict:
    """Ein Spiel der Folge „letzte Spiele“: Tore, Linie, Datum, Paarung (bei Teams: Gegner und Heim/Auswärts)."""
    home, away = team_names.get(g.home_team_id, "?"), team_names.get(g.away_team_id, "?")
    d = {"goals": total, "line": line, "date": start.isoformat(), "score": f"{g.home_score}:{g.away_score}", "match": f"{home} – {away}"}
    if team_id is not None:
        d["opponent"] = away if team_id == g.home_team_id else home
        d["home"] = team_id == g.home_team_id
    return d


def league_streaks(rows: list[dict], team_names: dict[int, str], last_n: int = 20) -> dict:
    """Je Liga (mit Geschlecht): Over-Anteil je Saison, Serien über alle Spiele der Liga, und je Team dasselbe."""
    leagues: dict[tuple, list] = defaultdict(list)
    for r in rows:
        g, f = r["game"], r["features"]
        o = outcome(g, f)
        if o is None:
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
        seq = [x[3] for x in games]
        team_rows = []
        for tid, tg in teams.items():
            t_seq = [x[1] for x in tg]
            t_season: dict[str, list] = defaultdict(list)
            for season, o, total, line, *_ in tg:
                t_season[season].append((o, total, line))
            team_rows.append({
                "team_id": tid, "team": team_names.get(tid, f"Team {tid}"),
                **runs(t_seq), "last": "".join(t_seq[-last_n:]), "last_game": tg[-1][4].isoformat(),
                "last_games": [_last_game(g, total, line, start, team_names, tid)
                               for _, _, total, line, start, g, tid in tg[-last_n:]],
                "total": _counts([(o, t, ln) for _, o, t, ln, *_ in tg]),
                "seasons": {s: _counts(v) for s, v in t_season.items()},
            })
        team_rows.sort(key=lambda t: (-t["current"]["length"], t["team"]))
        out.append({
            "league": name, "gender": gender, "gender_label": GENDER_LABEL.get(gender, gender or "?"),
            **runs(seq), "last": "".join(seq[-last_n:]), "last_game": games[-1][0].isoformat(),
            "last_games": [_last_game(g, total, line, start, team_names) for start, _, _, _, total, line, g in games[-last_n:]],
            "total": _counts([(x[3], x[4], x[5]) for x in games]),
            "seasons": {s: _counts(v) for s, v in by_season.items()},
            "teams": team_rows,
        })
    out.sort(key=lambda x: (x["league"], x["gender"]))
    return {"seasons": sorted(seasons_all, key=_season_key), "leagues": out}
