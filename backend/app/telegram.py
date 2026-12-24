"""Telegram-Benachrichtigungen zu den Tipps des Verifikators.

- Neuer Tipp: eine Nachricht je Spiel, sobald eine (grüne) Strategie darauf passt
- Übersicht am Morgen (Schweizer Zeit) mit allen Tipps des Tages
- Ergebnis nach dem Spiel: gewonnen/verloren und Profit je Tipp

Einrichtung: Bot bei @BotFather anlegen, Token als TELEGRAM_BOT_TOKEN in die .env, dem Bot einmal schreiben,
dann in der App „Telegram verbinden“ – die Chat-ID wird aus der letzten Nachricht an den Bot übernommen.
Jede Nachricht wird nur einmal geschickt (Tabelle notifications)."""
from __future__ import annotations

import html
import logging
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import AppSetting, Game, Notification, Strategy, StrategyPick

log = logging.getLogger(__name__)

APP_URL = os.getenv("APP_URL", "https://141-144-248-91.sslip.io").rstrip("/")
DAILY_HOUR = int(os.getenv("TELEGRAM_DAILY_HOUR", "8"))  # Schweizer Zeit
# Nur Tipps von Strategien mit dieser Ampel (Komma-Liste; „all“ = jede aktive Strategie)
# Serien-Alarm am Morgen für diese Stufen (median, record; leer = aus)
ALARMS = {x.strip() for x in os.getenv("TELEGRAM_ALARMS", "median,record").split(",") if x.strip()}
LIGHTS = {x.strip() for x in os.getenv("TELEGRAM_LIGHTS", "green,yellow").split(",") if x.strip()}
CHAT_KEY = "telegram_chat_id"
MARKET = {"over": "Over", "under": "Under", "home": "Heimsieg", "draw": "Unentschieden", "away": "Auswärtssieg",
          "hdp_home": "Handicap Heim", "hdp_away": "Handicap Gast"}
LIGHT = {"green": "🟢", "yellow": "🟡", "red": "🔴", "grey": "⚪"}
COUNTRY = {"Romania": "Rumänien", "Croatia": "Kroatien", "Germany": "Deutschland", "Russia": "Russland", "Korea": "Korea",
           "International": "International"}
GENDER = {"men": "Männer", "women": "Frauen"}
WEEKDAY = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
STATUS: dict = {"last_run": None, "message": None}


def token() -> str:
    return os.getenv("TELEGRAM_BOT_TOKEN", "").strip()


def chat_id(session: Session) -> str | None:
    env = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    if env:
        return env
    s = session.get(AppSetting, CHAT_KEY)
    return s.value if s and s.value else None


def configured(session: Session) -> bool:
    return bool(token() and chat_id(session))


# ---------- Welche Strategien ----------
# „lights“: alle Strategien mit passender Ampel (TELEGRAM_LIGHTS, Standard grün und gelb).
# „selected“: nur die von Hand angehakten Strategien, egal welche Ampel.
MODE_KEY, SELECTED_KEY = "telegram_mode", "telegram_strategies"


def selection(session: Session) -> tuple[str, set[int]]:
    mode = session.get(AppSetting, MODE_KEY)
    ids = session.get(AppSetting, SELECTED_KEY)
    chosen = {int(x) for x in (ids.value if ids and ids.value else "").split(",") if x.strip().isdigit()}
    return (mode.value if mode and mode.value in ("lights", "selected") else "lights"), chosen


def set_selection(session: Session, mode: str, ids: list[int]):
    if mode not in ("lights", "selected"):
        raise ValueError("Modus muss lights oder selected sein")
    for key, value in ((MODE_KEY, mode), (SELECTED_KEY, ",".join(str(i) for i in sorted(set(ids))))):
        row = session.get(AppSetting, key) or AppSetting(key=key, value="")
        row.value = value
        session.add(row)
    session.commit()


def strategy_choices(session: Session) -> dict:
    """Alle aktiven Strategien mit Ampel und ob sie derzeit per Telegram kommen."""
    from .strategies import league_id
    ctx = Context(session)
    # Bilanz je Liga nur für Ligen, die gerade in den Prognosen stehen (sonst wird die Antwort unnötig groß)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    current = {league_id(g.competition) for g in ctx.upcoming() if now - timedelta(days=2) < g.start_moscow < now + timedelta(days=5)}
    out = []
    for s in session.scalars(select(Strategy).where(Strategy.archived.is_not(True))):
        lt = ctx.light(s)
        out.append({"id": s.id, "name": s.name, "market": s.market, "light": lt["light"], "roi": lt["roi"], "bets": lt["bets"], "goals": lt.get("goals"), "status": lt.get("status"),
                    "leagues": {k: v for k, v in (lt.get("leagues") or {}).items() if k in current},
                    "selected": s.id in ctx.selected, "sent": _visible(ctx, s)})
    order = {"green": 0, "yellow": 1, "red": 2, "grey": 3}
    out.sort(key=lambda r: (order.get(r["light"], 9), r["market"], r["name"]))
    return {"mode": ctx.mode, "lights": sorted(LIGHTS), "strategies": out}


# ---------- Zeit ----------

def _last_sunday(year: int, month: int) -> datetime:
    d = datetime(year, month + 1, 1) - timedelta(days=1) if month < 12 else datetime(year, 12, 31)
    return d - timedelta(days=(d.weekday() + 1) % 7)


def swiss_time(utc: datetime) -> datetime:
    """UTC → Schweizer Zeit (MEZ/MESZ: Sommerzeit vom letzten Sonntag im März bis zum letzten Sonntag im Oktober, 01:00 UTC)."""
    start = _last_sunday(utc.year, 3).replace(hour=1)
    end = _last_sunday(utc.year, 10).replace(hour=1)
    return utc + timedelta(hours=2 if start <= utc < end else 1)


def kickoff_swiss(game: Game) -> datetime:
    return swiss_time(game.start_moscow - timedelta(hours=3))  # Spielzeiten sind Moskauer Zeit (UTC+3)


def _when(game: Game) -> str:
    t = kickoff_swiss(game)
    return f"{WEEKDAY[t.weekday()]} {t:%d.%m.} · {t:%H:%M}"


# ---------- Telegram ----------

def _api(method: str, **params) -> dict:
    r = httpx.post(f"https://api.telegram.org/bot{token()}/{method}", json=params, timeout=20)
    data = r.json()
    if not data.get("ok"):
        raise RuntimeError(data.get("description") or f"Telegram-Fehler {r.status_code}")
    return data


def send(session: Session, text: str) -> None:
    _api("sendMessage", chat_id=chat_id(session), text=text, parse_mode="HTML", disable_web_page_preview=True)


def connect(session: Session) -> dict:
    """Chat-ID aus der letzten Nachricht an den Bot übernehmen (vorher dem Bot in Telegram etwas schreiben)."""
    if not token():
        raise RuntimeError("TELEGRAM_BOT_TOKEN fehlt in der .env")
    updates = _api("getUpdates").get("result") or []
    chats = [u["message"]["chat"] for u in updates if (u.get("message") or {}).get("chat")]
    if not chats:
        raise RuntimeError("Keine Nachricht an den Bot gefunden – bitte dem Bot in Telegram zuerst etwas schreiben")
    chat = chats[-1]
    row = session.get(AppSetting, CHAT_KEY) or AppSetting(key=CHAT_KEY, value="")
    row.value = str(chat["id"])
    session.add(row)
    session.commit()
    name = chat.get("first_name") or chat.get("title") or chat.get("username") or ""
    send(session, "✅ <b>Handball xG</b> ist verbunden. Hier kommen ab jetzt neue Tipps, die Übersicht am Morgen und die Ergebnisse.")
    return {"chat": name}


def status(session: Session) -> dict:
    mode, chosen = selection(session)
    return {"token": bool(token()), "chat": bool(chat_id(session)), "lights": sorted(LIGHTS), "daily_hour": DAILY_HOUR,
            "mode": mode, "selected": len(chosen), **STATUS}


# ---------- Inhalte ----------

def _num(x, digits=1) -> str:
    return "–" if x is None else f"{x:.{digits}f}".replace(".", ",").replace("-", "−")


def _league(game: Game) -> str:
    c = game.competition
    if c.league:
        return f"{COUNTRY.get(c.country, c.country or '')} {c.league} · {GENDER.get(c.gender, c.gender)}".strip()
    return c.name


def _bet_text(market: str, line: float | None, odds: float | None) -> str:
    label = MARKET.get(market, market)
    if market in ("over", "under") and line is not None:
        label += f" {_num(line)}"
    elif market in ("hdp_home", "hdp_away") and line is not None:
        label += f" {'+' if line > 0 else ''}{_num(line)}"
    return f"{label} @ {_num(odds, 2)}" if odds else label


def _link(game: Game) -> str:
    return f'<a href="{APP_URL}/spiele/{game.id}">Spiel öffnen</a> · <a href="{bahigo_url(game)}">Bahigo</a>'


# ---------- Bahigo ----------
# Die Spiel-Seiten von Bahigo haben interne Kennungen, die nur über ihre (geschützte) Schnittstelle zu bekommen sind.
# Darum verlinken wir die Bahigo-Suche mit dem markantesten Wort der Teamnamen – sie zeigt genau dieses Spiel.
BAHIGO_URL = os.getenv("BAHIGO_URL", "https://m.bahigo69.com").rstrip("/")
_CYR = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
                ["a", "b", "v", "g", "d", "e", "e", "zh", "z", "i", "y", "k", "l", "m", "n", "o", "p", "r", "s", "t", "u", "f",
                 "kh", "ts", "ch", "sh", "shch", "", "y", "", "e", "yu", "ya"]))
_STOP = {"hc", "hk", "rk", "cs", "csm", "scm", "csu", "acs", "cssm", "hsg", "tsv", "sg", "sc", "vfl", "thw", "tus", "fc", "club",
         "handball", "handbal", "team", "women", "men", "ii", "u21", "bucuresti", "din", "dinamo", "steaua", "university",
         "universitatea", "cupa", "moskva", "moscow"}


def translit(text: str) -> str:
    out = []
    for ch in text:
        low = ch.lower()
        if low in _CYR:
            t = _CYR[low]
            out.append(t.capitalize() if ch != low and t else t)
        else:
            out.append("ss" if ch == "ß" else ch)
    return "".join(out)


def bahigo_term(home: str, away: str) -> str:
    """Markantestes Wort beider Teams (längstes, ohne Kürzel wie HC/CSM und häufige Städte), bei Gleichstand das Heimteam."""
    import re
    best = ""
    for name in (home, away):
        for w in re.findall(r"[A-Za-zÀ-ÿĂăÂâÎîȘșȚțŞşŢţČčĆćŠšŽžĐđ]+", translit(name)):
            if len(w) >= 4 and w.lower() not in _STOP and len(w) > len(best):
                best = w
    return best or translit(home).split()[0]


def bahigo_url(game: Game) -> str:
    from urllib.parse import quote
    return f"{BAHIGO_URL}/#de/sports/search/{quote(bahigo_term(game.home_team.name, game.away_team.name))}"


_LIGHT_CACHE: dict = {}


def _strategy_sig(s: Strategy) -> str:
    import json
    return json.dumps([s.id, s.market, s.rules, s.min_games, s.min_odds, s.max_odds, s.stake], sort_keys=True, default=str)


class Context:
    """Ampeln, Prognosen und Serien – einmal je Lauf berechnet."""

    def __init__(self, session: Session):
        from . import data_checks, features as feat, strategies, streaks
        from .models import Team
        rows = feat.cached_all_game_features(session)
        self.features = {r["game"].id: r["features"] for r in rows}
        bad = data_checks.error_game_ids(session)
        self.rows = [r for r in rows if r["game"].id not in bad]
        seasons = sorted({strategies.season_of(r["game"]) for r in self.rows if r["game"].finished and r["game"].line},
                         key=strategies.season_order)
        self.test_season = seasons[-1] if len(seasons) > 1 else None
        self._lights: dict[int, dict] = {}
        self._session = session
        from .features import _fingerprint
        self.fingerprint = _fingerprint(session)
        if len(_LIGHT_CACHE) > 5000:  # alte Spielstände wegräumen
            _LIGHT_CACHE.clear()
        self.mode, self.selected = selection(session)
        self.team_names = {t.id: t.name for t in session.scalars(select(Team))}
        self._streaks = None
        self._streaks_mod = streaks

    def light(self, s: Strategy) -> dict:
        from . import strategies
        if s.id not in self._lights:
            # Über Läufe hinweg zwischengespeichert, solange sich weder Spieldaten noch die Strategie ändern
            key = (self.fingerprint, _strategy_sig(s))
            if key not in _LIGHT_CACHE:
                try:
                    r = strategies.backtest(s, self.rows)
                    rated = strategies.rate(r["details"], r["stake"], self.test_season)
                    _LIGHT_CACHE[key] = {"light": rated["light"], "roi": rated["total"]["roi"], "bets": rated["total"]["bets"],
                                         "goals": r["goals"], "leagues": strategies.by_league(r["details"], r["stake"]),
                                         "status": strategies.current_status(r["details"], r["stake"])}
                except Exception:
                    _LIGHT_CACHE[key] = {"light": "grey", "roi": None, "bets": 0, "goals": None, "leagues": {}, "status": None}
            self._lights[s.id] = _LIGHT_CACHE[key]
        return self._lights[s.id]

    def streak_block(self, game: Game) -> list[str]:
        """Over/Under-Serien (Tore gegen die Over-Linie) für Liga, Heim- und Gastteam:
        aktuelle Serie, letzte 10 als Kästchen, Over in den letzten 10, Over-Anteil der Saison, Rekord-Serien."""
        lg = self.league_of(game)
        if not lg:
            return []
        return streak_lines(lg, game.home_team_id, game.away_team_id, self.team_names, self._season)

    def league_of(self, game: Game) -> dict | None:
        if self._streaks is None:
            res = self._streaks_mod.league_streaks(self.rows, self.team_names)
            from .pregame import league_label
            self._streaks = {(lg["league"], lg["gender"]): lg for lg in res["leagues"]}
            self._season = res["seasons"][-1] if res["seasons"] else None
            self._league_label = league_label
        return self._streaks.get((self._league_label(game.competition), game.competition.gender))

    def upcoming(self) -> list[Game]:
        return [r["game"] for r in self.rows if not r["game"].finished]

    def game_alarms(self, game: Game) -> list[tuple[str, dict]]:
        """Alarme der beiden Teams vor diesem Spiel: [(Teamname, alarm), …]."""
        lg = self.league_of(game)
        if not lg:
            return []
        teams = {t["team_id"]: t for t in lg["teams"]}
        return [(self.team_names.get(tid, "?"), teams[tid]["alarm"]) for tid in (game.home_team_id, game.away_team_id)
                if tid in teams and teams[tid].get("alarm")]

    def forecast(self, game: Game, markets: set[str]) -> str | None:
        f = self.features.get(game.id) or {}
        out = []
        total, line = f.get("pred_total"), f.get("over_line")
        if total is not None:
            out.append(f"{_num(total)} Tore" + (f" ({'+' if total - line >= 0 else ''}{_num(total - line)} zur Linie {_num(line)})"
                                                if line is not None else ""))
        margin = f.get("pred_margin")
        if margin is not None and markets & {"home", "away", "draw", "hdp_home", "hdp_away"}:
            out.append(f"Tordifferenz Heim {'+' if margin >= 0 else ''}{_num(margin)}")
        return " · ".join(out) or None


OU_WORD = {"O": "Over", "U": "Under", "P": "Push"}


def alarm_text(a: dict | None, short: bool = False) -> str:
    """„ 🚨 über Rekord 5“ / „ ⚠️ über Median 3“ (short) bzw. ausführlich mit Serie."""
    if not a:
        return ""
    ref = _num(a["ref"]) if isinstance(a["ref"], float) and a["ref"] % 1 else str(int(a["ref"]))
    tag = f"🚨 über Rekord {ref}" if a["level"] == "record" else f"⚠️ über Median {ref}"
    return f" {tag}" if short else f"{a['length']}× {OU_WORD[a['kind']]} in Folge – {tag}"


def alarm_message(items: list[tuple[Game, list[tuple[str, dict]]]], day: datetime) -> str:
    lines = [f"🔔 <b>Serien-Alarm heute</b> · {WEEKDAY[day.weekday()]} {day:%d.%m.}",
             "<i>Laufende Over/Under-Serie länger als üblich (⚠️ Median) oder als je zuvor (🚨 Rekord)</i>", ""]
    for game, alarms in sorted(items, key=lambda x: x[0].start_moscow):
        lines.append(f"{kickoff_swiss(game):%H:%M} <b>{html.escape(game.home_team.name)} – {html.escape(game.away_team.name)}</b>"
                     f" · {html.escape(_league(game))}")
        for team, a in alarms:
            lines.append(f"   {html.escape(team)}: {alarm_text(a)}")
        lines.append(f"   🔗 {_link(game)}")
    return "\n".join(lines)
OU_BOX = {"O": "🟩", "U": "🟧", "P": "⬜"}


def streak_lines(lg: dict, home_id: int, away_id: int, team_names: dict[int, str], season: str | None) -> list[str]:
    """Serien-Block der Nachricht: je Liga/Heim/Gast zwei Zeilen."""
    def one(label: str, r: dict) -> list[str]:
        c = r["current"]
        cur = f"<b>{c['length']}× {OU_WORD[c['kind']]}</b> in Folge" if c.get("kind") else "keine Serie"
        last = r["last"][-10:]
        bits = [cur + alarm_text(r.get("alarm"), short=True), f"letzte 10: {last.count('O')}/{len(last)} Over"]
        sc = (r.get("seasons") or {}).get(season) if season else None
        if sc and sc.get("over_pct") is not None:
            bits.append(f"{season}: {round(sc['over_pct'] * 100)} % Over")
        bits.append(f"Rekord {r['longest_over']}× O / {r['longest_under']}× U")
        if r.get("runs_over") or r.get("runs_under"):
            bits.append(f"Ø Serie O {_num(r.get('avg_over'))} / U {_num(r.get('avg_under'))}"
                        f" · Median O {_num(r.get('median_over'))} / U {_num(r.get('median_under'))}")
        return [f"{label}: " + " · ".join(bits), "   " + "".join(OU_BOX.get(x, "") for x in last) + "  <i>(alt → neu)</i>"]
    teams = {t["team_id"]: t for t in lg["teams"]}
    out = ["", "🔁 <b>Serien</b> (Tore gegen Over-Linie)"]
    out += one("Liga", lg)
    for tag, tid in (("🏠", home_id), ("✈️", away_id)):
        if tid in teams:
            out += one(f"{tag} {html.escape(team_names.get(tid, '?'))}", teams[tid])
    return out


def _visible(ctx: Context, strategy: Strategy) -> bool:
    if getattr(ctx, "mode", "lights") == "selected":
        return strategy.id in ctx.selected
    return "all" in LIGHTS or ctx.light(strategy)["light"] in LIGHTS


def _grouped(picks: list[tuple[StrategyPick, Strategy]]) -> list[tuple[Strategy, list[tuple[Strategy, list[str]]]]]:
    """Strategien eines Spiels: Varianten unter ihrer Hauptstrategie."""
    from .families import coverage, grouped
    by_id = {s.id: s for _, s in picks}
    ids = sorted(by_id)
    return [(by_id[h], [(by_id[v], extra) for v, extra in variants]) for h, variants in grouped(ids, coverage([by_id[i] for i in ids]))]


def pick_message(ctx: Context, game: Game, picks: list[tuple[StrategyPick, Strategy]]) -> str:
    h, a = html.escape(game.home_team.name), html.escape(game.away_team.name)
    lines = [f"🔔 <b>Neuer Tipp</b> · {html.escape(_league(game))}", f"<b>{h} – {a}</b>", f"🕓 {_when(game)}", ""]
    bets = sorted({(p.market, p.line, p.odds) for p, _ in picks}, key=lambda x: str(x))
    for market, line, odds in bets:
        lines.append(f"🎯 <b>{_bet_text(market, line, odds)}</b>")
    def rating(s: Strategy) -> str:
        lt = ctx.light(s)
        roi = f"{'+' if (lt['roi'] or 0) >= 0 else ''}{_num((lt['roi'] or 0) * 100)} %" if lt["roi"] is not None else "–"
        return f"({LIGHT.get(lt['light'], '')} {roi}, {lt['bets']} W.)"
    from .families import extra_text
    groups = _grouped(picks)
    count = sum(len(v) for _, v in groups)
    lines.append(f"📋 Strategien ({len(groups)}{f' + {count} ' + ('Variante' if count == 1 else 'Varianten') if count else ''}):")
    for s, variants in groups:
        lines.append(f" • #{s.id} {html.escape(s.name)} {rating(s)}")
        for v, extra in variants:
            lines.append(f"    ↳ auch #{v.id}: {html.escape(extra_text(extra))} {rating(v)}")
    fc = ctx.forecast(game, {p.market for p, _ in picks})
    if fc:
        lines.append(f"📊 Prognose: {fc}")
    lines += ctx.streak_block(game)
    lines += ["", f"🔗 {_link(game)}"]
    return "\n".join(lines)


def daily_message(items: list[tuple[Game, list[tuple[StrategyPick, Strategy]]]], day: datetime) -> str:
    lines = [f"📅 <b>Tipps heute</b> · {WEEKDAY[day.weekday()]} {day:%d.%m.} ({len(items)})", ""]
    for game, picks in sorted(items, key=lambda x: x[0].start_moscow):
        bets = ", ".join(sorted({_bet_text(p.market, p.line, p.odds) for p, _ in picks}))
        ids = ", ".join(f"#{s.id}" + (f" (auch {', '.join(f'#{v.id}' for v, _ in variants)})" if variants else "")
                        for s, variants in _grouped(picks))
        lines.append(f"{kickoff_swiss(game):%H:%M} <b>{html.escape(game.home_team.name)} – {html.escape(game.away_team.name)}</b>")
        lines.append(f'   {bets} · {ids} · <a href="{bahigo_url(game)}">Bahigo</a>')
    lines += ["", f'🔗 <a href="{APP_URL}/">Prognosen öffnen</a>']
    return "\n".join(lines)


def missing_message(games: list[Game]) -> str:
    """Kommende Spiele ohne Over-Linie: bitte von Hand eintragen."""
    lines = [f"✏️ <b>Over-Linie fehlt</b> ({len(games)})", "OddsPapi hat bisher keine Linie geliefert – bitte von Hand eintragen:", ""]
    for g in games:
        lines.append(f"{_when(g)} <b>{html.escape(g.home_team.name)} – {html.escape(g.away_team.name)}</b>")
        lines.append(f'   {html.escape(_league(g))} · <a href="{bahigo_url(g)}">Bahigo</a>')
    lines += ["", f'🔗 <a href="{APP_URL}/linien">Linie eintragen</a>']
    return "\n".join(lines)


def result_message(game: Game, picks: list[tuple[StrategyPick, Strategy]]) -> str:
    from .verify import settle_pick
    total = (game.home_score or 0) + (game.away_score or 0)
    rows, profit_sum = [], 0.0
    for market, line, odds in sorted({(p.market, p.line, p.odds) for p, _ in picks}, key=lambda x: str(x)):
        pick = next(p for p, _ in picks if (p.market, p.line, p.odds) == (market, line, odds))
        result, profit = settle_pick(pick, game)
        profit_sum += profit
        icon = {"win": "✅", "loss": "❌", "push": "↩️"}.get(result, "❔")
        rows.append(f"{icon} {_bet_text(market, line, odds)} · {'+' if profit >= 0 else ''}{_num(profit, 2)}")
    icons = {r.split(" ", 1)[0] for r in rows}
    if icons == {"✅"}:
        head = "✅ <b>Gewonnen</b>"
    elif icons == {"❌"}:
        head = "❌ <b>Verloren</b>"
    elif icons == {"↩️"}:
        head = "↩️ <b>Zurück</b>"
    else:  # mehrere Märkte mit unterschiedlichem Ausgang
        head = f"{'🟢' if profit_sum > 0 else '🔴' if profit_sum < 0 else '⚪'} <b>Teils gewonnen ({'+' if profit_sum >= 0 else ''}{_num(profit_sum, 2)})</b>"
    lines = [f"{head} · {html.escape(game.home_team.name)} – {html.escape(game.away_team.name)} "
             f"<b>{game.home_score}:{game.away_score}</b>", f"{total} Tore · {html.escape(_league(game))}", *rows, f"🔗 {_link(game)}"]
    return "\n".join(lines)


# ---------- Ablauf ----------

def _sent(session: Session, key: str) -> bool:
    return session.get(Notification, key) is not None


def _mark(session: Session, key: str) -> None:
    session.add(Notification(key=key, sent_at=datetime.utcnow()))
    session.commit()


def notify(session: Session, now_utc: datetime | None = None, sender=None) -> dict:
    """Neue Tipps, Übersicht am Morgen und Ergebnisse verschicken. ``sender(text)`` ersetzt den Versand (Tests)."""
    if sender is None:
        if not configured(session):
            return {"skipped": "nicht eingerichtet"}
        sender = lambda text: send(session, text)  # noqa: E731
    now_utc = now_utc or datetime.utcnow()
    now_msk = now_utc + timedelta(hours=3)
    rows = session.execute(select(StrategyPick, Strategy, Game).join(Strategy, StrategyPick.strategy_id == Strategy.id)
                           .join(Game, StrategyPick.game_id == Game.id)
                           .where(Game.start_moscow > now_msk - timedelta(days=3))).unique().all()
    ctx = Context(session)
    by_game: dict[int, list] = defaultdict(list)
    games: dict[int, Game] = {}
    for pick, strat, game in rows:
        if _visible(ctx, strat):
            by_game[game.id].append((pick, strat))
            games[game.id] = game
    sent = {"picks": 0, "daily": 0, "results": 0}
    # 1. Neue Tipps auf kommende Spiele
    for gid, picks in by_game.items():
        g = games[gid]
        key = f"pick:{gid}"
        if not g.finished and g.start_moscow > now_msk and not _sent(session, key):
            sender(pick_message(ctx, g, picks))
            _mark(session, key)
            sent["picks"] += 1
    # 2. Übersicht am Morgen (Schweizer Zeit)
    local = swiss_time(now_utc)
    day_key = f"daily:{local:%Y-%m-%d}"
    if local.hour >= DAILY_HOUR and not _sent(session, day_key):
        today = [(games[gid], picks) for gid, picks in by_game.items()
                 if kickoff_swiss(games[gid]).date() == local.date() and not games[gid].finished]
        if today:
            sender(daily_message(today, local))
            sent["daily"] = 1
        _mark(session, day_key)  # auch ohne Tipps: der Tag ist erledigt
    # 2b. Serien-Alarm am Morgen: Spiele heute, bei denen ein Team über Median/Rekord seiner Serien liegt
    alarm_key = f"alarm:{local:%Y-%m-%d}"
    if ALARMS and local.hour >= DAILY_HOUR and not _sent(session, alarm_key):
        items = []
        for g in ctx.upcoming():
            if kickoff_swiss(g).date() == local.date() and g.start_moscow > now_msk:
                found = [(t, a) for t, a in ctx.game_alarms(g) if a["level"] in ALARMS]
                if found:
                    items.append((g, found))
        if items:
            sender(alarm_message(items, local))
            sent["alarms"] = len(items)
        _mark(session, alarm_key)
    # 2c. Am Morgen: Spiele bis Ende morgen ohne Over-Linie (Korea spielt vor 8 Uhr, darum schon am Vortag)
    missing_key = f"missing:{local:%Y-%m-%d}"
    if local.hour >= DAILY_HOUR and not _sent(session, missing_key):
        from . import missing_lines
        end = local.date() + timedelta(days=1)
        games_missing = [g for g in missing_lines.upcoming(session, now_msk) if kickoff_swiss(g).date() <= end]
        if games_missing:
            sender(missing_message(games_missing))
            sent["missing"] = len(games_missing)
        _mark(session, missing_key)
    # 3. Ergebnisse – nur für Spiele, zu denen ein Tipp verschickt wurde
    for gid, picks in by_game.items():
        g = games[gid]
        key = f"result:{gid}"
        if g.finished and g.home_score is not None and _sent(session, f"pick:{gid}") and not _sent(session, key):
            sender(result_message(g, picks))
            _mark(session, key)
            sent["results"] += 1
    return sent


def sample_message(session: Session) -> str | None:
    """Nachricht zum nächsten anstehenden Tipp, ohne Vermerk – für den Test-Knopf."""
    now_msk = datetime.utcnow() + timedelta(hours=3)
    rows = session.execute(select(StrategyPick, Strategy, Game).join(Strategy, StrategyPick.strategy_id == Strategy.id)
                           .join(Game, StrategyPick.game_id == Game.id)
                           .where(Game.start_moscow > now_msk, Game.finished.is_(False))
                           .order_by(Game.start_moscow)).unique().all()
    if not rows:
        return None
    ctx = Context(session)
    first = rows[0][2]
    picks = [(p, s) for p, s, g in rows if g.id == first.id and _visible(ctx, s)] or [(p, s) for p, s, g in rows if g.id == first.id]
    return "🧪 <i>Test – so sieht ein Tipp aus:</i>\n\n" + pick_message(ctx, first, picks)


def run(session: Session) -> None:
    """Nach jedem Verifikator-Lauf; Fehler landen nur im Log."""
    try:
        res = notify(session)
        STATUS.update(last_run=datetime.utcnow().isoformat(), message=str(res))
    except Exception as ex:
        log.exception("Telegram-Benachrichtigung fehlgeschlagen")
        STATUS.update(last_run=datetime.utcnow().isoformat(), message=f"Fehler: {ex}")
