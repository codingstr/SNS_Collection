"""컴퓨터 이름. venv·크롬 프로필 폴더를 컴퓨터별로 나눌 때 씀"""
import os
import platform
import re


def machine_name() -> str:
    """COMPUTERNAME을 폴더 이름으로 쓸 수 있게 정리"""
    name = os.environ.get("COMPUTERNAME") or platform.node() or "default"
    return re.sub(r"[^\w.-]", "_", name).upper()
