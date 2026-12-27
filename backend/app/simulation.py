"""Over/Under-Simulation: Was kommt nach n× Over bzw. Under wirklich, und was kostet es, Verluste mit höheren
Einsätzen zurückzuholen (Start immer 1 Einheit)?

Gezählt wird nur, was vor dem Anpfiff schon feststand – parallel laufende Spiele kennen einander nicht.
Eine Serie endet mit einem Push, wie im Serien-Tab."""
from __future__ import annotations

from collections import defaultdict
from datetime import timedelta
from math import sqrt

from .config import DEFAULT_ODDS
from .pregame import league_label
from .streaks import outcome

GAME = timedelta(hours=2)  # so lange nach Anpfiff steht das Ergebnis fest
MAX_LEN = 5                # ab hier werden Serien zusammengefasst


def real_odds(f: dict) -> tuple[float | None, float | None]:
    """Quoten für Over und Under; stehen beide auf 1,80, ist das nur der Platzhalter aus der alten Auswertung."""
    over, under = f.get("odds_over"), f.get("odds_under")
    if over == under == DEFAULT_ODDS:
        return None, None
    return tuple(x if x and x > 1.01 else None for x in (over, under))


def sequences(rows, league=None, gender=None, season=None, team_id=None) -> list[list[dict]]:
    """Je Liga (mit Geschlecht) die gewerteten Spiele in zeitlicher Folge."""
    out = defaultdict(list)
    for r in rows:
        g, f = r["game"], r["features"]
        o = outcome(g, f)
        if o is None or g.competition is None:
            continue
        key = (league_label(g.competition), g.competition.gender)
        if (league and key[0] != league) or (gender and key[1] != gender) or (season and g.competition.season != season):
            continue
        if team_id is not None and team_id not in (g.home_team_id, g.away_team_id):
            continue
        over, under = real_odds(f)
        out[key].append({"start": g.start_moscow, "id": g.id, "o": o, "O": over, "U": under})
    return [sorted(v, key=lambda x: (x["start"], x["id"])) for v in out.values()]


def with_streaks(games: list[dict]):
    """Jedes Spiel mit der Serie (Art, Länge), die vor seinem Anpfiff feststand; zuletzt (None, Serie nach allen Spielen)."""
    kind, length, known = None, 0, 0
    for g in [*games, None]:
        while known < len(games) and (g is None or games[known]["start"] + GAME <= g["start"]):
            o = games[known]["o"]
            known += 1
            if o == "P":
                kind, length = None, 0
            else:
                kind, length = o, length + 1 if o == kind else 1
        yield g, kind, length


def share(over: int, under: int) -> dict:
    """Over-Anteil mit 95-%-Zufallsbereich (Wilson)."""
    n = over + under
    if not n:
        return {"games": 0, "over": 0, "under": 0, "p_over": None, "low": None, "high": None}
    p, z = over / n, 1.96
    mid, half, d = p + z * z / (2 * n), z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)), 1 + z * z / n
    return {"games": n, "over": over, "under": under, "p_over": p, "low": (mid - half) / d, "high": (mid + half) / d}


def next_after(seqs: list[list[dict]]) -> dict:
    """Wie oft kam Over bzw. Under direkt nach n× Over / n× Under?"""
    count = defaultdict(lambda: {"O": 0, "U": 0, "P": 0})
    total = {"O": 0, "U": 0, "P": 0}
    current = None
    for games in seqs:
        for g, kind, length in with_streaks(games):
            if g is None:
                current = {"kind": kind, "length": length}
                continue
            total[g["o"]] += 1
            if kind:
                count[kind, min(length, MAX_LEN)][g["o"]] += 1
    rows = [{"kind": k, "length": n, **share(count[k, n]["O"], count[k, n]["U"])}
            for k in ("O", "U") for n in range(1, MAX_LEN + 1) if (k, n) in count]
    return {"total": {**share(total["O"], total["U"]), "push": total["P"]}, "rows": rows, "max": MAX_LEN,
            "current": current if len(seqs) == 1 else None}


def next_stake(lost: float, odds: float, full: bool) -> float:
    """Einsatz, der nach dem Verlust `lost` alles zurückholt; full: dazu der Gewinn, den 1 Einheit gebracht hätte."""
    return 1.0 if lost <= 0 else lost / (odds - 1) + (1.0 if full else 0.0)


def plan(odds: float, p: float | None, steps: int, full: bool) -> dict:
    """Einsatzleiter bei fester Quote und die Rechnung dazu (p = Trefferchance je Wette)."""
    rows, lost, reach, expected, turnover = [], 0.0, 1.0, 0.0, 0.0
    q = None if p is None else 1 - p
    for n in range(1, steps + 1):
        stake = next_stake(lost, odds, full)
        win = stake * (odds - 1) - lost
        lost += stake
        row = {"step": n, "stake": stake, "total": lost, "profit": win, "p_reach": None, "p_won": None}
        if q is not None:
            expected += reach * p * win
            turnover += reach * stake
            row["p_reach"] = reach  # Chance, dass man diese Stufe überhaupt braucht
            reach *= q
            row["p_won"] = 1 - reach
        rows.append(row)
    out = {"rows": rows, "loss": lost, "odds": odds, "p": p, "break_even": 1 / odds, "p_bust": None, "expected": None, "roi": None, "bust_100": None}
    if q is not None:
        expected -= reach * lost
        out.update(p_bust=reach, expected=expected, roi=expected / turnover, bust_100=1 - (1 - reach) ** 100)
    return out


def replay(seqs: list[list[dict]], side: str, wait_kind: str | None, wait: int, steps: int, full: bool, odds: float) -> dict:
    """Die Einsatzleiter auf den echten Spielen: nach Verlust das nächste Spiel, das erst nach dem Ergebnis beginnt."""
    bets, series_won, busts, open_loss = [], 0, 0, 0.0
    for games in seqs:
        lost, step, free = 0.0, 0, None
        for g, kind, length in with_streaks(games):
            if g is None or (free and g["start"] < free):
                continue
            if step == 0 and wait and not (kind == wait_kind and length >= wait):
                continue
            quote = g[side] or odds
            stake = next_stake(lost, quote, full)
            free = g["start"] + GAME
            if g["o"] == "P":
                res = 0.0
            elif g["o"] == side:
                res = stake * (quote - 1)
                series_won, lost, step = series_won + 1, 0.0, 0
            else:
                res = -stake
                lost, step = lost + stake, step + 1
                if step == steps:
                    busts, lost, step = busts + 1, 0.0, 0
            bets.append((g["start"], g["id"], stake, res, res / stake, bool(g[side])))
        open_loss += lost
    bets.sort(key=lambda b: b[:2])

    def result(profits, stakes):
        total = peak = drop = 0.0
        for x in profits:
            total += x
            peak = max(peak, total)
            drop = max(drop, peak - total)
        staked = sum(stakes)
        return {"profit": total, "staked": staked, "roi": total / staked if staked else None, "max_drop": drop, "max_stake": max(stakes, default=0)}
    return {"bets": len(bets), "real_odds": sum(b[5] for b in bets), "won": series_won, "busts": busts, "open_loss": open_loss,
            "ladder": result([b[3] for b in bets], [b[2] for b in bets]),
            "flat": result([b[4] for b in bets], [1.0] * len(bets))}


def simulate(rows, league=None, gender=None, season=None, team_id=None, side="O", wait_kind="O", wait=1, steps=5, full=True, odds=None) -> dict:
    seqs = sequences(rows, league, gender, season, team_id)
    real = [g[side] for s in seqs for g in s if g[side]]
    avg = sum(real) / len(real) if real else None
    odds = odds or avg or DEFAULT_ODDS
    after = next_after(seqs)
    over = after["total"]["p_over"]
    p = None if over is None else over if side == "O" else 1 - over
    return {"after": after, "avg_odds": avg, "odds_games": len(real), "plan": plan(odds, p, steps, full),
            "replay": replay(seqs, side, wait_kind, wait, steps, full, odds)}
