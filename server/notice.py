"""공지 그룹 계정 (모든 사용자에게 고정으로 들어가는 운영 공지 계정)"""

NOTICE_GROUP = "공지"
NOTICE_ACCTS = (
    {"id": "youtube:snscollect_official", "platform": "youtube", "handle": "SNSCollect_official"},
    {"id": "x:snscofficial", "platform": "x", "handle": "SNSCofficial"},
    {"id": "instagram:snscollect_official", "platform": "instagram", "handle": "snscollect_official"},
)
NOTICE_IDS = frozenset(a["id"] for a in NOTICE_ACCTS)
# 예전 임시 공지 계정. 저장된 목록에서 빼는 용도
OLD_NOTICE_IDS = frozenset({"youtube:snscollect_temp", "x:snscollect_temp", "instagram:snscollect_temp"})
NOTICE_MODES = ("off", "new", "always")
NOTICE_DAYS = 30


def with_notice(lst: list) -> list:
    """빠진 공지 계정을 맨 앞에 채워 넣음"""
    have = {t.get("id") for t in lst if isinstance(t, dict)}
    add = [dict(a) for a in NOTICE_ACCTS if a["id"] not in have]
    return add + list(lst) if add else list(lst)
