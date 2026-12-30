from datetime import datetime, timedelta
from types import SimpleNamespace as NS

from app.strategies import after_streaks, current_status


def bets(results, hours=24):
    t = datetime(2026, 1, 1, 18)
    return [{"row": {"game": NS(id=i, start_moscow=t + timedelta(hours=hours * i))}, "result": {"W": "win", "L": "loss", "P": "push"}[r],
             "odds": 2.0, "profit": {"W": 1.0, "L": -1.0, "P": 0.0}[r]} for i, r in enumerate(results)]


def rows(res):
    return {(r["kind"], r["length"]): (r["bets"], r["profit"]) for r in res["rows"]}


def test_next_bet_after_streaks():
    res = after_streaks(bets("LLWWL"))
    assert rows(res) == {("loss", 1): (1, -1.0), ("loss", 2): (1, 1.0), ("win", 1): (1, 1.0), ("win", 2): (1, -1.0)}
    assert res["current"] == {"kind": "loss", "length": 1} and res["longest"] == {"win": 2, "loss": 2}
    assert res["any"]["loss"]["bets"] == 2 and res["total"]["bets"] == 5  # die erste Wette hat noch keinen Status


def test_push_keeps_streak_and_long_streaks_are_joined():
    res = after_streaks(bets("LPL" + "L" * 10))
    assert rows(res)[("loss", 1)] == (2, -1.0)  # das Zurück selbst und die Wette danach
    assert rows(res)[("loss", 9)] == (1, -1.0)
    assert rows(res)[("loss", 10)] == (2, -2.0) and res["current"]["length"] == 12 and res["max"] == 10


def test_parallel_games_do_not_know_each_other():
    same = bets("LLL", hours=1)  # 18, 19 und 20 Uhr: um 20 Uhr steht nur das erste fest
    assert rows(after_streaks(same)) == {("loss", 1): (1, -1.0)}


def test_current_status():
    assert current_status([]) is None
    st = current_status(bets("LLWLL"))
    assert (st["kind"], st["length"], st["after"]["bets"], st["after"]["profit"]) == ("loss", 2, 1, 1.0)
    assert current_status(bets("WLL"))["after"] is None


def test_current_status_lists_next_bet_after_each_losing_streak():
    st = current_status(bets("LLWLW"))  # gerade gewonnen, die Stufen nach Verlusten stehen trotzdem da
    assert st["kind"] == "win"
    assert (st["after_win"]["bets"], st["after_win"]["profit"]) == (1, -1.0)  # Status 0: Wette davor gewonnen
    assert [(r["length"], r["bets"], r["profit"]) for r in st["after_losses"]] == [(1, 2, 0.0), (2, 1, 1.0)]


def test_compact_status_keeps_sums_for_filtering():
    from app.strategies import compact_status
    c = compact_status(after_streaks(bets("LLWWL")))
    assert c["current"] == {"kind": "loss", "length": 1} and c["total"]["bets"] == 5
    assert sum(r["bets"] for r in c["rows"] if r["kind"] == "loss") == 2 and "roi" not in c["rows"][0]
    assert compact_status(after_streaks([])) is None
