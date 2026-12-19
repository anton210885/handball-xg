from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app import hapi_queue
from app.db import Base
from app.models import AggregateStat, Competition, Game, HandballApiCall
from app.sources.handballapi import QuotaError, known_remaining
from app.unified_import import competition

NOW = datetime(2026, 12, 19, 10)


def _event(eid, day, finished=True):
    ts = datetime(2026, 11, day, 17, tzinfo=timezone.utc).timestamp()
    score = {"current": 30, "normaltime": 30} if finished else {}
    return {"id": eid, "startTimestamp": ts, "status": {"type": "finished" if finished else "notstarted"},
            "homeTeam": {"id": 1, "name": "Home"}, "awayTeam": {"id": 2, "name": "Away"},
            "homeScore": score, "awayScore": {"current": 28, "normaltime": 28} if finished else {},
            "roundInfo": {"round": day}, "tournament": {"uniqueTournament": {"id": 15265}}}


def _lineups(home_shots, away_shots):
    def side(shots, goals):
        return {"players": [{"player": {"name": "X"}, "position": "LB", "statistics": {"shotsTaken": shots, "goals": goals}}]}
    return {"home": side(home_shots, 30), "away": side(away_shots, 28)}


class Client:
    """Seite 0 hat zwei Spiele und eine Folgeseite, Seite 1 ein Spiel; Kontingent wie bei RapidAPI im Header."""

    def __init__(self, remaining=50, fail_at=None):
        self.remaining, self.paths, self.fail_at = None, [], fail_at
        self._left = remaining

    def _get(self, path):
        if self.fail_at is not None and len(self.paths) >= self.fail_at:
            raise QuotaError("429")
        self.paths.append(path)
        self._left -= 1
        self.remaining = self._left
        if path.endswith("matches/last/0"):
            return {"events": [_event(101, 10), _event(102, 9)], "hasNextPage": True}
        if path.endswith("matches/last/1"):
            return {"events": [_event(103, 2)], "hasNextPage": False}
        if path.endswith("matches/next/0"):
            return {"events": [_event(104, 28, finished=False)], "hasNextPage": False}
        if "/lineups" in path:
            return _lineups(40, 35)
        raise AssertionError(path)


@pytest.fixture
def session():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        comp = competition(s, "Germany", "2. Bundesliga", "women", "25/26", "handballapi", 15265)
        comp.handballapi_tournament_id, comp.handballapi_season_id, comp.handballapi_auto = 15265, 78519, True
        s.commit()
        yield s


def test_loads_schedule_then_lineups_and_logs(session, tmp_path):
    client = Client()
    r = hapi_queue.run(session, client, reserve=5, cache_dir=tmp_path, now=NOW)
    paths = [p.split("/", 4)[-1] if "season" in p else p for p in client.paths]
    assert client.paths[:2] == ["unique-tournament/15265/season/78519/matches/last/0",
                                "unique-tournament/15265/season/78519/matches/last/1"]
    assert sorted(p for p in client.paths if "lineups" in p) == ["match/101/lineups", "match/102/lineups", "match/103/lineups"]
    assert r["lineups"] == 3 and r["stopped"] is None and len(paths) == 5
    g = session.get(Game, session.scalars(select(Game.id).where(Game.handballapi_event_id == 101)).one())
    assert g.stats_imported and session.get(AggregateStat, (g.id, True)).shots == 40
    log = session.scalars(select(HandballApiCall).where(HandballApiCall.kind == "lineups")).all()
    assert len(log) == 3 and log[0].result == "Würfe 40:35" and log[0].game_id is not None
    assert known_remaining(session, NOW) == 45
    # Zweiter Lauf am selben Tag: Saison ist abgeschlossen (letztes Spiel > 14 Tage her) – keine Abfrage
    again = Client()
    assert hapi_queue.run(session, again, cache_dir=tmp_path, now=NOW)["calls"] == 0 and again.paths == []


def test_stops_at_reserve_and_continues_next_day(session, tmp_path):
    client = Client(remaining=8)  # nach 3 Abfragen sind 5 übrig = Reserve
    r = hapi_queue.run(session, client, reserve=5, cache_dir=tmp_path, now=NOW)
    assert r["calls"] == 3 and "nächsten Tag" in r["stopped"]
    # Gleicher Tag: ohne Abfrage abgebrochen
    same_day = Client()
    assert hapi_queue.run(session, same_day, reserve=5, cache_dir=tmp_path, now=NOW)["calls"] == 0 and same_day.paths == []
    # Nächster Tag: macht mit der übrigen Spielerstatistik weiter
    next_day = Client()
    r2 = hapi_queue.run(session, next_day, reserve=5, cache_dir=tmp_path, now=datetime(2026, 12, 20, 6))
    assert next_day.paths == ["match/102/lineups", "match/103/lineups"] and r2["lineups"] == 2


def test_quota_error_blocks_rest_of_day(session, tmp_path):
    client = Client(fail_at=1)
    r = hapi_queue.run(session, client, reserve=5, cache_dir=tmp_path, now=NOW)
    assert "429" in r["stopped"] and known_remaining(session, NOW) == 0


def test_running_season_refreshes_once_per_day(session, tmp_path):
    comp = session.scalars(select(Competition)).one()
    hapi_queue.run(session, Client(), cache_dir=tmp_path, now=NOW)
    # Ein offenes Spiel macht die Saison zur laufenden: einmal am Tag letzte + nächste Spiele
    session.add(Game(id=999, competition_id=comp.id, home_team_id=1, away_team_id=2, start_moscow=datetime(2026, 12, 30), finished=False))
    session.commit()
    c = Client()
    hapi_queue.run(session, c, cache_dir=tmp_path, now=datetime(2026, 12, 20, 6))
    assert c.paths == ["unique-tournament/15265/season/78519/matches/last/0", "unique-tournament/15265/season/78519/matches/next/0"]
    c2 = Client()
    hapi_queue.run(session, c2, cache_dir=tmp_path, now=datetime(2026, 12, 20, 9))
    assert c2.paths == []


def test_can_queue_refuses_foreign_competition(session):
    other = Competition(id=5, name="x", season="25/26", country="Germany", league="2. Bundesliga", gender="women",
                        handballapi_tournament_id=15265, handballapi_season_id=78519)
    assert "anderen Quelle" in hapi_queue.can_queue(other)
    assert hapi_queue.can_queue(session.scalars(select(Competition)).one()) is None


def test_overview(session, tmp_path):
    hapi_queue.run(session, Client(), cache_dir=tmp_path, now=NOW)
    o = hapi_queue.overview(session)
    row = o["competitions"][0]
    assert (row["games"], row["finished"], row["from_api"], row["open"], row["schedule_done"]) == (3, 3, 3, 0, True)
    assert o["recent"][0]["match"] == "Home – Away" and o["recent"][0]["kind"] == "lineups"


def test_old_unfinished_game_does_not_keep_season_running(session):
    comp = session.scalars(select(Competition)).one()
    session.add(Game(id=997, competition_id=comp.id, home_team_id=1, away_team_id=2, start_moscow=datetime(2025, 4, 1), finished=True))
    session.add(Game(id=998, competition_id=comp.id, home_team_id=1, away_team_id=2, start_moscow=datetime(2025, 3, 1), finished=False))
    session.commit()
    assert not hapi_queue.is_running_season(session, comp, NOW)


def test_quota_known_until_reset(session):
    from datetime import timedelta
    from app.sources.handballapi import save_remaining
    save_remaining(session, 3, NOW, reset_at=NOW + timedelta(hours=2))
    assert known_remaining(session, NOW + timedelta(hours=1)) == 3
    assert known_remaining(session, NOW + timedelta(hours=3)) is None  # erneuert – wieder abfragen
    save_remaining(session, 0, NOW)  # ohne Reset-Angabe gilt der Tag
    assert known_remaining(session, NOW) == 0
