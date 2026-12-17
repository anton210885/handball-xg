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
