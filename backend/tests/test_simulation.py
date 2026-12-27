from datetime import datetime, timedelta

import pytest

from app.simulation import next_after, plan, real_odds, replay


def games(seq, hours=24, odds=2.0):
    t = datetime(2026, 1, 1, 18)
    return [{"start": t + timedelta(hours=hours * i), "id": i, "o": o, "O": odds, "U": odds} for i, o in enumerate(seq)]


def counts(res):
    return {(r["kind"], r["length"]): (r["over"], r["under"]) for r in res["rows"]}


def test_next_after_streaks():
    res = next_after([games("OOUUO")])
    assert counts(res) == {("O", 1): (1, 0), ("O", 2): (0, 1), ("U", 1): (0, 1), ("U", 2): (1, 0)}
    assert res["current"] == {"kind": "O", "length": 1} and res["total"]["p_over"] == 0.6
    assert next_after([games("OO"), games("UU")])["current"] is None  # mehrere Ligen: keine gemeinsame Serie


def test_push_ends_streak_and_parallel_games_are_unknown():
    assert counts(next_after([games("OPO")])) == {("O", 1): (0, 0)}
    assert counts(next_after([games("OOO", hours=1)])) == {("O", 1): (1, 0)}


def test_placeholder_is_no_real_odds():
    assert real_odds({"odds_over": 1.8, "odds_under": 1.8}) == (None, None)
    assert real_odds({"odds_over": 1.8, "odds_under": 1.95}) == (1.8, 1.95)
    assert real_odds({}) == (None, None)


def test_plan_doubles_at_even_odds():
    p = plan(2.0, 0.5, 4, True)
    assert [r["stake"] for r in p["rows"]] == [1, 2, 4, 8] and p["loss"] == 15
    assert all(r["profit"] == 1 for r in p["rows"])
    assert p["p_bust"] == 0.0625 and p["expected"] == pytest.approx(0)  # faire Quote: im Schnitt genau 0
    assert plan(1.8, 0.5, 4, True)["roi"] == pytest.approx(-0.1)  # Leiter ändert die Rendite je Einsatz nicht
    assert [r["profit"] for r in plan(1.8, 0.5, 3, False)["rows"][1:]] == pytest.approx([0, 0])
    assert plan(1.8, None, 3, True)["p_bust"] is None


def test_replay_ladder_and_flat():
    r = replay([games("UUOUUU")], "O", None, 0, 3, True, 1.8)
    assert (r["bets"], r["won"], r["busts"]) == (6, 1, 1)
    assert r["ladder"]["profit"] == 1 - 7 and r["ladder"]["max_stake"] == 4 and r["flat"]["profit"] == -4
    assert r["ladder"]["max_drop"] == 7


def test_replay_waits_for_streak_and_result():
    r = replay([games("OOUO")], "O", "O", 2, 3, True, 1.8)  # erst nach 2× Over: Spiel 3 verliert, Spiel 4 holt zurück
    assert (r["bets"], r["won"], r["ladder"]["profit"]) == (2, 1, 1)
    par = replay([games("UOO", hours=1)], "O", None, 0, 3, True, 1.8)  # das zweite Spiel beginnt vor dem Ergebnis
    assert par["bets"] == 2 and par["open_loss"] == 0
    assert replay([games("UP")], "O", None, 0, 3, True, 1.8)["open_loss"] == 1  # Push: Einsatz zurück, Stufe bleibt
