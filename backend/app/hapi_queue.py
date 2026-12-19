"""Tägliche HandballAPI-Warteschlange: lädt für ausgewählte Wettbewerbe nach und nach Spielplan und Spielerstatistik.

Das Gratis-Abo erlaubt 50 Abfragen pro Tag. Jeder Lauf nutzt, was heute noch übrig ist (bis auf ``reserve``),
und macht beim nächsten Lauf – spätestens am nächsten Tag – dort weiter, wo er aufgehört hat:

1. Spielplan: alle beendeten Spiele der Saison seitenweise (30 je Abfrage), danach bei laufenden Saisons
   einmal täglich die neuesten beendeten und die nächsten Spiele.
2. Spielerstatistik (Würfe, Tore, Paraden) je beendetem Spiel, die neuesten zuerst – eine Abfrage pro Spiel.

Jede Antwort wird unter data/handballapi gespeichert und nie zweimal geholt; jede Abfrage steht im
Protokoll ``handballapi_calls``.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import select

from .models import AggregateStat, Competition, Game, HandballApiCall, SourceRecord
from .sources.handballapi import QuotaError, known_remaining, quota_day, save_remaining
from .unified_import import import_event, import_lineups

log = logging.getLogger(__name__)
MAX_SEASON_PAGES = 20
STATUS = {"running": False, "last_run": None, "message": None}
_LOCK = threading.Lock()


class _Stop(Exception):
    pass


def targets(session) -> list[Competition]:
    return list(session.scalars(select(Competition).where(
        Competition.handballapi_auto.is_(True), Competition.handballapi_tournament_id.is_not(None),
        Competition.handballapi_season_id.is_not(None))))


def can_queue(comp: Competition) -> str | None:
    """Grund, warum der Wettbewerb nicht in die Warteschlange darf – sonst None.

    Der Import legt Spiele im kanonischen Wettbewerb (Land|Liga|Geschlecht|Saison) an; ein anderer
    Wettbewerb bekäme sonst eine Doublette."""
    from .unified_import import stable_id
    if not comp.handballapi_tournament_id or not comp.handballapi_season_id:
        return "Turnier- und Saison-ID der HandballAPI fehlen"
    if not (comp.country and comp.league):
        return "Land oder Liga fehlt"
    if stable_id("competition", "canonical", f"{comp.country}|{comp.league}|{comp.gender}|{comp.season}") != comp.id:
        return "Wettbewerb stammt aus einer anderen Quelle – HandballAPI-Spiele würden doppelt angelegt"
    return None


def meta(comp: Competition) -> dict:
    return {"country": comp.country, "league": comp.league, "gender": comp.gender, "season": comp.season,
            "tournament_id": comp.handballapi_tournament_id, "season_id": comp.handballapi_season_id}


def state(session, comp: Competition) -> SourceRecord:
    key = f"hapi:queue:{comp.id}"
    rec = session.get(SourceRecord, key)
    if rec is None:
        rec = SourceRecord(key=key, payload={}, status="queue")
        session.add(rec)
    return rec


def _set_state(rec: SourceRecord, **values):
    rec.payload = {**(rec.payload or {}), **values}  # neues Dict, damit SQLAlchemy die Änderung bemerkt


def is_running_season(session, comp: Competition, now: datetime) -> bool:
    """Laufende Saison: offene Spiele ab vor 14 Tagen oder das letzte beendete liegt keine 14 Tage zurück.

    Ältere Spiele ohne Ergebnis (abgesagt) zählen nicht – sonst würde eine alte Saison täglich Abfragen kosten."""
    games = session.scalars(select(Game).where(Game.competition_id == comp.id)).unique().all()
    if any(not g.finished and g.start_moscow > now - timedelta(days=14) for g in games):
        return True
    last = max((g.start_moscow for g in games if g.finished), default=None)
    return last is None or last > now - timedelta(days=14)


def lineup_queue(session, comp: Competition) -> list[Game]:
    return list(session.scalars(select(Game).where(
        Game.competition_id == comp.id, Game.finished.is_(True), Game.handballapi_event_id.is_not(None),
        Game.stats_imported.is_not(True), Game.shots_imported.is_not(True),
    ).order_by(Game.start_moscow.desc())).unique().all())


def run(session, client=None, reserve: int = 5, cache_dir: Path | None = None, now: datetime | None = None) -> dict:
    """Ein Durchgang. Gibt zurück, was geladen wurde und warum er aufgehört hat."""
    from .config import DATA_DIR
    cache = cache_dir or DATA_DIR / "handballapi"
    cache.mkdir(parents=True, exist_ok=True)
    now = now or datetime.utcnow()
    today = quota_day(now)
    report = {"calls": 0, "events": 0, "lineups": 0, "lineups_empty": 0, "stopped": None}
    comps = targets(session)
    if not comps:
        report["stopped"] = "keine Wettbewerbe in der Warteschlange"
        return report
    left = known_remaining(session, now)
    if left is not None and left <= reserve:
        report["stopped"] = f"Tageskontingent erreicht ({left} übrig) – weiter am nächsten Tag"
        return report

    def call(path: str, kind: str, comp: Competition, game: Game | None = None):
        nonlocal client
        if client is None:
            from .sources.handballapi import HandballApiClient
            client = HandballApiClient()
        rem = client.remaining if client.remaining is not None else known_remaining(session, now)
        if rem is not None and rem <= reserve:
            raise _Stop(f"Tageskontingent erreicht ({rem} übrig) – weiter am nächsten Tag")
        try:
            data = client._get(path) or {}
        except QuotaError:
            save_remaining(session, 0, now, getattr(client, "reset_at", None))
            session.commit()
            raise _Stop("Tageskontingent aufgebraucht (Antwort 429) – weiter am nächsten Tag")
        report["calls"] += 1
        save_remaining(session, client.remaining, now, getattr(client, "reset_at", None))
        entry = HandballApiCall(at=datetime.utcnow(), kind=kind, path=path, competition_id=comp.id,
                                game_id=game.id if game else None)
        session.add(entry)
        return data, entry

    def import_events(events: list[dict], comp: Competition) -> int:
        n = 0
        for e in events:
            if import_event(session, e, meta(comp)):
                n += 1
        report["events"] += n
        return n

    try:
        # 1. Spielplan
        for comp in comps:
            tid, sid = comp.handballapi_tournament_id, comp.handballapi_season_id
            rec = state(session, comp)
            st = rec.payload or {}
            if not st.get("history_done"):
                page = st.get("next_page", 0)
                while page < MAX_SEASON_PAGES:
                    f = cache / f"season_{tid}_{sid}_{page}.json"
                    if f.exists():
                        data = json.loads(f.read_text(encoding="utf-8"))
                    else:
                        data, entry = call(f"unique-tournament/{tid}/season/{sid}/matches/last/{page}", "season", comp)
                        f.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                        entry.result = f"Seite {page + 1}: {len(data.get('events', []))} Spiele"
                    import_events(data.get("events", []), comp)
                    page += 1
                    _set_state(rec, next_page=page)
                    session.commit()
                    if not data.get("hasNextPage") or page >= MAX_SEASON_PAGES:
                        _set_state(rec, history_done=True, last_refresh=None)
                        session.commit()
                        break
            st = rec.payload or {}
            if st.get("history_done") and st.get("last_refresh") != today and is_running_season(session, comp, now):
                # Laufende Saison: die neuesten beendeten und die nächsten Spiele (je eine Abfrage, nicht gespeichert)
                for kind, path in (("season", f"unique-tournament/{tid}/season/{sid}/matches/last/0"),
                                   ("upcoming", f"unique-tournament/{tid}/season/{sid}/matches/next/0")):
                    data, entry = call(path, kind, comp)
                    entry.result = f"{len(data.get('events', []))} Spiele"
                    import_events(data.get("events", []), comp)
                _set_state(rec, last_refresh=today)
                session.commit()

        # 2. Spielerstatistik, die neueste Saison zuerst
        for comp in sorted(comps, key=lambda c: c.season, reverse=True):
            for g in lineup_queue(session, comp):
                f = cache / f"lineups_{g.handballapi_event_id}.json"
                entry = None
                if f.exists():
                    data = json.loads(f.read_text(encoding="utf-8"))
                else:
                    data, entry = call(f"match/{g.handballapi_event_id}/lineups", "lineups", comp, g)
                    f.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                import_lineups(session, g, data)
                h, a = session.get(AggregateStat, (g.id, True)), session.get(AggregateStat, (g.id, False))
                if h and a and h.shots is not None and a.shots is not None:
                    result = f"Würfe {h.shots}:{a.shots}"
                    report["lineups"] += 1
                else:
                    result = "ohne Wurfdaten"
                    report["lineups_empty"] += 1
                if entry:
                    entry.result = result
                session.commit()
    except _Stop as stop:
        report["stopped"] = str(stop)
    session.commit()
    report["remaining"] = known_remaining(session, now)
    return report


def run_in_background(session_factory, reserve: int = 5) -> bool:
    """Für den Knopf „Jetzt laden“: läuft im Hintergrund, danach werden die xG neu berechnet."""
    if not _LOCK.acquire(blocking=False):
        return False

    def work():
        STATUS["running"] = True
        try:
            with session_factory() as s:
                r = run(s, reserve=reserve)
                if r["lineups"]:
                    from . import xg
                    xg.recompute_all(s)
            STATUS["message"] = summary(r)
        except Exception as ex:
            log.exception("HandballAPI-Warteschlange fehlgeschlagen")
            STATUS["message"] = f"Fehler: {ex}"
        finally:
            STATUS.update(running=False, last_run=datetime.utcnow().isoformat())
            _LOCK.release()

    threading.Thread(target=work, daemon=True, name="hapi-queue").start()
    return True


def summary(r: dict) -> str:
    text = f"{r['calls']} Abfragen, {r['lineups']} Spiele mit Würfen"
    if r["lineups_empty"]:
        text += f", {r['lineups_empty']} ohne Wurfdaten"
    if r["stopped"]:
        text += f" – {r['stopped']}"
    return text


def overview(session, days: int = 14) -> dict:
    """Für die Anzeige: Kontingent heute, Fortschritt je Wettbewerb und die zuletzt geladenen Spiele."""
    from sqlalchemy import func
    comps = list(session.scalars(select(Competition).where(Competition.handballapi_tournament_id.is_not(None))))
    rows = []
    for c in comps:
        games = session.scalars(select(Game).where(Game.competition_id == c.id)).unique().all()
        finished = [g for g in games if g.finished]
        agg = session.execute(select(AggregateStat.game_id, AggregateStat.source).where(
            AggregateStat.game_id.in_([g.id for g in finished]), AggregateStat.shots.is_not(None),
            AggregateStat.is_home.is_(True))).all()
        with_agg = {gid for gid, _ in agg}
        from_api = {gid for gid, src in agg if src == "handballapi"}
        st = (session.get(SourceRecord, f"hapi:queue:{c.id}") or SourceRecord(payload={})).payload or {}
        rows.append({
            "id": c.id, "name": c.name, "country": c.country, "league": c.league, "gender": c.gender, "season": c.season,
            "tournament_id": c.handballapi_tournament_id, "season_id": c.handballapi_season_id, "auto": bool(c.handballapi_auto),
            "games": len(games), "finished": len(finished),
            "with_shots": sum(1 for g in finished if g.shots_imported or g.id in with_agg),
            "from_api": len(from_api), "open": len(lineup_queue(session, c)),
            "schedule_done": bool(st.get("history_done")), "pages": st.get("next_page", 0), "last_refresh": st.get("last_refresh"),
        })
    rows.sort(key=lambda r: (not r["auto"], r["country"] or "", r["league"] or "", r["gender"], r["season"]))
    since = datetime.utcnow() - timedelta(days=days)
    per_day = session.execute(select(func.date(HandballApiCall.at), HandballApiCall.kind, func.count())
                              .where(HandballApiCall.at >= since).group_by(func.date(HandballApiCall.at), HandballApiCall.kind)).all()
    by_day: dict[str, dict] = {}
    for day, kind, n in per_day:
        by_day.setdefault(str(day), {"day": str(day), "season": 0, "upcoming": 0, "lineups": 0})[kind] = n
    recent = []
    calls = session.scalars(select(HandballApiCall).order_by(HandballApiCall.id.desc()).limit(60)).all()
    comp_names = {c.id: c for c in comps}
    for e in calls:
        g = session.get(Game, e.game_id) if e.game_id else None
        c = comp_names.get(e.competition_id)
        recent.append({
            "at": e.at.isoformat(), "kind": e.kind, "result": e.result, "game_id": e.game_id,
            "competition": f"{c.league} {'Frauen' if c.gender == 'women' else 'Männer'} {c.season}" if c else None,
            "match": f"{g.home_team.name} – {g.away_team.name}" if g else None,
            "score": f"{g.home_score}:{g.away_score}" if g and g.home_score is not None else None,
            "date": g.start_moscow.isoformat() if g else None,
        })
    return {"day": quota_day(), "remaining": known_remaining(session), "limit": 50, "status": STATUS,
            "competitions": rows, "per_day": sorted(by_day.values(), key=lambda d: d["day"], reverse=True), "recent": recent}
