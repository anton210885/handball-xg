from types import SimpleNamespace as NS

from app.strategies import grid


def _row(gid, hs, as_, home, away, line, season="25/26"):
    game = NS(id=gid, finished=True, home_score=hs, away_score=as_, competition=NS(season=season))
    return {"game": game, "features": {"home_games": 5, "away_games": 5, "odds_home": home, "odds_away": away,
                                       "over_line": line}}


def test_grid_combinations_and_results():
    rows = [
        _row(1, 30, 25, 1.25, 4.0, 52.5),   # Heim gewinnt, Quote 1,25, Linie 52,5
        _row(2, 24, 28, 1.20, 4.5, 53.5),   # Heim verliert
        _row(3, 31, 20, 1.40, 3.0, 48.5),   # Heim gewinnt, anderer Bereich
    ]
    res = grid(rows, "home", ["home", "away"], [(1.1, 1.3), (1.31, 1.5)], [(45.5, 50), (50.5, 54.5)])
    assert len(res) == 2 * 2 * 3  # Seiten × Quotenbereiche × (2 Linien + ohne Linie)
    cell = next(r for r in res if r["side"] == "home" and r["odds_low"] == 1.1 and r["line_low"] == 50.5)
    assert cell["bets"] == 2 and cell["wins"] == 1
    assert abs(cell["profit"] - (0.25 - 1)) < 1e-9
    assert cell["rules"] == [{"formula": "home >= 1.1"}, {"formula": "home <= 1.3"},
                             {"formula": "over >= 50.5"}, {"formula": "over <= 54.5"}]
    no_line = next(r for r in res if r["side"] == "home" and r["odds_low"] == 1.31 and r["line_low"] is None)
    assert no_line["bets"] == 1 and no_line["hit_rate"] == 1
    # Gastquote 3,0 liegt in keinem Bereich – gesetzt wird trotzdem auf Heimsieg
    assert sum(r["bets"] for r in res if r["side"] == "away") == 0


def test_grid_min_games_and_group_total():
    rows = [_row(1, 30, 25, 1.25, 4.0, 52.5), _row(2, 24, 28, 1.20, 4.5, 40.5)]
    rows[1]["features"]["home_games"] = 2  # Heimteam erst 2 Spiele
    res = grid(rows, "home", ["home"], [(1.1, 1.3)], [(50.5, 54.5)], True, [0, 5])
    by = {(r["min_games"], r["line_low"]): r for r in res}
    assert by[(0, 50.5)]["group_bets"] == 2 and by[(0, 50.5)]["bets"] == 1  # Gruppe zählt jede Linie
    assert by[(5, None)]["bets"] == 1 and by[(5, None)]["group_bets"] == 1


def test_grid_detail_splits_by_competition_and_season():
    from app.strategies import grid_detail
    rows = [_row(1, 30, 25, 1.25, 4.0, 52.5), _row(2, 24, 28, 1.20, 4.5, 53.5, season="26/27")]
    rows[0]["game"].competition_id, rows[1]["game"].competition_id = 7, 8
    d = grid_detail(rows, "home", "home", (1.1, 1.3), (50.5, 54.5))
    assert d["total"]["bets"] == 2 and d["total"]["wins"] == 1
    assert {c["competition_id"]: c["bets"] for c in d["competitions"]} == {7: 1, 8: 1}
    assert [s["season"] for s in d["seasons"]] == ["25/26", "26/27"]


def test_grid_stage_filter_and_rule():
    rows = [_row(1, 30, 25, 1.25, 4.0, 52.5), _row(2, 24, 28, 1.20, 4.5, 53.5)]
    rows[0]["features"]["tour"], rows[1]["features"]["tour"] = 40, 12  # Spiel 1 KO, Spiel 2 Hauptrunde
    ko = grid(rows, "home", ["home"], [(1.1, 1.3)], [], True, 0, stage="knockout")[0]
    assert ko["bets"] == 1 and ko["wins"] == 1 and ko["rules"][0] == {"formula": "tour == 40"}
    lg = grid(rows, "home", ["home"], [(1.1, 1.3)], [], True, 0, stage="league")[0]
    assert lg["bets"] == 1 and lg["wins"] == 0 and lg["rules"][0] == {"formula": "tour < 40"}


def test_grid_detail_funnel():
    from app.strategies import grid_detail
    rows = [_row(1, 30, 25, 1.25, 4.0, 52.5), _row(2, 24, 28, 1.20, 4.5, 40.5), _row(3, 31, 20, 2.10, 1.8, 52.5)]
    rows[2]["features"]["home_games"] = 1
    for i, r in enumerate(rows):
        r["game"].competition_id = 1
    d = grid_detail(rows, "home", "home", (1.1, 1.3), (50.5, 54.5), min_games=3)
    f = {s["key"]: s["games"] for s in d["funnel"]}
    assert f == {"finished": 3, "market": 3, "min_games": 2, "odds": 2, "line": 1}
    assert d["funnel"][1]["wins"] == 2 and d["funnel"][-1]["games"] == d["total"]["bets"]
