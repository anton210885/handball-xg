from types import SimpleNamespace as NS

from app.strategies import backtest, goal_stats


def test_goal_stats_over_the_games_of_a_strategy():
    games = [(30, 25), (22, 35), (28, 28), (40, 20)]
    rows = [{"game": NS(id=i, finished=True, home_score=h, away_score=a, competition=NS(season="26/27"), line=None),
             "features": {"over_line": 55.5, "pick": 1 if i < 3 else 0}} for i, (h, a) in enumerate(games)]
    s = NS(market="over", rules=[{"formula": "over_line > 50"}], min_games=0, min_odds=None, max_odds=None, stake=1)
    assert goal_stats([{"row": r} for r in rows[:3]]) == {
        "games": 3, "home": 28, "home_min": 22, "home_max": 30, "away": 28, "away_min": 25, "away_max": 35,
        "total": 56, "total_min": 55, "total_max": 57}
    assert goal_stats([]) is None
    assert backtest(s, [])["goals"] is None
