"""Haupt- und Unterstrategien: Eine Strategie ist Variante einer anderen, wenn sie denselben Markt hat, alle Bedingungen
der Hauptstrategie erfüllt (gleich oder strenger) und dazu mindestens eine weitere oder strengere Bedingung.

Verglichen wird rechnerisch, nicht als Text: Zahlen-Vergleiche werden zu „Summe + Zahl ≥ 0“ umgeformt, verschiedene
Namen derselben Metrik (odds_home/home, pred_margin_gk/difference_expGoals_with_GK_power …) auf Grundwerte zurückgeführt."""
from __future__ import annotations

import ast
from dataclasses import dataclass
from functools import lru_cache

from .strategies import FormulaError, _compiled

EPS = 1e-9
_GK = "homeExpGoal_with_GK_power {0} awayExpGoal_with_GK_power"
_XG = "home_expGoal {0} away_expGoal"
_L5 = "last5_Games_homeExpGoal_with_GK {0} last5_Games_awayExpGoal_with_GK"
_AVG = "Home_avgXG {0} Away_avgXG"
_AVGK = "homeExpGoal_with_GK {0} awayExpGoal_with_GK"
_MED = "home_Last_5_XG_Median {0} away_Last_5_XG_Median"
# Name → Ausdruck aus Grundwerten (wie in features.py und legacy.py berechnet)
DEFINITIONS = {
    "odds_home": "home", "odds_away": "away", "odds_draw": "Draw", "over_line": "over", "hdp_line": "hdp",
    "home_avg_xg": "Home_avgXG", "away_avg_xg": "Away_avgXG", "home_avg_xga": "Home_avgXGA", "away_avg_xga": "Away_avgXGA",
    "home_last5_xg_median": "home_Last_5_XG_Median", "away_last5_xg_median": "away_Last_5_XG_Median",
    "home_finishing": "home_XGD", "away_finishing": "away_XGD", "home_keeper": "-home_XGAD", "away_keeper": "-away_XGAD",
    "pred_home": "home_expGoal", "pred_away": "away_expGoal",
    "pred_total": _XG.format("+"), "differenceSum_expGoal": _XG.format("+"), "expSumGoal": _XG.format("+"),
    "pred_margin": _XG.format("-"), "difference_expGoal": _XG.format("-"), "pred_margin_plus_hdp": _XG.format("-") + " + hdp",
    "pred_total_minus_line": _XG.format("+") + " - over", "differenceSum_expGoal_to_over": _XG.format("+") + " - over",
    "pred_home_gk": "homeExpGoal_with_GK_power", "pred_away_gk": "awayExpGoal_with_GK_power",
    "pred_total_gk": _GK.format("+"), "Sum_expGoal_with_GK_power": _GK.format("+"),
    "pred_margin_gk": _GK.format("-"), "difference_expGoals_with_GK_power": _GK.format("-"),
    "pred_total_gk_minus_line": _GK.format("+") + " - over", "differenceSum_expGoals_with_GK_power_to_over": _GK.format("+") + " - over",
    "pred_total_gk_last5": _L5.format("+"), "last5_Games_Sum_expGoal_with_GK": _L5.format("+"),
    "last5_Games_difference_expGoals_with_GK": _L5.format("-"),
    "pred_total_gk_last5_minus_line": _L5.format("+") + " - over",
    "last5_Games_differenceSum_expGoals_with_GK_to_over": _L5.format("+") + " - over",
    "difference_avgXG": _AVG.format("-"), "differenceSum_avgXG": _AVG.format("+"), "differenceSum_avgXG_to_over": _AVG.format("+") + " - over",
    "Sum_expGoal_with_GK": _AVGK.format("+"), "difference_expGoals_with_GK": _AVGK.format("-"),
    "differenceSum_expGoals_with_GK_to_over": _AVGK.format("+") + " - over",
    "last5_Games_difference_XG": _MED.format("-"), "last5_Games_Sum_XG": _MED.format("+"),
    "last5_Games_differenceSum_XG_to_over": _MED.format("+") + " - over",
}
# Quote des Wettmarkts als Metrik (für min_odds / max_odds)
MARKET_ODDS = {"home": "home", "away": "away", "draw": "Draw", "over": "odds_over", "under": "odds_under"}


@dataclass(frozen=True)
class Cond:
    kind: str               # „bound“ (Summe + const ≥ 0), „set“ (Name in Werten) oder „text“
    key: object
    const: float = 0.0
    strict: bool = False
    values: frozenset = frozenset()
    text: str = ""

    def implies(self, other: "Cond") -> bool:
        """Ist ``other`` immer erfüllt, wenn diese Bedingung erfüllt ist?"""
        if self.kind != other.kind or self.key != other.key:
            return False
        if self.kind == "bound":
            if abs(self.const - other.const) <= EPS:
                return self.strict or not other.strict
            return self.const < other.const
        return self.values <= other.values if self.kind == "set" else True


def _combine(a: dict, b: dict, factor: float) -> dict:
    out = dict(a)
    for k, v in b.items():
        out[k] = out.get(k, 0.0) + factor * v
    return out


def _linear(node) -> dict:
    """Ausdruck als {Grundwert: Faktor}; die reine Zahl steht unter „“. Nicht lineare Teile zählen als eigener Grundwert."""
    if isinstance(node, ast.Constant):
        return {"": float(node.value)}
    if isinstance(node, ast.Name):
        return _definition(node.id) if node.id in DEFINITIONS else {node.id: 1.0}
    if isinstance(node, ast.UnaryOp):
        return _combine({}, _linear(node.operand), -1.0 if isinstance(node.op, ast.USub) else 1.0)
    if isinstance(node, ast.BinOp):
        left, right = _linear(node.left), _linear(node.right)
        if isinstance(node.op, (ast.Add, ast.Sub)):
            return _combine(left, right, 1.0 if isinstance(node.op, ast.Add) else -1.0)
        if isinstance(node.op, ast.Mult):
            for x, y in ((left, right), (right, left)):
                if set(x) <= {""}:
                    return _combine({}, y, x.get("", 0.0))
        if isinstance(node.op, ast.Div) and set(right) <= {""} and right.get(""):
            return _combine({}, left, 1 / right[""])
    return {ast.unparse(node): 1.0}


@lru_cache(maxsize=None)
def _definition(name: str) -> dict:
    return _linear(ast.parse(DEFINITIONS[name], mode="eval").body)


def _bound(expr: dict, strict: bool, text: str) -> list[Cond]:
    """expr ≥ 0 (strict: > 0), auf den ersten Faktor normiert. Bedingungen, die nichts aussortieren, fallen weg."""
    coefs = sorted((k, v) for k, v in expr.items() if k and abs(v) > EPS)
    if not coefs:
        return []
    scale = abs(coefs[0][1])
    key = tuple((k, round(v / scale, 9)) for k, v in coefs)
    const = expr.get("", 0.0) / scale
    if len(key) == 1:
        name, sign = key[0]
        if name in ("home_games", "away_games") and ((sign < 0 and const >= 99) or (sign > 0 and const >= 0)):
            return []  # „höchstens 99 Spiele“, „mindestens 0 Spiele“
        if name in ("home", "away", "Draw") and sign > 0 and const >= -1.001:
            return []  # „Quote ab 1,00“
    return [Cond("bound", key, const, strict, text=text)]


def _is_text(node) -> bool:
    return isinstance(node, ast.Constant) and isinstance(node.value, str)


def _from_node(node, text: str) -> list[Cond]:
    if isinstance(node, ast.BoolOp) and isinstance(node.op, ast.And):
        return [c for v in node.values for c in _from_node(v, ast.unparse(v))]
    if isinstance(node, ast.BoolOp):  # „league == 'A' or league == 'B'“ als Menge
        parts = [_from_node(v, text) for v in node.values]
        if all(len(p) == 1 and p[0].kind == "set" for p in parts) and len({p[0].key for p in parts}) == 1:
            return [Cond("set", parts[0][0].key, values=frozenset().union(*(p[0].values for p in parts)), text=text)]
        return [Cond("text", ast.unparse(node), text=text)]
    out: list[Cond] = []
    left = node.left
    for op, right in zip(node.ops, node.comparators):
        if _is_text(left) or _is_text(right):
            name, value = (right, left) if _is_text(left) else (left, right)
            if isinstance(op, ast.Eq) and isinstance(name, ast.Name):
                out.append(Cond("set", name.id, values=frozenset({value.value}), text=text))
            else:
                out.append(Cond("text", ast.unparse(node), text=text))
        elif isinstance(op, ast.NotEq):
            out.append(Cond("text", ast.unparse(node), text=text))
        else:
            diff = _combine(_linear(left), _linear(right), -1.0)
            strict = isinstance(op, (ast.Gt, ast.Lt))
            if isinstance(op, (ast.Gt, ast.GtE, ast.Eq)):
                out += _bound(diff, strict, text)
            if isinstance(op, (ast.Lt, ast.LtE, ast.Eq)):
                out += _bound(_combine({}, diff, -1.0), strict, text)
        left = right
    return out


@lru_cache(maxsize=4096)
def _formula_conditions(text: str) -> tuple[Cond, ...]:
    return tuple(_from_node(_compiled(text).body, text.strip()))


def conditions(strategy) -> list[Cond]:
    formulas = [r.get("formula") or f"{r.get('feature')} {r.get('op')} {r.get('value')}" for r in strategy.rules or []]
    if strategy.min_games:
        formulas += [f"home_games >= {strategy.min_games}", f"away_games >= {strategy.min_games}"]
    odds = MARKET_ODDS.get(strategy.market)
    if odds:
        for op, value in ((">=", getattr(strategy, "min_odds", None)), ("<=", getattr(strategy, "max_odds", None))):
            if value is not None:
                formulas.append(f"{odds} {op} {value}")
    return [c for f in formulas for c in _formula_conditions(f)]


def covers(parent: list[Cond], child: list[Cond]) -> bool:
    """Erfüllt jedes Spiel der einen Strategie (child) auch alle Bedingungen der anderen (parent)?"""
    return all(any(c.implies(p) for c in child) for p in parent)


def _safe(strategy) -> list[Cond] | None:
    try:
        return conditions(strategy)
    except (FormulaError, SyntaxError):
        return None


def relation(child: list[Cond], candidates: list[tuple[int, list[Cond]]]) -> dict:
    """Nächste Hauptstrategie, zusätzliche Bedingungen, weitere mögliche Hauptstrategien und gleiche Strategien."""
    same, above = [], []
    for sid, conds in candidates:
        if conds and covers(conds, child):
            (same if covers(child, conds) else above).append((sid, conds))
    # nur die direkten: keine andere liegt zwischen ihr und der Variante
    direct = [(sid, c) for sid, c in above if not any(o is not c and covers(c, o) and not covers(o, c) for _, o in above)]
    direct.sort(key=lambda x: (-len(x[1]), x[0]))
    out = {"parent": None, "extra": [], "also": [sid for sid, _ in direct[1:]], "same": sorted(sid for sid, _ in same)}
    if direct:
        sid, conds = direct[0]
        out.update(parent=sid, extra=list(dict.fromkeys(c.text for c in child if not any(p.implies(c) for p in conds))))
    return out


def families(strategies: list) -> dict[int, dict]:
    """Für jede Strategie ihre Einordnung. Aktive hängen nur an aktiven, archivierte an allen."""
    conds = {s.id: _safe(s) for s in strategies}
    out = {}
    for s in strategies:
        if conds[s.id] is None:
            continue
        candidates = [(o.id, conds[o.id]) for o in strategies
                      if o.id != s.id and o.market == s.market and conds[o.id] and (s.archived or not o.archived)]
        out[s.id] = relation(conds[s.id], candidates)
    return out


def relation_of(draft, strategies: list, exclude: int | None = None) -> dict | None:
    """Einordnung eines Entwurfs unter den aktiven Strategien; None, solange eine Formel nicht lesbar ist."""
    child = _safe(draft)
    if child is None:
        return None
    return relation(child, [(o.id, c) for o in strategies if o.id != exclude and o.market == draft.market and not o.archived and (c := _safe(o))])


def coverage(strategies: list) -> dict[int, list[dict]]:
    """Je Strategie alle anderen aus der Liste, unter die sie gehört, die nächste zuerst: [{id, extra}].
    Von genau gleichen Strategien gilt die mit der kleinsten Nummer als Hauptstrategie (extra leer)."""
    conds = {s.id: _safe(s) for s in strategies}
    out = {}
    for s in strategies:
        child, found = conds[s.id], []
        for o in strategies:
            parent = conds[o.id]
            if o.id == s.id or o.market != s.market or not child or not parent or not covers(parent, child):
                continue
            extra = list(dict.fromkeys(c.text for c in child if not any(p.implies(c) for p in parent)))
            if extra or o.id < s.id:
                found.append((-len(parent), o.id, extra))
        if found:
            out[s.id] = [{"id": sid, "extra": extra} for _, sid, extra in sorted(found, key=lambda x: x[:2])]
    return out


def grouped(ids: list[int], cover: dict[int, list[dict]]) -> list[tuple[int, list[tuple[int, list[str]]]]]:
    """Strategien mit Tipp auf dasselbe Spiel: [(Hauptstrategie, [(Variante, zusätzliche Bedingungen), …]), …].
    Hauptstrategie ist jede, unter deren Oberstrategien keine andere aus der Liste ist."""
    present = set(ids)
    heads = {i: [] for i in ids if not any(c["id"] in present for c in cover.get(i, []))}
    for i in ids:
        if i not in heads:
            c = next(c for c in cover[i] if c["id"] in heads)
            heads[c["id"]].append((i, c["extra"]))
    return list(heads.items())


_SIMPLE = r"\s*([A-Za-z_]\w*)\s*(>=|<=|==|>|<)\s*(-?\d+(?:\.\d+)?)\s*"
_WORDS = {"sex == 'men'": "nur Männer", "sex == 'women'": "nur Frauen", "tour < 40": "ohne KO-Spiele", "tour == 40": "nur KO-Spiele"}
_NAMES = {"home": "Quote Heimsieg", "away": "Quote Auswärtssieg", "Draw": "Quote Unentschieden", "over": "Over-Linie", "hdp": "Handicap", "tour": "Spieltag"}


def readable(formula: str) -> str:
    """„home_rest_days >= 4“ → „Heim: Tage seit dem letzten Spiel ≥ 4“; Formeln mit Rechnung bleiben fast wörtlich."""
    import re
    from .features import FEATURES
    normal = " ".join(re.sub(r"(==|>=|<=|(?<![<>=])[<>](?!=))", r" \1 ", formula).replace('"', "'").split())
    if normal in _WORDS:
        return _WORDS[normal]
    sign = lambda t: t.replace(">=", "≥").replace("<=", "≤").replace("==", "=")  # noqa: E731
    m = re.fullmatch(_SIMPLE, formula)
    if m:
        name, op, value = m.groups()
        return f"{_NAMES.get(name) or FEATURES.get(name, name)} {sign(op)} {value.replace('.', ',')}"
    return sign(normal)


def extra_text(extra: list[str], limit: int = 2) -> str:
    """„+ Bedingung und Bedingung (+1 weitere)“; leer = genau gleiche Bedingungen."""
    if not extra:
        return "gleiche Bedingungen"
    more = len(extra) - limit
    return "+ " + " und ".join(readable(f) for f in extra[:limit]) + (f" (+{more} weitere)" if more > 0 else "")
