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


def test_by_league_joins_seasons_and_separates_men_and_women():
    from app.strategies import by_league, league_id
    comp = lambda season, gender="men": NS(season=season, gender=gender, country="Korea", league="H League", name="H League")
    bet = lambda c, result, profit: {"row": {"game": NS(competition=c)}, "result": result, "odds": 1.8, "profit": profit}
    out = by_league([bet(comp("26/27"), "win", 0.8), bet(comp("25/26"), "loss", -1.0), bet(comp("25/26"), "win", 0.8),
                     bet(comp("25/26", "women"), "loss", -1.0)])
    men = out[league_id(comp("26/27"))]
    assert set(out) == {"Korea · H League|men", "Korea · H League|women"}
    assert (men["bets"], men["wins"], men["losses"], men["profit"]) == (3, 2, 1, 0.6)
    assert [(s["season"], s["bets"]) for s in men["seasons"]] == [("25/26", 2), ("26/27", 1)]


def test_strategy_choices_only_sends_leagues_with_games_now(monkeypatch):
    from datetime import datetime, timedelta
    from app import telegram
    comp = lambda league: NS(season="26/27", gender="men", country="Korea", league=league, name=league)
    strategy = NS(id=1, name="over_4", market="over")
    result = {"bets": 3, "seasons": []}

    class Ctx:
        mode, selected = "lights", set()
        def __init__(self, session): pass
        def light(self, s):
            return {"light": "green", "roi": 0.1, "bets": 3, "leagues": {"Korea · A|men": result, "Korea · B|men": result}}
        def upcoming(self):
            now = datetime.utcnow()
            return [NS(competition=comp("A"), start_moscow=now + timedelta(days=1)), NS(competition=comp("B"), start_moscow=now + timedelta(days=60))]
    monkeypatch.setattr(telegram, "Context", Ctx)
    out = telegram.strategy_choices(NS(scalars=lambda q: [strategy]))
    assert out["strategies"][0]["leagues"] == {"Korea · A|men": result}
