"""Echte Runden (Spieltage) aus der HandballAPI für Ligen, deren Quelle keine Runde liefert (Korea-Altsaisons, Russland).

Die API liefert die beendeten Spiele einer Saison seitenweise (30 je Seite, neueste zuerst), jedes mit
``roundInfo.round``. Jede Seite kostet eine Abfrage vom knappen Monatskontingent – deshalb:
* Seiten abgeschlossener Saisons werden unter data/handballapi/rounds_<turnier>_<saison>_<seite>.json
  gespeichert und nie zweimal geholt;
* es wird nur geblättert, solange noch Spiele ohne Runde übrig sind;
* unter ``reserve`` verbleibenden Abfragen wird abgebrochen.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Competition, Game
from .sources.handballapi import MOSCOW, similarity

MAX_PAGES = 12


def _score(e: dict, side: str) -> int | None:
    return (e.get(f"{side}Score") or {}).get("current")


def match_rounds(games: list[Game], events: list[dict]) -> dict[int, int]:
    """Ordnet beendeten Spielen die Runde des passenden API-Spiels zu.

    Passend heißt: Anpfiff ±6 h, gleiches Ergebnis (auch mit vertauschtem Heim/Gast) und die ähnlichsten Teamnamen.
    Playoff-Spiele (``roundInfo`` mit Name, z. B. „Final“) bekommen keine Runde."""
    cands = []
    for e in events:
        info = e.get("roundInfo") or {}
        if not info.get("round") or info.get("name") or _score(e, "home") is None:
            continue
        cands.append((datetime.fromtimestamp(e["startTimestamp"], tz=timezone.utc), e, int(info["round"])))
    out, used = {}, set()
    for g in games:
        if not g.finished or g.home_score is None:
            continue
        start = g.start_moscow.replace(tzinfo=MOSCOW).astimezone(timezone.utc)
        names_h = [n for n in (g.home_team.handballapi_name, g.home_team.name_en, g.home_team.name) if n]
        names_a = [n for n in (g.away_team.handballapi_name, g.away_team.name_en, g.away_team.name) if n]
        best, best_score = None, 0.0
        for ts, e, rnd in cands:
            if e["id"] in used or abs(ts - start) > timedelta(hours=6):
                continue
            hs, as_ = _score(e, "home"), _score(e, "away")
            h_ev, a_ev = e["homeTeam"]["name"], e["awayTeam"]["name"]
            sides = ([(h_ev, a_ev)] if (hs, as_) == (g.home_score, g.away_score) else []) \
                + ([(a_ev, h_ev)] if (as_, hs) == (g.home_score, g.away_score) else [])
            if not sides:
                continue
            score = max((max(similarity(n, h) for n in names_h) + max(similarity(n, a) for n in names_a)) / 2
                        for h, a in sides)
            if score > best_score:
                best, best_score = (e, rnd), score
        if best and best_score >= 0.3:
            used.add(best[0]["id"])
            out[g.id] = best[1]
    return out


def fetch_rounds(session: Session, comp: Competition, client, cache_dir: Path, reserve: int = 10,
                 finished_season: bool = True) -> dict:
    """Holt Seiten bis alle beendeten Spiele des Wettbewerbs eine Runde haben (oder die Seiten enden)."""
    tid, sid = comp.handballapi_tournament_id, comp.handballapi_season_id
    if not tid or not sid:
        return {"error": "Turnier-/Saison-ID der HandballAPI fehlt"}
    games = session.scalars(select(Game).where(Game.competition_id == comp.id, Game.finished.is_(True))).unique().all()
    missing = [g for g in games if g.round_no is None]
    events: dict[int, dict] = {}
    report = {"games": len(games), "missing_before": len(missing), "pages": 0, "calls": 0, "set": 0}
    cache_dir.mkdir(parents=True, exist_ok=True)
    found: dict[int, int] = {}
    for page in range(MAX_PAGES):
        if not missing:
            break
        f = cache_dir / f"rounds_{tid}_{sid}_{page}.json"
        # Laufende Saison: Seite 0 (die neuesten Spiele) wird neu geholt, ältere Seiten stammen aus dem Speicher
        if f.exists() and (finished_season or page > 0):
            data = json.loads(f.read_text(encoding="utf-8"))
        else:
            if client.remaining is not None and client.remaining <= reserve:
                report["stopped"] = f"Kontingent: nur noch {client.remaining} Abfragen"
                break
            data = client._get(f"unique-tournament/{tid}/season/{sid}/matches/last/{page}") or {}
            report["calls"] += 1
            f.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        report["pages"] += 1
        events.update({e["id"]: e for e in data.get("events", [])})
        found.update(match_rounds([g for g in missing if g.id not in found], list(events.values())))
        if not data.get("hasNextPage") or len(found) == len(missing):
            break
    # Russland: die API gibt jedem Spiel „Runde 1“ – das ist keine Spieltag-Angabe und wird nicht gespeichert
    if len(found) >= 10 and len(set(found.values())) == 1:
        report["error"] = "API liefert keine Spieltage (alle Spiele Runde 1)"
        found = {}
    for g in missing:
        if g.id in found:
            g.round_no = found[g.id]
    report["set"] = len(found)
    missing = [g for g in missing if g.round_no is None]
    session.commit()
    report["missing_after"] = len(missing)
    report["remaining"] = client.remaining
    return report
