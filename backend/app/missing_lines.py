"""Spiele, denen die Over-Linie fehlt – damit man sie von Hand nachtragen kann.

Kroatien bleibt außen vor: Dort bieten die Buchmacher bei OddsPapi kaum Linien an, die Meldung käme ständig."""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .models import Competition, Game, GameLine

EXCLUDED_COUNTRIES = {"Croatia"}
UPCOMING_DAYS = 2  # so weit im Voraus holt auch der OddsPapi-Abgleich Quoten
RECENT_DAYS = 30


def _query():
    return (select(Game).join(Competition, Game.competition_id == Competition.id).outerjoin(GameLine, GameLine.game_id == Game.id)
            .where(GameLine.over_line.is_(None), or_(Competition.country.is_(None), Competition.country.notin_(EXCLUDED_COUNTRIES))))


def upcoming(session: Session, now_msk: datetime, until_msk: datetime | None = None) -> list[Game]:
    """Kommende Spiele ohne Over-Linie."""
    until = until_msk or now_msk + timedelta(days=UPCOMING_DAYS)
    return session.scalars(_query().where(Game.finished.is_(False), Game.start_moscow > now_msk, Game.start_moscow < until)
                           .order_by(Game.start_moscow, Game.id)).unique().all()


def recent(session: Session, now_msk: datetime) -> list[Game]:
    """Beendete Spiele der letzten Wochen ohne Over-Linie, neueste zuerst: Sie fehlen in den Over/Under-Serien."""
    return session.scalars(_query().where(Game.finished.is_(True), Game.home_score.is_not(None), Game.away_score.is_not(None),
                                          Game.start_moscow > now_msk - timedelta(days=RECENT_DAYS))
                           .order_by(Game.start_moscow.desc(), Game.id)).unique().all()
