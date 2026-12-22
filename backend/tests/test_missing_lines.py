from datetime import datetime, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import missing_lines
from app.db import Base
from app.models import Competition, Game, GameLine, Team

NOW = datetime(2026, 12, 22, 12)


def test_missing_lines_without_croatia():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        s.add_all([Team(id=1, name="A"), Team(id=2, name="B"),
                   Competition(id=1, name="K", season="26/27", gender="men", country="Korea", league="H League"),
                   Competition(id=2, name="C", season="26/27", gender="men", country="Croatia", league="Premijer liga")])

        def game(id, hours, comp=1, done=False):
            s.add(Game(id=id, competition_id=comp, start_moscow=NOW + timedelta(hours=hours), home_team_id=1, away_team_id=2,
                       finished=done, home_score=30 if done else None, away_score=25 if done else None))
        game(1, 20)                       # fehlt
        game(2, 21); s.add(GameLine(game_id=2, over_line=49.5))
        game(3, 22); s.add(GameLine(game_id=3, odds_home=1.5))  # nur 1X2: Linie fehlt trotzdem
        game(4, 20, comp=2)               # Kroatien
        game(5, 72)                       # noch zu weit weg
        game(6, -48, done=True)
        game(7, -72, comp=2, done=True)
        game(8, -24 * 40, done=True)      # zu lange her
        game(9, -24, done=True)
        s.commit()
        assert [g.id for g in missing_lines.upcoming(s, NOW)] == [1, 3]
        assert [g.id for g in missing_lines.recent(s, NOW)] == [9, 6]
    engine.dispose()
