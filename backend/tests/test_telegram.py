from datetime import datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import telegram
from app.db import Base
from app.models import Competition, Game, GameLine, Strategy, StrategyPick, Team


class FakeContext:
    def __init__(self, session):
        self.games = [g for g in session.query(Game).all() if not g.finished]
        self.mode, self.selected = telegram.selection(session)

    def light(self, s):
        return {"light": {1: "green", 2: "red", 3: "yellow"}[s.id], "roi": 0.081, "bets": 64}

    def forecast(self, game, markets):
        return "59,3 Tore (+0,8 zur Linie 58,5)"

    def streak_block(self, game):
        return ["🔁 Liga 4× Over"]

    alarms: dict = {}

    def upcoming(self):
        return self.games

    def game_alarms(self, game):
        return FakeContext.alarms.get(game.id, [])


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(telegram, "Context", FakeContext)
    monkeypatch.setattr(telegram, "LIGHTS", {"green", "yellow"})
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        s.add_all([Team(id=1, name="Vaslui"), Team(id=2, name="Minaur <Baia Mare>"),
                   Competition(id=1, name="L", season="26/27", gender="men", country="Romania", league="Liga nationala")])
        # Anpfiff 17.12. 18:00 Moskau = 15:00 UTC = 16:00 Schweiz
        s.add(Game(id=10, competition_id=1, start_moscow=datetime(2026, 12, 17, 18), home_team_id=1, away_team_id=2, finished=False))
        s.add(GameLine(game_id=10, over_line=58.5))
        s.add_all([Strategy(id=1, name="OVER grün", market="over", rules=[], min_games=0),
                   Strategy(id=2, name="OVER rot", market="over", rules=[], min_games=0),
                   Strategy(id=3, name="OVER gelb", market="over", rules=[], min_games=0)])
        s.add_all([StrategyPick(strategy_id=1, game_id=10, market="over", line=58.5, odds=1.85, stake=1),
                   StrategyPick(strategy_id=2, game_id=10, market="over", line=58.5, odds=1.85, stake=1),
                   StrategyPick(strategy_id=3, game_id=10, market="over", line=58.5, odds=1.85, stake=1)])
        s.commit()
        yield s
    engine.dispose()


def test_swiss_time_winter_and_summer():
    assert telegram.swiss_time(datetime(2026, 12, 17, 15)).hour == 16
    assert telegram.swiss_time(datetime(2026, 7, 1, 15)).hour == 17
    assert telegram.swiss_time(datetime(2026, 3, 29, 0, 59)).hour == 1 and telegram.swiss_time(datetime(2026, 3, 29, 1)).hour == 3


def test_pick_daily_and_result_once_each(db):
    out = []
    # 06:00 Schweiz: nur der neue Tipp, noch keine Übersicht
    res = telegram.notify(db, datetime(2026, 12, 17, 5), sender=out.append)
    assert res == {"picks": 1, "daily": 0, "results": 0}
    msg = out[0]
    assert "Vaslui – Minaur &lt;Baia Mare&gt;" in msg and "Do 17.12. · 16:00" in msg and "Over 58,5 @ 1,85" in msg
    assert "#1 OVER grün" in msg and "#3 OVER gelb" in msg and "#2" not in msg  # grün und gelb, nicht rot
    assert "Rumänien Liga nationala · Männer" in msg and "Liga 4× Over" in msg and "/spiele/10" in msg
    # 08:30: Übersicht des Tages, der Tipp nicht noch einmal
    out.clear()
    assert telegram.notify(db, datetime(2026, 12, 17, 7, 30), sender=out.append) == {"picks": 0, "daily": 1, "results": 0}
    assert "Tipps heute" in out[0] and "16:00" in out[0]
    # Nach dem Spiel: Ergebnis, danach nichts mehr
    g = db.get(Game, 10)
    g.finished, g.home_score, g.away_score = True, 31, 29
    db.commit()
    out.clear()
    assert telegram.notify(db, datetime(2026, 12, 17, 18), sender=out.append) == {"picks": 0, "daily": 0, "results": 1}
    assert "Gewonnen" in out[0] and "31:29" in out[0] and "60 Tore" in out[0] and "+0,85" in out[0]
    out.clear()
    assert telegram.notify(db, datetime(2026, 12, 17, 19), sender=out.append) == {"picks": 0, "daily": 0, "results": 0}
    assert out == []


def test_not_configured_sends_nothing(db, monkeypatch):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)
    assert telegram.notify(db, datetime(2026, 12, 17, 5)) == {"skipped": "nicht eingerichtet"}


def test_streak_lines():
    lg = {"current": {"kind": "O", "length": 4}, "last": "UUOOUOOOOO" + "O" * 0, "longest_over": 7, "longest_under": 3,
          "seasons": {"26/27": {"over_pct": 0.55}},
          "teams": [{"team_id": 1, "current": {"kind": "U", "length": 2}, "last": "OOUU", "longest_over": 2, "longest_under": 2,
                     "seasons": {}}]}
    out = telegram.streak_lines(lg, 1, 2, {1: "Vaslui"}, "26/27")
    text = "\n".join(out)
    assert "Liga: <b>4× Over</b> in Folge · letzte 10: 7/10 Over · 26/27: 55 % Over · Rekord 7× O / 3× U" in text
    assert "🟧🟧🟩🟩🟧🟩🟩🟩🟩🟩" in text
    assert "🏠 Vaslui: <b>2× Under</b> in Folge · letzte 10: 2/4 Over" in text and "✈️" not in text  # Gast ohne Daten


def test_morning_alarm_once(db, monkeypatch):
    monkeypatch.setattr(telegram, "ALARMS", {"median", "record"})
    monkeypatch.setattr(FakeContext, "alarms", {10: [("Vaslui", {"level": "record", "kind": "O", "length": 6, "ref": 5, "median": 3})]})
    out = []
    assert telegram.notify(db, datetime(2026, 12, 17, 5), sender=out.append).get("alarms") is None  # vor 8 Uhr nicht
    out.clear()
    res = telegram.notify(db, datetime(2026, 12, 17, 7, 30), sender=out.append)
    assert res["alarms"] == 1
    alarm = next(m for m in out if "Serien-Alarm" in m)
    assert "16:00 <b>Vaslui – Minaur &lt;Baia Mare&gt;</b>" in alarm and "Vaslui: 6× Over in Folge – 🚨 über Rekord 5" in alarm
    out.clear()
    assert telegram.notify(db, datetime(2026, 12, 17, 8), sender=out.append).get("alarms") is None  # nur einmal am Tag


def test_alarm_text():
    assert telegram.alarm_text({"level": "median", "kind": "U", "length": 4, "ref": 2.5, "median": 2.5}, short=True) == " ⚠️ über Median 2,5"
    assert telegram.alarm_text(None) == ""


def test_bahigo_search_term():
    assert telegram.bahigo_term("Din. Bucuresti", "Suceava") == "Suceava"
    assert telegram.bahigo_term("Пермские медведи", "КАУСТИК") == "Permskie"
    assert telegram.translit("Чеховские медведи") == "Chekhovskie medvedi"
    assert telegram.bahigo_term("HC Dinamo Bucuresti", "CSM Constanta") == "Constanta"
    assert telegram.bahigo_term("HSC 2000 Coburg", "Dessau-Roßlauer HV 06") == "Rosslauer"


def test_missing_line_reported_once_in_the_morning(db):
    db.get(GameLine, 10).over_line = None
    db.add(Competition(id=2, name="C", season="26/27", gender="men", country="Croatia", league="Premijer liga"))
    db.add_all([Game(id=11, competition_id=2, start_moscow=datetime(2026, 12, 17, 19), home_team_id=1, away_team_id=2, finished=False),
                Game(id=12, competition_id=1, start_moscow=datetime(2026, 12, 18, 9), home_team_id=2, away_team_id=1, finished=False),
                Game(id=13, competition_id=1, start_moscow=datetime(2026, 12, 19, 9), home_team_id=2, away_team_id=1, finished=False)])
    db.commit()
    out = []
    assert "missing" not in telegram.notify(db, datetime(2026, 12, 17, 5), sender=out.append)  # vor 8 Uhr nicht
    out.clear()
    assert telegram.notify(db, datetime(2026, 12, 17, 7, 30), sender=out.append)["missing"] == 2  # heute und morgen früh, ohne Kroatien
    msg = next(m for m in out if "Over-Linie fehlt" in m)
    assert "Do 17.12. · 16:00" in msg and "Fr 18.12. · 07:00" in msg and "Sa 19.12." not in msg and "Kroatien" not in msg and "/linien" in msg
    assert "missing" not in telegram.notify(db, datetime(2026, 12, 17, 9), sender=out.append)  # nur einmal am Tag


def test_only_selected_strategies(db):
    """Modus „selected“: nur die angehakten Strategien – auch eine rote, und eine grüne nicht."""
    assert telegram.selection(db) == ("lights", set())
    telegram.set_selection(db, "selected", [2, 3])
    out = []
    assert telegram.notify(db, datetime(2026, 12, 17, 5), sender=out.append)["picks"] == 1
    assert "#2 OVER rot" in out[0] and "#3 OVER gelb" in out[0] and "#1" not in out[0]
    # Zurück auf Ampel: die Auswahl bleibt gespeichert
    telegram.set_selection(db, "lights", [2, 3])
    assert telegram.selection(db) == ("lights", {2, 3})
    with pytest.raises(ValueError):
        telegram.set_selection(db, "alle", [])


def test_variant_is_listed_under_its_main_strategy(db):
    db.get(Strategy, 1).rules = [{"formula": "pred_total >= 58"}]
    db.get(Strategy, 3).rules = [{"formula": "pred_total >= 58"}, {"formula": "home < 1.9"}]
    db.commit()
    out = []
    telegram.notify(db, datetime(2026, 12, 17, 7, 30), sender=out.append)
    pick, daily = out[0], next(m for m in out if "Tipps heute" in m)
    assert "Strategien (1 + 1 Variante)" in pick and " • #1 OVER grün" in pick
    assert "    ↳ auch #3: + Quote Heimsieg &lt; 1,9 (" in pick and " • #3" not in pick
    assert "#1 (auch #3)" in daily
