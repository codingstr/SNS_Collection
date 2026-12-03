"""공지 그룹: 모든 사용자의 추적 계정에 들어 있는 운영 공지 계정(유튜브·X·인스타 하나씩, 패치 노트 등).

- 지울 수 없고, 그룹은 항상 '공지' 하나입니다(다른 그룹은 '공지' 이름을 쓸 수 없음).
- 보기 방식(nmode)과 맨 위 표시(ntop)는 공지 그룹(groups.py의 id "notice")에 저장합니다.
  "off" 완전 숨김(수집 안 함) / "new" 새 공지가 있을 때만 홈에 표시(읽으면 숨김) / "always" 상시 표시.
- 계정: 유튜브 @SNSCollect_official · X @SNSCofficial · 인스타 @snscollect_official. 처음에는 완전 숨김입니다.
  예전 임시 계정(@SNSCollect_temp)은 OLD_NOTICE_IDS로 남겨 두고, 저장된 목록에서 빼 버립니다(groups.clean_accounts · DB 버전 13).
- 가져올 기간은 1개월(NOTICE_DAYS)로 고정입니다(사용자·관리자가 바꿀 수 없고 화면에도 따로 보이지 않음).
- 모은 공지 글은 DB에서 지우지 않고(정기 정리에서 빼고), 화면에는 기간과 관계없이 모두 보입니다(공지 그룹의 보기 방식이 먼저).
  '수집한 글 모두 삭제'를 해도 공지 글은 그대로 보입니다.
"""

NOTICE_GROUP = "공지"
NOTICE_ACCTS = (
    {"id": "youtube:snscollect_official", "platform": "youtube", "handle": "SNSCollect_official"},
    {"id": "x:snscofficial", "platform": "x", "handle": "SNSCofficial"},
    {"id": "instagram:snscollect_official", "platform": "instagram", "handle": "snscollect_official"},
)
NOTICE_IDS = frozenset(a["id"] for a in NOTICE_ACCTS)
# 예전 임시 공지 계정: 일반 계정으로 남지 않게 저장된 목록에서 뺍니다
OLD_NOTICE_IDS = frozenset({"youtube:snscollect_temp", "x:snscollect_temp", "instagram:snscollect_temp"})
NOTICE_MODES = ("off", "new", "always")
NOTICE_DAYS = 30


def with_notice(lst: list) -> list:
    """공지 계정이 빠져 있으면 맨 앞에 넣습니다(숨김 여부는 공지 그룹의 보기 방식으로 정해짐)."""
    have = {t.get("id") for t in lst if isinstance(t, dict)}
    add = [dict(a) for a in NOTICE_ACCTS if a["id"] not in have]
    return add + list(lst) if add else list(lst)
