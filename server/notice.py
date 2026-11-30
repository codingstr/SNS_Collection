"""공지 그룹: 모든 사용자의 추적 계정에 들어 있는 운영 공지 계정(유튜브·X·인스타 하나씩, 패치 노트 등).

- 지울 수 없고, 그룹은 항상 '공지' 하나입니다(다른 계정은 '공지' 그룹 이름을 쓸 수 없음).
- 보기 방식(nmode): "off" 완전 숨김(수집 안 함) / "new" 새 공지가 있을 때만 홈에 표시(읽으면 숨김) / "always" 상시 표시.
  완전 숨김일 때만 hidden(수집 안 함)이고, 나머지는 수집합니다.
- ntop: 홈 맨 위에 표시.
- 계정은 아직 임시(@SNSCollect_temp)이고, 처음에는 모두 완전 숨김입니다.
"""

NOTICE_GROUP = "공지"
NOTICE_ACCTS = (
    {"id": "youtube:snscollect_temp", "platform": "youtube", "handle": "SNSCollect_temp"},
    {"id": "x:snscollect_temp", "platform": "x", "handle": "SNSCollect_temp"},
    {"id": "instagram:snscollect_temp", "platform": "instagram", "handle": "snscollect_temp"},
)
NOTICE_IDS = frozenset(a["id"] for a in NOTICE_ACCTS)
NOTICE_MODES = ("off", "new", "always")


def notice_default(a: dict) -> dict:
    return {**a, "group": NOTICE_GROUP, "groups": [NOTICE_GROUP], "hidden": True, "nmode": "off"}


def with_notice(lst: list) -> list:
    """공지 계정이 빠져 있으면 맨 앞에 넣습니다(처음에는 완전 숨김)."""
    have = {t.get("id") for t in lst if isinstance(t, dict)}
    add = [notice_default(a) for a in NOTICE_ACCTS if a["id"] not in have]
    return add + list(lst) if add else list(lst)
