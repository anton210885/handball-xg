from datetime import datetime
from types import SimpleNamespace

from app import conflicts
from app.models import Strategy


def _row(gid, day, x, finished=False, score=(None, None)):
    g = SimpleNamespace(id=gid, start_moscow=datetime(2026, 12, day, 18), home_team_id=1, away_team_id=2,
                        competition=None, finished=finished, home_score=score[0], away_score=score[1])
    f = {"home_games": 9, "away_games": 9, "x": x, "odds_home": 2.0, "odds_away": 2.0, "odds_draw": 9.0,
         "over_line": 55.5, "odds_over": 1.9, "odds_under": 1.9}
    return {"game": g, "features": f}


def _strategy(sid, market, op, value):
    return Strategy(id=sid, name=f"S{sid}", market=market, min_games=0, stake=1.0,
                    rules=[{"formula": f"x {op} {value}"}])


def test_opposite_markets():
    assert conflicts.opposite("home", "away") and conflicts.opposite("under", "over")
    assert not conflicts.opposite("home", "over") and not conflicts.opposite("home", "home")


def test_find_conflicting_games():
    rows = [_row(1, 1, 5, True, (30, 25)), _row(2, 2, 5, True, (24, 27)), _row(3, 3, 1, True, (30, 20)),
            _row(4, 20, 5), _row(5, 21, 0)]
    home = _strategy(1, "home", ">=", 3)      # Spiele 1, 2, 4
    away = _strategy(2, "away", ">=", 4)      # Spiele 1, 2, 4 → Widerspruch
    over = _strategy(3, "over", ">=", 0)      # alle – Over gegen Heim ist kein Widerspruch
    out = conflicts.find([home, away, over], rows, lambda s: {"light": "green"}, {1: "A", 2: "B"})
    assert len(out["pairs"]) == 1
    p = out["pairs"][0]
    assert (p["a"]["name"], p["b"]["name"]) == ("S1", "S2")
    assert (p["games"], p["finished"], p["open"], p["a_wins"], p["b_wins"], p["neither"]) == (3, 2, 1, 1, 1, 0)
    assert p["profit"] == 0  # je ein Sieg (+1) und eine Niederlage (−1) pro Spiel
    assert [g["game_id"] for g in out["upcoming"]] == [4]
    assert out["upcoming"][0]["home"] == "A" and out["upcoming"][0]["pairs"][0]["b"]["market"] == "away"
