"""Widersprüche zwischen Strategien: Spiele, auf die zwei aktive Strategien Gegensätzliches tippen würden
(z. B. Heimsieg und Auswärtssieg, Over und Under)."""
from __future__ import annotations

from collections import defaultdict
from itertools import combinations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Strategy, Team
from .pregame import league_label

# Märkte, die sich gegenseitig ausschließen – höchstens einer der beiden Tipps kann gewinnen
OPPOSITE = {
    frozenset({"home", "away"}), frozenset({"home", "draw"}), frozenset({"away", "draw"}),
    frozenset({"over", "under"}), frozenset({"hdp_home", "hdp_away"}),
}


def opposite(a: str, b: str) -> bool:
    return frozenset({a, b}) in OPPOSITE


def find(strategies: list, rows: list[dict], light_of, team_names: dict[int, str]) -> dict:
    """``strategies``: aktive Strategien; ``rows`` wie aus ``all_game_features``; ``light_of(strategy)`` → Ampel-Dict.

    Liefert je widersprüchlichem Strategie-Paar die gemeinsamen Spiele (beendet und kommend) und
    wie die beendeten ausgingen, dazu alle kommenden Spiele mit Widerspruch."""
    from . import strategies as st
    matched: dict[int, set[int]] = defaultdict(set)
    by_id = {r["game"].id: r for r in rows}
    for s in strategies:
        for r in rows:
            try:
                if st.strategy_matches(s, r["features"]):
                    matched[s.id].add(r["game"].id)
            except st.FormulaError:
                break

    def info(s):
        return {"id": s.id, "name": s.name, "market": s.market, **light_of(s)}

    def game(gid):
        g = by_id[gid]["game"]
        return {"game_id": gid, "start": g.start_moscow.isoformat(), "home": team_names.get(g.home_team_id, "?"),
                "away": team_names.get(g.away_team_id, "?"), "league": league_label(g.competition) if g.competition else None,
                "finished": bool(g.finished), "home_score": g.home_score, "away_score": g.away_score}

    pairs, upcoming = [], defaultdict(list)
    for a, b in combinations(strategies, 2):
        if not opposite(a.market, b.market):
            continue
        common = matched[a.id] & matched[b.id]
        if not common:
            continue
        finished, open_ = [], []
        a_wins = b_wins = neither = 0
        profit = 0.0
        for gid in common:
            r = by_id[gid]
            g, f = r["game"], r["features"]
            if not g.finished:
                open_.append(gid)
                upcoming[gid].append((a, b))
                continue
            ra, oa = st.settle(a.market, g, f)
            rb, ob = st.settle(b.market, g, f)
            if ra is None or rb is None:
                continue
            finished.append(gid)
            a_wins += ra == "win"
            b_wins += rb == "win"
            neither += ra != "win" and rb != "win"
            sa, sb = a.stake or 1.0, b.stake or 1.0
            profit += (sa * (oa - 1) if ra == "win" else 0 if ra == "push" else -sa)
            profit += (sb * (ob - 1) if rb == "win" else 0 if rb == "push" else -sb)
        recent = sorted(finished, key=lambda gid: by_id[gid]["game"].start_moscow, reverse=True)[:10]
        pairs.append({
            "a": info(a), "b": info(b), "games": len(common), "finished": len(finished), "open": len(open_),
            "a_wins": a_wins, "b_wins": b_wins, "neither": neither, "profit": profit,
            "a_bets": len(matched[a.id]), "b_bets": len(matched[b.id]),
            "upcoming": [game(gid) for gid in sorted(open_, key=lambda gid: by_id[gid]["game"].start_moscow)],
            "recent": [game(gid) for gid in recent],
        })
    pairs.sort(key=lambda p: (-p["open"], -p["games"]))
    up = [{**game(gid), "pairs": [{"a": info(a), "b": info(b)} for a, b in ps]}
          for gid, ps in sorted(upcoming.items(), key=lambda kv: by_id[kv[0]]["game"].start_moscow)]
    return {"strategies": len(strategies), "pairs": pairs, "upcoming": up}


_CACHE: dict = {}


def check(session: Session) -> dict:
    """Prüfung über alle aktiven Strategien – mit Ampel wie im Verifikator bzw. Telegram.

    Zwischengespeichert, solange sich weder Spieldaten noch Strategien ändern (die Rechnung dauert bis zu einer Minute)."""
    import json
    from .features import _fingerprint
    from .telegram import Context
    active = session.scalars(select(Strategy).where(Strategy.archived.isnot(True)).order_by(Strategy.id)).all()
    key = (_fingerprint(session), json.dumps([(s.id, s.name, s.market, s.rules, s.min_games, s.min_odds, s.max_odds, s.stake)
                                              for s in active], sort_keys=True, default=str))
    if _CACHE.get("key") != key:
        ctx = Context(session)
        names = {t.id: t.name for t in session.scalars(select(Team))}
        _CACHE.update(key=key, result=find(active, ctx.rows, ctx.light, names))
    return _CACHE["result"]
