from datetime import datetime, timedelta
from types import SimpleNamespace

from app import metric_compare as mc


def _rows(n=90):
    comp = SimpleNamespace(name="Superliga", country="Russia", gender="men", season="25/26")
    rows = []
    for i in range(n):
        x = i % 3  # 0 = niedrig, 2 = hoch
        total = 50 + (6 if x == 2 else -6 if x == 0 else 0) + (1 if i % 2 else -1)
        g = SimpleNamespace(id=i, start_moscow=datetime(2026, 1, 1) + timedelta(days=i), finished=True,
                            home_score=total // 2, away_score=total - total // 2, competition=comp)
        f = {"home_games": 9, "away_games": 9, "over_line": 50.5, "odds_over": 1.9, "odds_under": 1.9, "m": float(x),
             "noise": float((i * 7) % 5)}
        rows.append({"game": g, "features": f})
    return rows


def test_over_top_third_wins(monkeypatch):
    monkeypatch.setattr(mc, "league_label", lambda c: "Russia · Superliga")
    res = mc.compare(_rows(), "over", ["m", "noise", "missing"], min_games=5)
    lg = res["leagues"][0]
    assert (lg["league"], lg["gender"], lg["games"]) == ("Russia · Superliga", "men", 90)
    cell = lg["cells"]["m"]
    assert cell["threshold"] == 2 and cell["bets"] == 30 and cell["hit_rate"] == 1
    assert abs(cell["roi"] - 0.9) < 1e-9 and cell["stable"] and cell["rho"] > 0.8
    assert "missing" not in lg["cells"]


def test_under_bottom_third(monkeypatch):
    monkeypatch.setattr(mc, "league_label", lambda c: "X")
    cell = mc.compare(_rows(), "under", ["m"])["leagues"][0]["cells"]["m"]
    assert cell["threshold"] == 0 and cell["bets"] == 30 and cell["hit_rate"] == 1


def test_small_league_skipped(monkeypatch):
    monkeypatch.setattr(mc, "league_label", lambda c: "X")
    assert mc.compare(_rows(30), "over", ["m"])["leagues"] == []
