from datetime import datetime, timezone
from types import SimpleNamespace as NS

from app.rounds import match_rounds


def _team(name):
    return NS(handballapi_name=None, name_en=name, name=name)


def _game(gid, start, home, away, hs, as_):
    return NS(id=gid, finished=True, start_moscow=start, home_team=_team(home), away_team=_team(away),
              home_score=hs, away_score=as_)


def _event(eid, start_moscow, home, away, hs, as_, round_info):
    ts = (start_moscow.replace(tzinfo=timezone.utc).timestamp()) - 3 * 3600  # Moskau = UTC+3
    return {"id": eid, "startTimestamp": ts, "homeTeam": {"name": home}, "awayTeam": {"name": away},
            "homeScore": {"current": hs}, "awayScore": {"current": as_}, "roundInfo": round_info}


def test_match_rounds_by_time_score_and_names():
    t = datetime(2026, 12, 12, 8, 0)
    games = [_game(1, t, "Incheon City", "Chungnam", 31, 19),
             _game(2, t, "SK Hawks", "Hanam City", 25, 25),
             _game(3, datetime(2026, 12, 20, 8), "Doosan", "SK Hawks", 28, 27)]  # Playoff – keine Runde
    events = [
        _event(10, t, "Incheon City Corporation", "Chungnam Provincial Office", 31, 19, {"round": 3}),
        # Heim/Gast bei der API vertauscht, Ergebnis passt trotzdem
        _event(11, t, "Hanam City Hall", "SK Hawks", 25, 25, {"round": 3}),
        _event(12, datetime(2026, 12, 20, 8), "Doosan", "SK Hawks", 28, 27, {"round": 1, "name": "Final"}),
        _event(13, datetime(2026, 12, 13, 8), "Incheon City Corporation", "Chungnam", 31, 19, {"round": 4}),  # anderer Tag
    ]
    assert match_rounds(games, events) == {1: 3, 2: 3}


def test_match_rounds_needs_same_score():
    t = datetime(2026, 12, 12, 8, 0)
    games = [_game(1, t, "Incheon City", "Chungnam", 31, 19)]
    assert match_rounds(games, [_event(10, t, "Incheon City", "Chungnam", 30, 19, {"round": 3})]) == {}


def _db_with_games(n):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from app.db import Base
    from app.models import Competition, Game, Team
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    s = Session(engine)
    s.add(Competition(id=1, name="Superliga", country="Russia", league="Superliga", gender="men", season="26/27",
                      handballapi_tournament_id=1143, handballapi_season_id=5))
    s.add_all([Team(id=1, name="Home"), Team(id=2, name="Away")])
    for i in range(n):
        s.add(Game(id=i + 1, competition_id=1, home_team_id=1, away_team_id=2, start_moscow=datetime(2026, 9, 1 + i, 18),
                   home_score=30 + i, away_score=20, finished=True))
    s.commit()
    return s


class _Client:
    def __init__(self, rounds):
        self.rounds, self.calls, self.remaining = rounds, 0, 30

    def _get(self, path):
        self.calls += 1
        self.remaining -= 1
        return {"hasNextPage": False, "events": [
            _event(100 + i, datetime(2026, 9, 1 + i, 18), "Home", "Away", 30 + i, 20, {"round": r})
            for i, r in enumerate(self.rounds)]}


def test_fetch_rounds_stores_and_caches(tmp_path):
    from app.models import Game
    from app.rounds import fetch_rounds
    s = _db_with_games(12)
    client = _Client(list(range(1, 13)))
    r = fetch_rounds(s, s.get(Game, 1).competition, client, tmp_path)
    assert r["set"] == 12 and client.calls == 1
    assert [s.get(Game, i).round_no for i in (1, 12)] == [1, 12]
    # Gespeicherte Seite: kein zweiter Aufruf, auch wenn Runden fehlen
    s.get(Game, 1).round_no = None
    s.commit()
    fetch_rounds(s, s.get(Game, 1).competition, client, tmp_path)
    assert client.calls == 1 and s.get(Game, 1).round_no == 1


def test_fetch_rounds_ignores_all_round_one(tmp_path):
    from app.models import Game
    from app.rounds import fetch_rounds
    s = _db_with_games(12)
    r = fetch_rounds(s, s.get(Game, 1).competition, _Client([1] * 12), tmp_path)
    assert r["set"] == 0 and "keine Spieltage" in r["error"] and s.get(Game, 5).round_no is None


def test_fetch_rounds_respects_reserve(tmp_path):
    from app.models import Game
    from app.rounds import fetch_rounds
    s = _db_with_games(3)
    client = _Client([1, 2, 3])
    client.remaining = 10
    r = fetch_rounds(s, s.get(Game, 1).competition, client, tmp_path, reserve=10)
    assert client.calls == 0 and "Kontingent" in r["stopped"]
