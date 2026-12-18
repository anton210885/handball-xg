"""koreahandball.com: Spielplan und Würfe aus dem Spielverlauf (echte Seiten aus 24/25)."""
from collections import Counter
from datetime import datetime
from pathlib import Path

from app.korea_import import TEAM_NAMES, season_label
from app.sources import koreahandball as kh

FIX = Path(__file__).parent / "fixtures"


def test_schedule_2024():
    games = kh.parse_schedule((FIX / "korea_schedule_2024.html").read_text(encoding="utf-8"))
    assert Counter(g.gender for g in games) == {"women": 84, "men": 75}
    first = games[0]
    # 10.11.2024 13:00 in Korea = 07:00 Moskauer Zeit
    assert (first.match_seq, first.start_moscow) == (2138, datetime(2024, 11, 10, 7, 0))
    assert (first.home, first.home_score, first.away_score, first.away) == ("두산", 30, 25, "하남시청")
    assert all(g.home in TEAM_NAMES[g.gender] and g.away in TEAM_NAMES[g.gender] for g in games)


def test_match_shots_match_official_zone_totals():
    match = kh.parse_match((FIX / "korea_match_2200.html").read_text(encoding="utf-8"), 2200)
    assert kh.validate(match) == []
    goals = Counter(s.is_home for s in match.shots if s.outcome == "goal")
    assert (goals[True], goals[False]) == (29, 27)
    assert {s.zone for s in match.shots} <= {"line", "wing", "long", "7m", "fastbreak", "breakthrough", "empty_goal"}
    assert all(s.attack_type == "fastbreak" for s in match.shots if s.zone == "fastbreak")
    assert any(s.assisted for s in match.shots)
    assert sum(1 for s in match.shots if s.outcome in ("goal", "save") and s.goalkeeper) >= 0.95 * sum(
        1 for s in match.shots if s.outcome in ("goal", "save"))


def test_validate_reports_differences():
    match = kh.parse_match((FIX / "korea_match_2200.html").read_text(encoding="utf-8"), 2200)
    match.shots.pop()
    assert kh.validate(match)


def test_season_label():
    assert season_label(2024) == "24/25" and season_label(2026) == "26/27"


def test_parse_schedule_with_round_column():
    """Seit 2026 hat der Spielplan eine Spalte „라운드“ zwischen Geschlecht und Paarung."""
    from app.sources import koreahandball as kh
    html = """<table><thead><tr><th>날짜</th><th>시간</th><th>구분</th><th>라운드</th><th>경기</th></tr></thead>
    <tr><td>2026.12.06 (일)</td><td>14:55</td><td>남</td><td>1R</td>
        <td class="game_score"><span class="name">인천도시공사</span><a href="detail.php?match_seq=5509" class="score">
        <span>23</span> : <span>31</span></a><span class="name">SK호크스</span></td></tr>
    <tr><td>17:10</td><td>여</td><td>스플릿 (Split)</td><td>부산시설공단 - : - 삼척시청</td></tr></table>"""
    games = kh.parse_schedule(html)
    assert [(g.match_seq, g.gender, g.home, g.away, g.home_score, g.away_score) for g in games] == [
        (5509, "men", "인천도시공사", "SK호크스", 23, 31), (None, "women", "부산시설공단", "삼척시청", None, None)]
    assert games[0].start_moscow.hour == 8 and games[1].start_moscow.day == 6
