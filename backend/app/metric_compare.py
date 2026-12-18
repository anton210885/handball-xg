"""Metrik-Vergleich für Over/Under je Liga: Welche Metrik trennt die Spiele am besten?

Je Liga (mit Geschlecht) und Metrik: Over auf das obere Drittel bzw. Under auf das untere Drittel der Metrik,
Trefferquote und Rendite – zusätzlich getrennt nach älterer und neuerer Hälfte der Spiele, um Zufallstreffer
zu erkennen (stabil = in beiden Hälften im Plus)."""
from __future__ import annotations

import statistics as st
from collections import defaultdict

from .pregame import league_label
from . import strategies

DEFAULT_METRICS = [
    "fair_total_minus_line",
    "differenceSum_expGoal_to_over",
    "differenceSum_avgXG_to_over",
    "differenceSum_expGoals_with_GK_to_over",
    "differenceSum_expGoals_with_GK_power_to_over",
    "last5_Games_differenceSum_XG_to_over",
    "last5_Games_differenceSum_expGoals_with_GK_to_over",
]
MIN_LEAGUE_GAMES = 60   # weniger Spiele mit Linie: Liga wird nicht ausgewertet
MIN_METRIC_GAMES = 45   # weniger Spiele mit Wert der Metrik: Zelle bleibt leer


def _rank(v: list[float]) -> list[float]:
    order = sorted(range(len(v)), key=v.__getitem__)
    r = [0.0] * len(v)
    i = 0
    while i < len(order):  # gleiche Werte bekommen den mittleren Rang
        j = i
        while j + 1 < len(order) and v[order[j + 1]] == v[order[i]]:
            j += 1
        for k in range(i, j + 1):
            r[order[k]] = (i + j) / 2
        i = j + 1
    return r


def spearman(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 3:
        return None
    rx, ry = _rank(xs), _rank(ys)
    try:
        return st.correlation(rx, ry)
    except st.StatisticsError:
        return None


def _summary(bets: list[tuple[str, float]]) -> dict:
    """bets: (Ergebnis, Gewinn bei Einsatz 1)."""
    n = len(bets)
    wins = sum(r == "win" for r, _ in bets)
    decided = sum(r != "push" for r, _ in bets)
    profit = sum(p for _, p in bets)
    return {"bets": n, "wins": wins, "hit_rate": wins / decided if decided else None,
            "profit": profit, "roi": profit / n if n else None}


def _bet(market: str, game, f: dict) -> tuple[str, float] | None:
    result, odds = strategies.settle(market, game, f)
    if result is None:
        return None
    return result, (odds - 1 if result == "win" else 0.0 if result == "push" else -1.0)


def compare(rows: list[dict], market: str, metrics: list[str], min_games: int = 5) -> dict:
    """``market``: over (oberes Drittel der Metrik) oder under (unteres Drittel)."""
    leagues: dict[tuple[str, str], list] = defaultdict(list)
    for r in rows:
        g, f = r["game"], r["features"]
        if not g.finished or f.get("over_line") is None or g.competition is None:
            continue
        if (f.get("home_games") or 0) < min_games or (f.get("away_games") or 0) < min_games:
            continue
        bet = _bet(market, g, f)
        if bet is None:
            continue
        diff = g.home_score + g.away_score - f["over_line"]
        leagues[(league_label(g.competition), g.competition.gender)].append((g.start_moscow, g.id, diff, bet, f))

    out = []
    for (league, gender), games in leagues.items():
        if len(games) < MIN_LEAGUE_GAMES:
            continue
        games.sort(key=lambda x: (x[0], x[1]))
        half = len(games) // 2
        base = _summary([b for *_, b, _ in games])
        over_share = sum(d > 0 for _, _, d, _, _ in games) / max(1, sum(d != 0 for _, _, d, _, _ in games))
        cells = {}
        for m in metrics:
            vals = [(f[m], d, b, i) for i, (_, _, d, b, f) in enumerate(games) if isinstance(f.get(m), (int, float))]
            if len(vals) < MIN_METRIC_GAMES:
                continue
            srt = sorted(v for v, *_ in vals)
            if market == "over":
                threshold = srt[2 * len(srt) // 3]
                pick = [(b, i) for v, d, b, i in vals if v >= threshold]
            else:
                threshold = srt[max(0, len(srt) // 3 - 1)]
                pick = [(b, i) for v, d, b, i in vals if v <= threshold]
            total = _summary([b for b, _ in pick])
            old = _summary([b for b, i in pick if i < half])
            new = _summary([b for b, i in pick if i >= half])
            cells[m] = {
                **total, "threshold": threshold, "games": len(vals),
                "rho": spearman([v for v, *_ in vals], [d for _, d, *_ in vals]),
                "roi_old": old["roi"], "roi_new": new["roi"], "bets_old": old["bets"], "bets_new": new["bets"],
                "stable": bool(old["bets"] and new["bets"] and old["roi"] > 0 and new["roi"] > 0),
            }
        out.append({"league": league, "gender": gender, "games": len(games), "over_share": over_share,
                    "base": base, "cells": cells})
    out.sort(key=lambda x: -x["games"])
    return {"market": market, "min_games": min_games, "metrics": metrics, "leagues": out}
