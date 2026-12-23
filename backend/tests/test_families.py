from types import SimpleNamespace as NS

from app.families import families, relation_of


def S(sid, *formulas, market="home", archived=False, min_games=0, **kw):
    return NS(id=sid, market=market, rules=[{"formula": f} for f in formulas], min_games=min_games, archived=archived,
              min_odds=kw.get("min_odds"), max_odds=kw.get("max_odds"))


def test_second_metric_is_a_variant_of_the_main_strategy():
    main = S(1, "home >= 1.1", "home <= 1.3", "pred_margin_gk >= 4.53")
    a = S(2, "home >= 1.1", "home <= 1.3", "pred_margin_gk >= 4.53", "home_rest_days >= 4")
    b = S(3, "pred_margin_gk >= 4.53", "home <= 1.3", "home >= 1.1", "home_rest_days >= 4", "away_avg_goals <= 30")
    other = S(4, "home >= 1.1", "home <= 1.3", "pred_margin_gk >= 4.53", "tour >= 5", market="away")
    f = families([main, a, b, other])
    assert f[1]["parent"] is None and f[4]["parent"] is None
    assert (f[2]["parent"], f[2]["extra"]) == (1, ["home_rest_days >= 4"])
    assert (f[3]["parent"], f[3]["extra"]) == (2, ["away_avg_goals <= 30"])  # nächste, nicht die oberste


def test_stricter_value_and_other_name_of_the_same_metric():
    main = S(1, "pred_margin_gk >= 4.53")
    f = families([main, S(2, "difference_expGoals_with_GK_power >= 5"), S(3, "pred_margin_gk >= 4"),
                  S(4, "difference_expGoals_with_GK_power >= 4.53")])
    assert f[2]["parent"] == 1 and f[2]["extra"] == ["difference_expGoals_with_GK_power >= 5"]
    assert f[3]["parent"] is None and f[1]["parent"] == 3  # ≥ 4 ist die weitere Bedingung
    assert f[1]["same"] == [4] and f[4]["same"] == [1]


def test_sum_formulas_against_the_line():
    wide = S(1, "(homeExpGoal_with_GK_power + awayExpGoal_with_GK_power) - 1 > over", market="over")
    tight = S(2, "homeExpGoal_with_GK_power + awayExpGoal_with_GK_power - 3 > over_line", market="over")
    named = S(3, "pred_total_gk_minus_line >= 2", market="over")
    f = families([wide, tight, named])
    assert f[2]["parent"] == 3 and f[3]["parent"] == 1 and f[1]["parent"] is None


def test_sets_games_and_odds_fields():
    main = S(1, "league == 'A' or league == 'B'", min_games=3)
    f = families([main, S(2, "league == 'A'", "home_games >= 5", "home_games <= 99", "away_games >= 5"),
                  S(3, "league == 'C'", min_games=5), S(4, "league == 'B' or league == 'A'", min_games=3, min_odds=1.5)])
    assert f[2]["parent"] == 1 and "home_games <= 99" not in f[2]["extra"]
    assert f[3]["parent"] is None
    assert f[4]["extra"] == ["home >= 1.5"]


def test_active_only_under_active_and_empty_strategy_is_no_parent():
    f = families([S(1, "tour >= 5", archived=True), S(2, "tour >= 5", "pred_margin >= 2"), S(3), S(4, "tour >= 6", archived=True)])
    assert f[2]["parent"] is None and f[4]["parent"] == 1


def test_draft_relation_and_unreadable_formula():
    main = S(1, "pred_margin >= 2")
    assert relation_of(S(None, "pred_margin >= 2", "tour >= 5"), [main])["parent"] == 1
    assert relation_of(S(None, "pred_margin >="), [main]) is None
    assert relation_of(S(None, "pred_margin >= 2", "tour >= 5"), [main], exclude=1)["parent"] is None


def test_tips_on_one_game_are_grouped_under_the_main_strategy():
    from app.families import coverage, grouped
    main, a, b, twin, other = (S(4, "pred_margin >= 2"), S(1, "pred_margin >= 2", "tour >= 5"), S(9, "pred_margin >= 2", "tour >= 6", "over >= 57"),
                               S(12, "tour >= 5", "pred_margin >= 2"), S(7, "away_avg_goals <= 30"))
    cover = coverage([main, a, b, twin, other])
    assert grouped([1, 4, 7, 9, 12], cover) == [(4, [(1, ["tour >= 5"]), (9, ["tour >= 6", "over >= 57"]), (12, ["tour >= 5"])]), (7, [])]
    # Hauptstrategie nicht dabei (z. B. ausgeblendet): die nächste sichtbare übernimmt, gleiche zählt als eine
    assert grouped([1, 9, 12], cover) == [(1, [(9, ["tour >= 6", "over >= 57"]), (12, [])])]
    assert grouped([9], cover) == [(9, [])]


def test_readable_conditions():
    from app.families import extra_text, readable
    assert readable("over>=57") == "Over-Linie ≥ 57" and readable('sex =="men"') == "nur Männer"
    assert readable("(Home_avgXG + Away_avgXG) +7 >over") == "(Home_avgXG + Away_avgXG) +7 > over"
    assert extra_text(["over >= 57", "tour >= 5.5", "home <= 2"]) == "+ Over-Linie ≥ 57 und Spieltag ≥ 5,5 (+1 weitere)"
    assert extra_text([]) == "gleiche Bedingungen"
