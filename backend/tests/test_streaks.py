from datetime import datetime, timedelta
from types import SimpleNamespace as NS

from app.streaks import league_streaks, outcome, runs


def test_runs_longest_and_current():
    r = runs(list("OOOUUOPOO"))
    assert r["longest_over"] == 3 and r["longest_under"] == 2
    assert r["current"] == {"kind": "O", "length": 2}  # Push beendet die Serie davor
    assert runs([])["current"] == {"kind": None, "length": 0}


def test_outcome_against_line():
    g = NS(finished=True, home_score=30, away_score=25)
    assert outcome(g, {"over_line": 54.5}) == "O"
    assert outcome(g, {"over_line": 55.5}) == "U"
    assert outcome(g, {"over_line": 55}) == "P"
    assert outcome(g, {"over_line": None}) is None


def test_league_streaks_by_season_and_team():
    comp_a = NS(league="Liga", country="X", gender="men", season="24/25", name="X")
    comp_b = NS(league="Liga", country="X", gender="men", season="25/26", name="X")
    t0 = datetime(2025, 1, 1)
    games = [  # Team 1 spielt immer, Team 2 / 3 abwechselnd
        (comp_a, 30, 30, 55.5, 1, 2), (comp_a, 20, 20, 55.5, 1, 3),
        (comp_b, 33, 30, 55.5, 2, 1), (comp_b, 31, 30, 55.5, 1, 3),
    ]
    rows = [{"game": NS(id=i, finished=True, home_score=h, away_score=a, competition=c, start_moscow=t0 + timedelta(days=i),
                        home_team_id=ht, away_team_id=at), "features": {"over_line": line}}
            for i, (c, h, a, line, ht, at) in enumerate(games)]
    res = league_streaks(rows, {1: "Eins", 2: "Zwei", 3: "Drei"})
    assert res["seasons"] == ["24/25", "25/26"]
    lg = res["leagues"][0]
    assert lg["league"] == "X · Liga" and lg["last"] == "OUOO"
    assert lg["current"] == {"kind": "O", "length": 2} and lg["longest_over"] == 2
    assert lg["seasons"]["24/25"]["over_pct"] == 0.5 and lg["seasons"]["25/26"]["over"] == 2
    one = next(t for t in lg["teams"] if t["team"] == "Eins")
    assert one["total"]["games"] == 4 and one["current"]["length"] == 2
    assert [x["goals"] for x in lg["last_games"]] == [60, 40, 63, 61] and lg["last_games"][0]["line"] == 55.5
    assert one["last_games"][2] == {**one["last_games"][2], "opponent": "Zwei", "home": False, "score": "33:30", "match": "Zwei – Eins"}
    many = [dict(r, game=NS(**{**vars(r["game"]), "id": 100 + i, "start_moscow": t0 + timedelta(days=100 + i)})) for i, r in enumerate(rows * 7)]
    assert len(league_streaks(rows + many, {})["leagues"][0]["last"]) == 20  # letzte 20 Spiele für „Over letzte 10 / 20“


def test_runs_average_and_median_from_two():
    # Over-Blöcke: 3, 1 (zählt nicht), 2 · Under-Blöcke: 1 (zählt nicht), 4 · Push trennt
    r = runs(list("OOOUOPOOUUUU"))
    assert (r["runs_over"], r["avg_over"], r["median_over"]) == (2, 2.5, 2.5)
    assert (r["runs_under"], r["avg_under"], r["median_under"]) == (1, 4, 4)
    assert r["current"] == {"kind": "U", "length": 4}
    single = runs(list("OUOU"))
    assert single["runs_over"] == 0 and single["avg_over"] is None and single["median_under"] is None


def test_alarm_over_median_and_record():
    # abgeschlossene Over-Serien 2, 4, 3 → Median 3, Rekord 4
    base = list("OOUOOOOUOOOU")
    assert runs(base + list("OOO"))["alarm"] is None                       # 3 = Median → kein Alarm
    a = runs(base + list("OOOO"))["alarm"]
    assert a["level"] == "median" and a["kind"] == "O" and a["ref"] == 3   # 4 > Median 3, = Rekord
    r = runs(base + list("OOOOO"))["alarm"]
    assert r["level"] == "record" and r["ref"] == 4                        # 5 > Rekord 4
    assert runs(base + list("O"))["alarm"] is None                         # einzelnes Over ist keine Serie
    assert runs(list("OOOO"))["alarm"] is None                             # ohne frühere Serien kein Maßstab


def test_league_history_by_season_and_team():
    from app.streaks import league_history
    from app.pregame import league_label
    comp_a = NS(season="25/26", gender="men", country="Romania", league="Liga nationala", name="X")
    comp_b = NS(season="26/27", gender="men", country="Romania", league="Liga nationala", name="X")
    def game(gid, comp, day, h, a, hs, as_, line):
        g = NS(id=gid, competition=comp, competition_id=comp.season, finished=True, home_score=hs, away_score=as_, home_team_id=h, away_team_id=a,
               start_moscow=datetime(2026, 1, 1) + timedelta(days=day))
        return {"game": g, "features": {"over_line": line}}
    rows = [game(1, comp_a, 0, 1, 2, 30, 30, 55.5), game(2, comp_b, 300, 1, 3, 25, 25, 52.5), game(3, comp_b, 301, 2, 3, 28, 27, 55.0)]
    name = league_label(comp_a)
    all_ = league_history(rows, {1: "A", 2: "B", 3: "C"}, name, "men")
    assert all_["seasons"] == ["25/26", "26/27"] and [g["outcome"] for g in all_["games"]] == ["O", "U", "P"]
    assert all_["games"][0]["diff"] == 4.5
    one = league_history(rows, {1: "A", 2: "B", 3: "C"}, name, "men", season="26/27", team_id=3)
    assert [g["game_id"] for g in one["games"]] == [2, 3] and one["team"] == "C" and one["games"][0]["opponent"] == "A"
    # Runde: je Saison neu gezählt; Team 3 spielt sein zweites Spiel → Runde 2
    assert [(g["game_id"], g["round"]) for g in all_["games"]] == [(1, 1), (2, 1), (3, 2)]


def test_game_rounds_with_postponed_game():
    from app.streaks import game_rounds
    def g(gid, day, h, a):
        return {"game": NS(id=gid, competition_id=1, home_team_id=h, away_team_id=a, finished=True,
                           start_moscow=datetime(2026, 1, 1) + timedelta(days=day))}
    # Runde 1: 1–2, 3–4; Runde 2: 1–3 (2–4 verschoben); Runde 3: 1–4, 2–3; Nachholspiel 2–4
    rows = [g(1, 0, 1, 2), g(2, 0, 3, 4), g(3, 7, 1, 3), g(4, 14, 1, 4), g(5, 14, 2, 3), g(6, 16, 2, 4)]
    assert game_rounds(rows) == {1: 1, 2: 1, 3: 2, 4: 3, 5: 3, 6: 3}


def test_game_rounds_prefer_real_rounds():
    """Echte Runde (round_no) vor Spielnummer-Runde vor abgeleiteter Runde; eindeutige Spielnummern sind keine Runden."""
    from app.streaks import game_rounds
    def g(gid, comp, day, h, a, num=None, rnd=None):
        return {"game": NS(id=gid, competition_id=comp, home_team_id=h, away_team_id=a, finished=True, game_number=num,
                           round_no=rnd, start_moscow=datetime(2026, 1, 1) + timedelta(days=day))}
    rows = [
        # Wettbewerb 1: Spielnummer = Runde (je zwei Spiele pro Nummer)
        g(1, 1, 0, 1, 2, "1"), g(2, 1, 0, 3, 4, "1"), g(3, 1, 7, 1, 3, "2"), g(4, 1, 7, 2, 4, "2"),
        # Wettbewerb 2: Spielnummer je Spiel eindeutig (Russland) – abgeleitet, außer die echte Runde ist da
        g(5, 2, 0, 5, 6, "001"), g(6, 2, 0, 7, 8, "002"), g(7, 2, 7, 5, 7, "003", rnd=4), g(8, 2, 7, 6, 8, "004"),
    ]
    assert game_rounds(rows) == {1: 1, 2: 1, 3: 2, 4: 2, 5: 1, 6: 1, 7: 4, 8: 2}


def test_goal_medians_for_prediction():
    from app.main import goal_medians, medians_for
    def g(gid, h, a, hs, as_, comp=1, finished=True):
        return {"game": NS(id=gid, competition_id=comp, home_team_id=h, away_team_id=a, home_score=hs, away_score=as_, finished=finished)}
    rows = [g(1, 1, 2, 30, 28), g(2, 1, 3, 26, 24), g(3, 2, 3, 33, 31), g(4, 1, 2, 40, 40, comp=2)]
    m = goal_medians(rows, {1})
    upcoming = NS(competition_id=1, home_team_id=1, away_team_id=2)
    # Team 1: 30, 26 → 28; Team 2: 28, 33 → 30,5; Gesamt: Spiele von 1 (58, 50) und 2 (58, 64) → 58
    assert medians_for(m, upcoming) == {"home": 28, "home_min": 26, "home_max": 30, "away": 30.5, "away_min": 28, "away_max": 33,
                                        "total": 58, "total_min": 50, "total_max": 64,
                                        "home_total": 54, "away_total": 61, "home_games": 2, "away_games": 2}
    assert medians_for(m, NS(competition_id=2, home_team_id=1, away_team_id=2)) is None


def test_games_without_line_are_shown_but_not_counted():
    """Incheon 26/27: Ergebnis da, aber kein Buchmacher mit Over-Linie."""
    from app.streaks import league_history
    comp = NS(league="Liga", country="X", gender="men", season="26/27", name="X")
    t0 = datetime(2026, 12, 1)
    games = [(30, 30, 55.5, 1, 2), (23, 31, None, 3, 1), (33, 30, 55.5, 2, 1), (27, 27, None, 3, 2), (None, None, None, 1, 3)]
    rows = [{"game": NS(id=i, finished=h is not None, home_score=h, away_score=a, competition=comp, competition_id=1,
                        start_moscow=t0 + timedelta(days=i), home_team_id=ht, away_team_id=at), "features": {"over_line": line}}
            for i, (h, a, line, ht, at) in enumerate(games)]
    names = {1: "Eins", 2: "Zwei", 3: "Drei"}
    lg = league_streaks(rows, names)["leagues"][0]
    assert lg["last"] == "OO" and lg["current"] == {"kind": "O", "length": 2} and lg["total"]["games"] == 2
    assert lg["recent"] == "ONON" and lg["recent_games"][1]["score"] == "23:31" and lg["recent_games"][1]["line"] is None
    assert lg["last_game"] == games_date(t0, 3)
    one = next(t for t in lg["teams"] if t["team"] == "Eins")
    assert one["recent"] == "ONO" and one["recent_games"][1]["opponent"] == "Drei" and one["recent_games"][1]["home"] is False
    h = league_history(rows, names, "X · Liga", "men")
    assert [g["game_id"] for g in h["games"]] == [0, 2] and [g["game_id"] for g in h["no_line"]] == [1, 3]
    assert h["no_line"][0]["outcome"] == "N" and h["no_line"][0]["diff"] is None
    from app.streaks import recent_with_gaps
    shown, hidden = recent_with_gaps([(i, i, "O", {}) for i in range(10)], [(20 + i, i, "N", {}) for i in range(8)])
    assert "".join(x[2] for x in shown) == "O" * 10 + "N" * 5 and hidden == 3  # gewertete Spiele bleiben immer sichtbar


def games_date(t0, days):
    return (t0 + timedelta(days=days)).isoformat()
