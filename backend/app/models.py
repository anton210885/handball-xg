from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .config import DEFAULT_ODDS
from .db import Base


class Competition(Base):
    """Ein Wettbewerb bei rushandball.ru (z. B. Superliga Männer 26/27)."""

    __tablename__ = "competitions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)  # rushandball CompId
    name: Mapped[str] = mapped_column(String)
    season: Mapped[str] = mapped_column(String)
    country: Mapped[str | None] = mapped_column(String, nullable=True)
    league: Mapped[str | None] = mapped_column(String, nullable=True)
    source: Mapped[str | None] = mapped_column(String, nullable=True)
    external_id: Mapped[str | None] = mapped_column(String, nullable=True)
    gender: Mapped[str] = mapped_column(String, default="men")
    # Turnier-ID bei der HandballAPI (RapidAPI), für den Quotenabgleich
    handballapi_tournament_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    handballapi_season_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Vorsaison: ihre Spiele fließen gewichtet in die Team-Merkmale ein, solange ein Team erst wenige Spiele hat
    previous_competition_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_import: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # In der täglichen HandballAPI-Warteschlange: Spielplan und Spielerstatistik werden nach und nach geladen
    handballapi_auto: Mapped[bool | None] = mapped_column(Boolean, nullable=True)


class Team(Base):
    __tablename__ = "teams"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)  # rushandball TeamId
    name: Mapped[str] = mapped_column(String)
    name_en: Mapped[str | None] = mapped_column(String, nullable=True)
    # Datum des Spiels, aus dem der Name stammt – ältere Saisons überschreiben neuere Namen nicht
    source: Mapped[str | None] = mapped_column(String, nullable=True)
    external_id: Mapped[str | None] = mapped_column(String, nullable=True)
    name_as_of: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Wie das Team bei der HandballAPI heißt (für den Quotenabgleich)
    handballapi_name: Mapped[str | None] = mapped_column(String, nullable=True)
    # Teilnehmer-ID bei OddsPapi, wird beim ersten sicheren Abgleich gemerkt
    oddspapi_id: Mapped[int | None] = mapped_column(Integer, nullable=True)


class TeamAlias(Base):
    """Wie ein Team bei einer fremden Quelle heißt (z. B. „St. Petersburg“ bei oddsportal = Зенит).

    Wird gemerkt, sobald ein Spiel sicher zugeordnet oder von Hand bestätigt wurde."""

    __tablename__ = "team_aliases"
    source: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String, primary_key=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))


class Game(Base):
    __tablename__ = "games"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)  # rushandball GameId
    competition_id: Mapped[int] = mapped_column(ForeignKey("competitions.id"))
    source: Mapped[str | None] = mapped_column(String, nullable=True)
    external_id: Mapped[str | None] = mapped_column(String, nullable=True)
    stats_imported: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    date_quality: Mapped[str | None] = mapped_column(String, nullable=True)
    game_number: Mapped[str | None] = mapped_column(String, nullable=True)
    # Spielphase laut Quelle, z. B. „1/4 финала (2)“; stage_type: league (Hauptrunde),
    # knockout (KO-Serie: Viertel-/Halbfinale, Platzierungsspiele) oder placement (Platzierungsrunde 9–12)
    stage: Mapped[str | None] = mapped_column(String, nullable=True)
    stage_type: Mapped[str | None] = mapped_column(String, nullable=True)
    start_moscow: Mapped[datetime] = mapped_column(DateTime)
    home_team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))
    away_team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))
    home_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    away_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    home_ht: Mapped[int | None] = mapped_column(Integer, nullable=True)
    away_ht: Mapped[int | None] = mapped_column(Integer, nullable=True)
    finished: Mapped[bool] = mapped_column(Boolean, default=False)
    shots_imported: Mapped[bool] = mapped_column(Boolean, default=False)
    oddspapi_fixture_id: Mapped[str | None] = mapped_column(String, nullable=True)
    # pre = Vorab-Quoten geholt, close = Schlusskurse geholt, none = OddsPapi hat keine Daten
    oddspapi_status: Mapped[str | None] = mapped_column(String, nullable=True)
    # Buchmacherauswahl der zuletzt geprüften Historie (alte Einträge werden einmal neu geprüft).
    oddspapi_bookmakers: Mapped[str | None] = mapped_column(String, nullable=True)
    # True, wenn Teilnehmer 1 bei OddsPapi unser Gastteam ist
    oddspapi_swapped: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # Ballbesitze laut rushandball (Angriffe), für Tempo-Kennzahlen
    home_attacks: Mapped[int | None] = mapped_column(Integer, nullable=True)
    away_attacks: Mapped[int | None] = mapped_column(Integer, nullable=True)
    handballapi_event_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Echte Runde (Spieltag) laut Quelle – koreahandball.com oder HandballAPI; sonst leer
    round_no: Mapped[int | None] = mapped_column(Integer, nullable=True)

    competition: Mapped[Competition] = relationship(lazy="joined")
    home_team: Mapped[Team] = relationship(foreign_keys=[home_team_id], lazy="joined")
    away_team: Mapped[Team] = relationship(foreign_keys=[away_team_id], lazy="joined")
    line: Mapped["GameLine | None"] = relationship(back_populates="game", lazy="joined", uselist=False)


class Shot(Base):
    """Ein einzelner Wurf, rekonstruiert aus dem Spielverlauf von rushandball.ru."""

    __tablename__ = "shots"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)  # GamePlayId
    game_id: Mapped[int] = mapped_column(ForeignKey("games.id", ondelete="CASCADE"), index=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"), index=True)
    is_home: Mapped[bool] = mapped_column(Boolean)
    period: Mapped[int] = mapped_column(Integer)
    minute: Mapped[float] = mapped_column(Float)
    shooter_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    shooter_name: Mapped[str | None] = mapped_column(String, nullable=True)
    goalkeeper_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    goalkeeper_name: Mapped[str | None] = mapped_column(String, nullable=True)
    outcome: Mapped[str] = mapped_column(String)  # goal | save | miss | post | block | error
    court_zone: Mapped[str | None] = mapped_column(String, nullable=True)  # wing_left … 7m
    goal_zone: Mapped[str | None] = mapped_column(String, nullable=True)  # top_left … low_right
    attack_type: Mapped[str | None] = mapped_column(String, nullable=True)  # positional | fastbreak | breakaway | fast_center
    majority: Mapped[bool] = mapped_column(Boolean, default=False)
    minority: Mapped[bool] = mapped_column(Boolean, default=False)
    jump: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    assisted: Mapped[bool] = mapped_column(Boolean, default=False)
    xg: Mapped[float | None] = mapped_column(Float, nullable=True)


class GameLine(Base):
    """Wettlinien und Quoten zu einem Spiel – von der HandballAPI oder von Hand eingetragen."""

    __tablename__ = "game_lines"
    game_id: Mapped[int] = mapped_column(ForeignKey("games.id", ondelete="CASCADE"), primary_key=True)
    over_line: Mapped[float | None] = mapped_column(Float, nullable=True)  # z. B. 58.5 Tore
    hdp_line: Mapped[float | None] = mapped_column(Float, nullable=True)  # Handicap aus Sicht Heimteam
    odds_home: Mapped[float | None] = mapped_column(Float, nullable=True)
    odds_draw: Mapped[float | None] = mapped_column(Float, nullable=True)
    odds_away: Mapped[float | None] = mapped_column(Float, nullable=True)
    odds_over: Mapped[float | None] = mapped_column(Float, nullable=True, default=DEFAULT_ODDS)
    odds_under: Mapped[float | None] = mapped_column(Float, nullable=True, default=DEFAULT_ODDS)
    source: Mapped[str] = mapped_column(String, default="manual")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    # Eröffnungskurs (erster Preis im OddsPapi-Verlauf) – Grundlage für CLV und Linienbewegung
    open_over_line: Mapped[float | None] = mapped_column(Float, nullable=True)
    open_odds_over: Mapped[float | None] = mapped_column(Float, nullable=True)
    open_odds_under: Mapped[float | None] = mapped_column(Float, nullable=True)
    open_hdp_line: Mapped[float | None] = mapped_column(Float, nullable=True)
    open_odds_home: Mapped[float | None] = mapped_column(Float, nullable=True)
    open_odds_draw: Mapped[float | None] = mapped_column(Float, nullable=True)
    open_odds_away: Mapped[float | None] = mapped_column(Float, nullable=True)

    game: Mapped[Game] = relationship(back_populates="line")


class Strategy(Base):
    __tablename__ = "strategies"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String)
    market: Mapped[str] = mapped_column(String)  # over | under | home | away
    # Liste von Regeln: [{"feature": "pred_total_minus_line", "op": ">=", "value": 2}]
    rules: Mapped[list] = mapped_column(JSON, default=list)
    min_games: Mapped[int] = mapped_column(Integer, default=3)
    notes: Mapped[str | None] = mapped_column(String, nullable=True)
    min_odds: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_odds: Mapped[float | None] = mapped_column(Float, nullable=True)
    stake: Mapped[float | None] = mapped_column(Float, nullable=True, default=1.0)
    # Archiviert: kein Verifikator, keine Ampel, keine Prognose-Treffer; lässt sich jederzeit zurückholen
    archived: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)


class StrategyPick(Base):
    """Verifikator: Tipp einer Strategie auf ein kommendes Spiel, festgehalten vor Anpfiff (Linie und Quote von damals)."""
    __tablename__ = "strategy_picks"
    __table_args__ = (UniqueConstraint("strategy_id", "game_id"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    strategy_id: Mapped[int] = mapped_column(ForeignKey("strategies.id", ondelete="CASCADE"), index=True)
    game_id: Mapped[int] = mapped_column(ForeignKey("games.id", ondelete="CASCADE"), index=True)
    market: Mapped[str] = mapped_column(String)
    line: Mapped[float | None] = mapped_column(Float, nullable=True)  # Over-Linie bzw. Handicap Heim beim Festhalten
    odds: Mapped[float] = mapped_column(Float)
    stake: Mapped[float] = mapped_column(Float, default=1.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)  # erstmals gefunden
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)  # zuletzt vor Anpfiff aktualisiert


class AggregateStat(Base):
    """Zusammengefasste Statistiken; keine erfundenen einzelnen Wurfereignisse."""
    __tablename__ = "aggregate_stats"
    game_id: Mapped[int] = mapped_column(ForeignKey("games.id", ondelete="CASCADE"), primary_key=True)
    is_home: Mapped[bool] = mapped_column(Boolean, primary_key=True)
    shots: Mapped[int | None] = mapped_column(Integer, nullable=True)
    goals: Mapped[int | None] = mapped_column(Integer, nullable=True)
    categories: Mapped[dict] = mapped_column(JSON, default=dict)
    source: Mapped[str] = mapped_column(String)
    flags: Mapped[list] = mapped_column(JSON, default=list)


class SourceRecord(Base):
    """Unveränderte Quelldaten, auch wenn Datum/Zuordnung noch ungeklärt sind."""
    __tablename__ = "source_records"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    game_id: Mapped[int | None] = mapped_column(ForeignKey("games.id"), nullable=True)
    payload: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String)


class HandballApiCall(Base):
    """Protokoll jeder HandballAPI-Abfrage der Warteschlange – zeigt, welche Spiele von dort geladen wurden."""

    __tablename__ = "handballapi_calls"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime)
    kind: Mapped[str] = mapped_column(String)  # season | upcoming | lineups
    path: Mapped[str] = mapped_column(String)
    competition_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    game_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    result: Mapped[str | None] = mapped_column(String, nullable=True)  # z. B. „30 Spiele“, „Würfe 41:38“, „ohne Daten“


class ApiUsage(Base):
    """Abfragen je Anbieter und Monat (bzw. Tag, „month“ = „2026-12-19“) – damit kostenlose Kontingente nicht überschritten werden."""

    __tablename__ = "api_usage"
    provider: Mapped[str] = mapped_column(String, primary_key=True)
    month: Mapped[str] = mapped_column(String, primary_key=True)  # "2026-10"
    calls: Mapped[int] = mapped_column(Integer, default=0)


class Bet(Base):
    """Eine tatsächlich platzierte Wette (Wettbuch)."""
    __tablename__ = "bets"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[int] = mapped_column(ForeignKey("games.id", ondelete="CASCADE"), index=True)
    market: Mapped[str] = mapped_column(String)  # over | under | home | draw | away | hdp_home | hdp_away
    line: Mapped[float | None] = mapped_column(Float, nullable=True)  # Torlinie bzw. Handicap Heim zum Zeitpunkt der Wette
    odds: Mapped[float] = mapped_column(Float)
    stake: Mapped[float] = mapped_column(Float)
    bookmaker: Mapped[str | None] = mapped_column(String, nullable=True)
    placed_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    model_prob: Mapped[float | None] = mapped_column(Float, nullable=True)  # Modellwahrscheinlichkeit beim Platzieren
    notes: Mapped[str | None] = mapped_column(String, nullable=True)


class Notification(Base):
    """Verschickte Benachrichtigung (z. B. „pick:123“, „daily:2026-12-17“) – damit nichts doppelt kommt."""
    __tablename__ = "notifications"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    sent_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class AppSetting(Base):
    """Einstellungen als Schlüssel/Wert (z. B. Bankroll, Kelly-Anteil)."""
    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[str] = mapped_column(String)
