from types import SimpleNamespace as NS

from app.strategies import best_thresholds


def _row(gid, win, x, season):
    game = NS(id=gid, finished=True, home_score=30 if win else 20, away_score=25, competition=NS(season=season))
    return {"game": game, "features": {"home_games": 5, "away_games": 5, "odds_home": 2.0, "x": x, "noise": gid % 7}}


def test_finds_threshold_on_learn_and_checks_test():
    # Heimsieg genau dann, wenn x >= 5 – in Lern- und Prüf-Saison
    rows = [_row(i, (i % 10) >= 5, i % 10, "24/25") for i in range(200)]
    rows += [_row(1000 + i, (i % 10) >= 5, i % 10, "25/26") for i in range(60)]
    strat = NS(market="home", rules=[], min_games=0, min_odds=None, max_odds=None)
    res = best_thresholds(strat, rows, ["x", "noise"], "25/26", min_bets=30)
    best = res["metrics"][0]
    assert best["name"] == "x" and best["op"] == ">=" and best["value"] == 5
    assert best["learn"]["bets"] == 100 and best["learn"]["hit_rate"] == 1
    assert best["test"]["bets"] == 30 and best["test"]["roi"] == 1.0
    assert best["formula"] == "x >= 5" and best["light"] == "green"
    assert res["base"]["learn"]["bets"] == 200 and res["base"]["test"]["bets"] == 60


def test_focus_metrics_always_returned_with_rank():
    rows = [_row(i, (i % 10) >= 5, i % 10, "24/25") for i in range(200)]
    strat = NS(market="home", rules=[], min_games=0, min_odds=None, max_odds=None)
    res = best_thresholds(strat, rows, ["x", "noise"], None, min_bets=30, limit=1, focus=["noise", "fehlt"])
    assert [m["name"] for m in res["metrics"]] == ["x"]
    assert res["focus"][0]["name"] == "noise" and res["focus"][0]["rank"] == 2 and res["focus"][0]["metric"]
    assert res["focus"][1] == {"name": "fehlt", "rank": None, "metric": None}
