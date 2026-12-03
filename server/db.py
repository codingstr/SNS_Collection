"""SQLite DB (server/data/app.db). 시각은 모두 밀리초"""
import json
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "data" / "app.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,            -- 로그인 아이디 (소문자)
  salt        TEXT NOT NULL,
  hash        TEXT NOT NULL,               -- scrypt(비밀번호, salt)
  sv          INTEGER NOT NULL DEFAULT 0,  -- 세션 버전: 비밀번호를 바꾸면 +1 → 예전 세션 무효
  created_at  INTEGER NOT NULL,            -- 가입 시각
  is_admin    INTEGER NOT NULL DEFAULT 0,  -- 관리자(웹의 '관리' 탭). 가입으로는 만들 수 없고 admin_setup으로만 정합니다
  must_change INTEGER NOT NULL DEFAULT 0   -- 관리자가 비밀번호를 초기화함: 다음 로그인 때 새 비밀번호로 바꾸라고 안내
);
CREATE TABLE IF NOT EXISTS sessions (
  hash        TEXT PRIMARY KEY,            -- sha256(세션 값). 원래 값은 저장하지 않습니다
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sv          INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL             -- 만료 시각(30일 뒤)
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
-- 사용자별 상태
CREATE TABLE IF NOT EXISTS user_state (
  user_id         TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tracked         TEXT NOT NULL DEFAULT '[]',   -- 추적 계정 목록 (JSON. 기간·그룹 없는 계정의 숨김·서버가 계산한 수집 기준 값, groups.py)
  groups          TEXT NOT NULL DEFAULT '[]',   -- 그룹 목록 (JSON. 그룹 ID·이름·계정별 숨김, 맨 앞은 공지 그룹, groups.py)
  settings        TEXT NOT NULL DEFAULT '{}',   -- 매체별 수집 켜기/끄기 (JSON)
  window_days     INTEGER NOT NULL DEFAULT 30,  -- 가져올 기간
  status          TEXT NOT NULL DEFAULT '{}',   -- 수집 진행 상태 (JSON)
  cleared_before  INTEGER NOT NULL DEFAULT 0,   -- '글 지우기'를 누른 시각: 그 전에 모은 글은 이 사용자에게 안 보임
  seen_reset      INTEGER NOT NULL DEFAULT 0    -- 본 글 기록을 비운 시각('글 지우기'·관리자의 기록 지우기). 기기들은 이보다 앞선 자기 기록을 버림
);
-- 수집한 글. 여러 사용자가 같은 계정을 추적하면 한 번만 저장하고 같이 씁니다.
CREATE TABLE IF NOT EXISTS items (
  id              TEXT PRIMARY KEY,             -- 매체별 글 ID (예: yt:영상ID)
  source          TEXT NOT NULL,                -- youtube-video / youtube-post / x / instagram
  url             TEXT NOT NULL,
  title           TEXT NOT NULL DEFAULT '',
  author          TEXT NOT NULL DEFAULT '',
  thumb           TEXT NOT NULL DEFAULT '',
  published_at    TEXT NOT NULL DEFAULT '',
  published_text  TEXT NOT NULL DEFAULT '',
  collected_at    INTEGER NOT NULL,             -- 처음 모은 시각(밀리초)
  seen_at         INTEGER NOT NULL DEFAULT 0,   -- 마지막으로 다시 본 시각(밀리초). '글 모두 삭제' 뒤에 다시 모으면 다시 보이게 하는 데 씀
  updated_at      INTEGER NOT NULL DEFAULT 0,   -- 내용(제목·썸네일·날짜 등)이 실제로 바뀐 시각(밀리초). 화면의 글 목록 버전에 씀
  detail          TEXT NOT NULL DEFAULT ''      -- 유튜브 게시물 자세히 보기 내용(JSON: 전체 본문·사진·첨부 영상·작성자 사진). 그 밖의 글은 빈칸
);
-- 글 ↔ 추적 계정 연결(예: youtube:채널핸들). 한 글이 여러 계정에 이어질 수 있고(공동 게시물, 같은 계정을 @핸들·채널 주소로 따로 추가),
-- 사용자 화면은 이 표로 "내 추적 계정의 글"을 찾습니다.
CREATE TABLE IF NOT EXISTS item_via (
  item_id         TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  via             TEXT NOT NULL,
  PRIMARY KEY (item_id, via)
);
CREATE INDEX IF NOT EXISTS item_via_via ON item_via(via);
-- 계정 프로필 사진(검색 결과에서 받은 작은 이미지). 모든 사용자·기기가 같이 씁니다. 화면에는 데이터 주소로 보냄(api_call.py)
CREATE TABLE IF NOT EXISTS avatars (
  id              TEXT PRIMARY KEY,             -- 추적 계정 ID (예: x:handle)
  mime            TEXT NOT NULL,                -- image/jpeg 등
  data            BLOB NOT NULL,                -- 이미지
  at              INTEGER NOT NULL              -- 받은 시각
);
-- 인스타그램 썸네일 보관(thumbs.py). 인스타 그림 주소는 며칠 뒤 만료되므로 받아서 줄인 JPEG를 둡니다. 주소는 /api/thumb/글 ID
CREATE TABLE IF NOT EXISTS thumbs (
  id              TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  data            BLOB NOT NULL,                -- JPEG(폭 520px 이하)
  at              INTEGER NOT NULL              -- 받은 시각(밀리초)
);
-- 본 글 기록 (흐리게 표시)
CREATE TABLE IF NOT EXISTS seen (
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id         TEXT NOT NULL,
  at              INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
-- 서버 전체 값 (예: 테스트 계정 로그인 상태 'loginState')
CREATE TABLE IF NOT EXISTS kv (
  key             TEXT PRIMARY KEY,
  value           TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key         TEXT PRIMARY KEY,            -- sha256(종류:IP[:아이디])
  count       INTEGER NOT NULL,
  reset_at    INTEGER NOT NULL             -- 이 시각이 지나면 다시 1부터 셈
);
-- 페이지별 수집 범위 기억(이미 모은 글에서 멈춰도 되는지 판단). collector/runner.py의 cover_plan 참고
CREATE TABLE IF NOT EXISTS coverage (
  url         TEXT PRIMARY KEY,
  data        TEXT NOT NULL,               -- JSON: {"since", "full_at"} / {"gap": true} / 로딩이 막혔을 때 {"stalled_at", "want"}
  at          INTEGER NOT NULL             -- 마지막으로 고친 시각(밀리초). 오래 안 쓴 주소는 정리합니다
);
-- 페이지별 마지막 수집 결과(관리 탭의 'SNS 계정 상태'에 씀). 주소마다 마지막 한 번만 남깁니다.
CREATE TABLE IF NOT EXISTS page_log (
  url         TEXT PRIMARY KEY,
  at          INTEGER NOT NULL,            -- 끝난 시각(밀리초)
  mode        TEXT NOT NULL DEFAULT '',    -- deep(사용자 수집) / shallow(자동 수집)
  why         TEXT NOT NULL DEFAULT '',    -- 멈춘 이유(수집 스크립트가 알려 준 것)
  found       INTEGER NOT NULL DEFAULT 0,  -- 화면에서 본 글 수
  added       INTEGER NOT NULL DEFAULT 0,  -- 새로 저장한 글 수
  error       TEXT NOT NULL DEFAULT '',    -- 실패했으면 그 이유
  ok_at       INTEGER NOT NULL DEFAULT 0   -- 마지막으로 성공한 시각(밀리초)
);
-- 커뮤니티(community.py). 모든 사용자가 같이 봅니다. 사용자를 지우면 그 사람의 글·댓글·좋아요도 지워집니다(남의 답글이 달린 댓글은 자리만 남김, delete_user).
CREATE TABLE IF NOT EXISTS cm_posts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  author      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cat         TEXT NOT NULL,               -- 일반 / 질문 / 소식 / 공지(관리자만)
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  links       TEXT NOT NULL DEFAULT '[]',  -- 링크 주소(JSON). 태그한 계정은 cm_tags, 첨부 이미지는 cm_images
  created_at  INTEGER NOT NULL,
  edited_at   INTEGER NOT NULL DEFAULT 0   -- 마지막으로 고친 시각(밀리초). 0이면 고친 적 없음
);
CREATE INDEX IF NOT EXISTS cm_posts_author ON cm_posts(author);
-- 글에 태그한 SNS 계정. 그룹 커뮤니티는 그 그룹 계정 중 하나라도 태그된 글을 보여 줍니다.
CREATE TABLE IF NOT EXISTS cm_tags (
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  tag         TEXT NOT NULL,               -- 계정 ID(예: x:handle)
  platform    TEXT NOT NULL DEFAULT '',    -- youtube / x / instagram
  label       TEXT NOT NULL DEFAULT '',    -- 보여 줄 이름(예: @NASA)
  pos         INTEGER NOT NULL DEFAULT 0,  -- 글에 붙인 순서(0부터)
  PRIMARY KEY (post_id, tag)
);
CREATE INDEX IF NOT EXISTS cm_tags_tag ON cm_tags(tag);
-- 댓글. parent_id가 있으면 답글(한 단계만). 답글이 달린 댓글을 지우면 내용만 지우고 자리는 남깁니다(deleted).
CREATE TABLE IF NOT EXISTS cm_comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  parent_id   INTEGER REFERENCES cm_comments(id) ON DELETE CASCADE,
  author      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  edited_at   INTEGER NOT NULL DEFAULT 0   -- 마지막으로 고친 시각(밀리초)
);
CREATE INDEX IF NOT EXISTS cm_comments_post ON cm_comments(post_id);
CREATE INDEX IF NOT EXISTS cm_comments_parent ON cm_comments(parent_id);
CREATE TABLE IF NOT EXISTS cm_likes (
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);
-- 글에 붙인 이미지(브라우저가 줄여서 보낸 JPEG 등). 주소는 /api/community/img/열쇠
CREATE TABLE IF NOT EXISTS cm_images (
  key         TEXT PRIMARY KEY,            -- 추측할 수 없는 임의 문자열
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  data        BLOB NOT NULL,
  pos         INTEGER NOT NULL DEFAULT 0   -- 글에 붙인 순서(0부터)
);
CREATE INDEX IF NOT EXISTS cm_images_post ON cm_images(post_id);
-- 사용자별 '어디까지 봤는지'(글·댓글 번호). 기기끼리 같이 씁니다.
--   scope: all(전체 커뮤니티) / g:그룹 ID(그룹 커뮤니티) → 카드의 새 글 수, visit(커뮤니티 화면) → 위쪽 '커뮤니티' 버튼의 새 글 점
--   (댓글 알림의 읽음은 cm_notifs.read에 따로 적습니다)
CREATE TABLE IF NOT EXISTS cm_seen (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope       TEXT NOT NULL,
  last_id     INTEGER NOT NULL,
  PRIMARY KEY (user_id, scope)
);
-- 댓글 알림: 한 줄이 알림 하나(받는 사람, 댓글). 댓글을 달 때 받는 사람을 정해 적어 둡니다(community.notify_targets).
--   kind: post(내 글에 댓글) / reply(내 댓글에 답글: 답글이 달린 맨 위 댓글의 작성자, 그리고 답글의 답글이면 답을 받은(@로 태그된) 사람)
--   read: 1이면 읽음(알림을 누름 · 모두 읽음). 알림 목록·안 읽은 수·읽음 처리 모두 이 표 하나로 합니다
--   한 댓글에 한 사람은 한 번만(글쓴이면 post). 쓴 사람 자신은 받지 않음. 댓글이나 사용자를 지우면 같이 지워짐
CREATE TABLE IF NOT EXISTS cm_notifs (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id  INTEGER NOT NULL REFERENCES cm_comments(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  read        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, comment_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS cm_notifs_comment ON cm_notifs(comment_id);
-- 스크랩(나중에 볼 글)
CREATE TABLE IF NOT EXISTS cm_scraps (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
-- 신고. 관리자가 관리 탭에서 지우거나 기각할 때까지 그대로 둡니다(자동으로 숨기지 않음).
"""
# 신고 표 (버전 11에서 다시 만들어서 따로 둠). comment_id NULL = 글 신고
REPORTS_TABLE = """CREATE TABLE IF NOT EXISTS {name} (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  comment_id  INTEGER REFERENCES cm_comments(id) ON DELETE CASCADE,
  reporter    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  memo        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
)"""
REPORTS_INDEXES = (
    "CREATE UNIQUE INDEX IF NOT EXISTS cm_reports_post_once ON cm_reports(reporter, post_id) WHERE comment_id IS NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS cm_reports_cmt_once ON cm_reports(reporter, comment_id) WHERE comment_id IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS cm_reports_comment ON cm_reports(comment_id)",
)
SCHEMA += REPORTS_TABLE.format(name="cm_reports") + ";\n"
# 대시보드 기록 (stats.py). 탈퇴해도 지난 통계가 바뀌지 않게 user_id는 users를 참조하지 않음:
# 탈퇴하면 delete_user가 아이디를 알 수 없는 ID(GONE_PREFIX…)로 바꿔 남김 (버전 14)
USER_DAYS_TABLE = """CREATE TABLE IF NOT EXISTS {name} (
  day         TEXT NOT NULL,               -- 날짜 'YYYY-MM-DD'(서버 PC 시간대)
  user_id     TEXT NOT NULL,               -- 아이디 (탈퇴했으면 ~gone:…)
  PRIMARY KEY (day, user_id)
) WITHOUT ROWID"""
ITEM_VIEWS_TABLE = """CREATE TABLE IF NOT EXISTS {name} (
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL,               -- 아이디 (탈퇴했으면 ~gone:…)
  at          INTEGER NOT NULL,            -- 처음 연 시각(밀리초)
  PRIMARY KEY (item_id, user_id)
) WITHOUT ROWID"""
STATS_INDEXES = (
    "CREATE INDEX IF NOT EXISTS user_days_user ON user_days(user_id)",
    "CREATE INDEX IF NOT EXISTS item_views_user ON item_views(user_id)",
)
SCHEMA += """
-- 사용자별 활동한 날: 그날 로그인 상태로 서버를 한 번이라도 부름(하루 한 줄). 일별 활성 사용자
""" + USER_DAYS_TABLE.format(name="user_days") + """;
-- 글 조회: 사용자가 글 보기 창으로 연 글. 한 사람은 한 글을 한 번만 셈. 본 글 기록(seen)과 따로 둠('모두 읽음'은 조회가 아님)
""" + ITEM_VIEWS_TABLE.format(name="item_views") + """;
-- 탈퇴한 사용자의 가입일 (대시보드 '가입' 막대용). 원래 아이디는 남기지 않음
CREATE TABLE IF NOT EXISTS gone_users (
  id          TEXT PRIMARY KEY,            -- ~gone:임의 문자열 (user_days·item_views의 user_id와 같음)
  created_at  INTEGER NOT NULL,            -- 가입 시각(밀리초)
  gone_at     INTEGER NOT NULL             -- 탈퇴 시각(밀리초)
);
"""
SCHEMA_VERSION = 14   # PRAGMA user_version


@contextmanager
def get_db():
    """with get_db() as db: ... 끝나면 commit 후 닫음"""
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA synchronous = NORMAL")
    # 지운 내용 0으로 덮기
    conn.execute("PRAGMA secure_delete = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def reset_seen(db, uid: str, keep_notice: bool = False):
    """본 글 기록 비우기 (keep_notice면 공지 글 기록은 남김)"""
    now = int(time.time() * 1000)
    db.execute("INSERT OR IGNORE INTO user_state(user_id) VALUES (?)", (uid,))
    db.execute("UPDATE user_state SET seen_reset = ? WHERE user_id = ?", (now, uid))
    if keep_notice:
        from notice import NOTICE_IDS
        marks = ",".join("?" * len(NOTICE_IDS))
        return db.execute(f"DELETE FROM seen WHERE user_id = ? AND item_id NOT IN (SELECT item_id FROM item_via WHERE via IN ({marks}))",
                          (uid, *NOTICE_IDS)).rowcount
    return db.execute("DELETE FROM seen WHERE user_id = ?", (uid,)).rowcount


# 탈퇴한 사용자의 '지운 댓글' 자리용 예약 계정 (로그인 불가)
GHOST_ID = "~deleted"
# 탈퇴한 사용자의 대시보드 기록에 붙이는 ID 앞부분 (아이디 규칙에 맞지 않아 가입·로그인 불가)
GONE_PREFIX = "~gone:"


def delete_user(db, uid: str):
    """사용자 삭제. 남의 답글이 달린 댓글은 GHOST_ID 자리로, 대시보드 기록은 이름 없는 ID로 남김"""
    row = db.execute("SELECT created_at FROM users WHERE id = ?", (uid,)).fetchone()
    if row:
        # 활동한 날·글 조회·가입일은 아이디를 알 수 없는 ID로 바꿔 둠 → 지난 통계가 바뀌지 않음
        gone = GONE_PREFIX + secrets.token_hex(6)
        db.execute("INSERT INTO gone_users(id, created_at, gone_at) VALUES (?, ?, ?)", (gone, row["created_at"], int(time.time() * 1000)))
        db.execute("UPDATE user_days SET user_id = ? WHERE user_id = ?", (gone, uid))
        db.execute("UPDATE item_views SET user_id = ? WHERE user_id = ?", (gone, uid))
    keep = [r[0] for r in db.execute(
        """SELECT c.id FROM cm_comments c JOIN cm_posts p ON p.id = c.post_id
           WHERE c.author = ? AND c.parent_id IS NULL AND p.author != ?
             AND EXISTS (SELECT 1 FROM cm_comments r WHERE r.parent_id = c.id AND r.author != ?)""", (uid, uid, uid))]
    if keep:
        db.execute("INSERT OR IGNORE INTO users(id, salt, hash, sv, created_at) VALUES (?, '', '-', 0, 0)", (GHOST_ID,))
        marks = ",".join("?" * len(keep))
        db.execute(f"DELETE FROM cm_reports WHERE comment_id IN ({marks})", keep)
        db.execute(f"UPDATE cm_comments SET author = ?, deleted = 1, body = '', edited_at = 0 WHERE id IN ({marks})", (GHOST_ID, *keep))
    db.execute("DELETE FROM users WHERE id = ?", (uid,))
    cm_cleanup(db)
    import stats   # 순환 import 방지
    stats.forget(uid)   # 같은 날 같은 아이디로 다시 가입해도 활동으로 셈


def cm_cleanup(db):
    """답글이 다 없어진 지운 댓글 자리 정리"""
    db.execute("""DELETE FROM cm_comments WHERE deleted = 1
                  AND NOT EXISTS (SELECT 1 FROM cm_comments r WHERE r.parent_id = cm_comments.id)""")


def migrate_v11(db):
    """DB 버전 11 변환 (시각 ms 통일, 안 쓰는 칸 제거, avatars BLOB)"""
    cols = lambda t: {r["name"] for r in db.execute(f"PRAGMA table_info({t})")}
    for table, col in (("users", "created_at"), ("sessions", "expires_at"), ("rate_limits", "reset_at")):
        db.execute(f"UPDATE {table} SET {col} = {col} * 1000 WHERE {col} > 0 AND {col} < 100000000000")
    if "token" in cols("users"):
        db.execute("ALTER TABLE users DROP COLUMN token")
    tag_cols = cols("cm_tags")
    for col, typ in (("platform", "TEXT NOT NULL DEFAULT ''"), ("label", "TEXT NOT NULL DEFAULT ''"), ("pos", "INTEGER NOT NULL DEFAULT 0")):
        if col not in tag_cols:
            db.execute(f"ALTER TABLE cm_tags ADD COLUMN {col} {typ}")
    if "pos" not in cols("cm_images"):
        db.execute("ALTER TABLE cm_images ADD COLUMN pos INTEGER NOT NULL DEFAULT 0")
    post_cols = cols("cm_posts")
    if "tags" in post_cols:
        for r in db.execute("SELECT id, tags FROM cm_posts").fetchall():
            try:
                tags = json.loads(r["tags"] or "[]")
            except ValueError:
                tags = []
            for i, t in enumerate(t for t in tags if isinstance(t, dict) and isinstance(t.get("id"), str)):
                db.execute("""INSERT INTO cm_tags(post_id, tag, platform, label, pos) VALUES (?, ?, ?, ?, ?)
                              ON CONFLICT(post_id, tag) DO UPDATE SET platform = excluded.platform, label = excluded.label, pos = excluded.pos""",
                           (r["id"], t["id"], t["id"].split(":", 1)[0], str(t.get("label") or "")[:60], i))
        db.execute("ALTER TABLE cm_posts DROP COLUMN tags")
    db.execute("UPDATE cm_tags SET platform = substr(tag, 1, instr(tag, ':') - 1) WHERE platform = '' AND instr(tag, ':') > 0")
    if "imgs" in post_cols:
        for r in db.execute("SELECT id, imgs FROM cm_posts").fetchall():
            try:
                keys = json.loads(r["imgs"] or "[]")
            except ValueError:
                keys = []
            db.executemany("UPDATE cm_images SET pos = ? WHERE key = ? AND post_id = ?", [(i, k, r["id"]) for i, k in enumerate(keys) if isinstance(k, str)])
        db.execute("ALTER TABLE cm_posts DROP COLUMN imgs")
    if "via" in cols("items"):
        db.execute("INSERT OR IGNORE INTO item_via(item_id, via) SELECT id, via FROM items WHERE via != ''")
        db.execute("ALTER TABLE items DROP COLUMN via")
    if "mime" not in cols("avatars"):
        import base64
        import re
        rows = db.execute("SELECT id, data, at FROM avatars").fetchall()
        db.execute("CREATE TABLE avatars_v11 (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL)")
        for r in rows:
            m = re.match(r"^data:([\w/+.-]+)(?:;[^,;]*)*;base64,(.+)$", r["data"] or "", re.S)
            if m:
                try:
                    db.execute("INSERT INTO avatars_v11(id, mime, data, at) VALUES (?, ?, ?, ?)", (r["id"], m.group(1), base64.b64decode(m.group(2)), r["at"]))
                except ValueError:
                    pass
        db.execute("DROP TABLE avatars")
        db.execute("ALTER TABLE avatars_v11 RENAME TO avatars")
    if next((r["notnull"] for r in db.execute("PRAGMA table_info(cm_reports)") if r["name"] == "comment_id"), 0):
        db.execute(REPORTS_TABLE.format(name="cm_reports_v11"))
        db.execute("""INSERT INTO cm_reports_v11(id, post_id, comment_id, reporter, reason, memo, created_at)
                      SELECT id, post_id, NULLIF(comment_id, 0), reporter, reason, memo, created_at FROM cm_reports
                      WHERE comment_id = 0 OR comment_id IN (SELECT id FROM cm_comments)""")
        db.execute("DROP TABLE cm_reports")
        db.execute("ALTER TABLE cm_reports_v11 RENAME TO cm_reports")


def migrate_v12(db):
    """DB 버전 12: 대시보드 기록을 기존 데이터로 채움"""
    day = "date({} / 1000, 'unixepoch', 'localtime')"
    for table, col, who in (("users", "created_at", "id"), ("seen", "at", "user_id"), ("cm_posts", "created_at", "author"), ("cm_comments", "created_at", "author")):
        db.execute(f"""INSERT OR IGNORE INTO user_days(day, user_id)
                       SELECT {day.format(col)}, {who} FROM {table} WHERE {col} > 0 AND {who} != ? AND {who} IN (SELECT id FROM users)""", (GHOST_ID,))
    db.execute("""INSERT OR IGNORE INTO item_views(item_id, user_id, at)
                  SELECT s.item_id, s.user_id, s.at FROM seen s JOIN items i ON i.id = s.item_id
                  WHERE (SELECT COUNT(*) FROM seen b WHERE b.user_id = s.user_id AND b.at = s.at) <= 3""")


def migrate_v14(db):
    """DB 버전 14: user_days·item_views의 users 참조(탈퇴 시 함께 삭제)를 없앰"""
    for name, ddl, cols in (("user_days", USER_DAYS_TABLE, "day, user_id"), ("item_views", ITEM_VIEWS_TABLE, "item_id, user_id, at")):
        if "REFERENCES users" not in (db.execute("SELECT sql FROM sqlite_master WHERE name = ?", (name,)).fetchone() or [""])[0]:
            continue
        db.execute(ddl.format(name=name + "_v14"))
        db.execute(f"INSERT INTO {name}_v14({cols}) SELECT {cols} FROM {name}")
        db.execute(f"DROP TABLE {name}")
        db.execute(f"ALTER TABLE {name}_v14 RENAME TO {name}")


def init_db():
    """테이블 생성 + 버전별 변환 (서버 시작 시)"""
    DB_PATH.parent.mkdir(exist_ok=True)
    with get_db() as db:
        db.execute("PRAGMA journal_mode = WAL")
        ver = db.execute("PRAGMA user_version").fetchone()[0]
        # 예전 DB에 새 칸 붙이기
        has_items = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='items'").fetchone()
        if has_items:
            cols = {r["name"] for r in db.execute("PRAGMA table_info(items)")}
            for col in ("seen_at", "updated_at"):
                if col not in cols:
                    db.execute(f"ALTER TABLE items ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0")
            if "detail" not in cols:
                db.execute("ALTER TABLE items ADD COLUMN detail TEXT NOT NULL DEFAULT ''")
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").fetchone():
            cols = {r["name"] for r in db.execute("PRAGMA table_info(users)")}
            for col in ("is_admin", "must_change"):
                if col not in cols:
                    db.execute(f"ALTER TABLE users ADD COLUMN {col} INTEGER NOT NULL DEFAULT 0")
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_state'").fetchone():
            cols = {r["name"] for r in db.execute("PRAGMA table_info(user_state)")}
            if "seen_reset" not in cols:
                db.execute("ALTER TABLE user_state ADD COLUMN seen_reset INTEGER NOT NULL DEFAULT 0")
            if "groups" not in cols:
                db.execute("ALTER TABLE user_state ADD COLUMN groups TEXT NOT NULL DEFAULT '[]'")
        for table in ("cm_posts", "cm_comments"):
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                if "edited_at" not in {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN edited_at INTEGER NOT NULL DEFAULT 0")
        db.executescript(SCHEMA)
        if ver < 2:
            db.execute("UPDATE items SET seen_at = collected_at WHERE seen_at = 0")
            db.execute("UPDATE items SET updated_at = MAX(collected_at, seen_at) WHERE updated_at = 0")
            if "via" in {r["name"] for r in db.execute("PRAGMA table_info(items)")}:
                db.execute("INSERT OR IGNORE INTO item_via(item_id, via) SELECT id, via FROM items WHERE via != ''")
            db.execute("DROP INDEX IF EXISTS items_via")
            # kv의 coverage → coverage 표
            row = db.execute("SELECT value FROM kv WHERE key = 'coverage'").fetchone()
            if row:
                try:
                    old = json.loads(row["value"]) or {}
                except ValueError:
                    old = {}
                at = int(time.time() * 1000)
                db.executemany("INSERT OR REPLACE INTO coverage(url, data, at) VALUES (?, ?, ?)",
                               [(u, json.dumps(c), at) for u, c in old.items() if isinstance(c, dict)])
                db.execute("DELETE FROM kv WHERE key = 'coverage'")
        if ver < 3:
            # v3: 커뮤니티 분류 정리
            db.execute("UPDATE cm_posts SET cat = '일반' WHERE cat NOT IN ('일반', '질문', '소식', '공지')")
        if ver < 4:
            # v4: 유튜브 날짜 보정용 재수집
            db.execute("""UPDATE coverage SET data = '{"gap": true}' WHERE url LIKE 'https://www.youtube.com/%/videos'""")
        if ver < 5:
            # v5: 안 쓰는 프로필 사진 삭제
            keep = set()
            for (raw,) in db.execute("SELECT tracked FROM user_state"):
                try:
                    lst = json.loads(raw)
                except ValueError:
                    continue
                for t in lst if isinstance(lst, list) else []:
                    if isinstance(t, dict) and isinstance(t.get("id"), str):
                        keep.add(t["id"].lower())
                        if isinstance(t.get("channelId"), str):
                            keep.add("youtube:" + t["channelId"].lower())
            gone = [r[0] for r in db.execute("SELECT id FROM avatars") if r[0].lower() not in keep]
            db.executemany("DELETE FROM avatars WHERE id = ?", [(x,) for x in gone])
        if ver < 6:
            # v6: X 원문으로 재수집
            db.execute("""UPDATE coverage SET data = '{"gap": true}' WHERE url LIKE 'https://x.com/%'""")
        if ver < 7:
            # v7: 공지 계정 추가
            from notice import with_notice
            for uid, raw in db.execute("SELECT user_id, tracked FROM user_state").fetchall():
                try:
                    lst = json.loads(raw or "[]")
                except ValueError:
                    continue
                if isinstance(lst, list):
                    new = with_notice(lst)
                    if len(new) != len(lst):
                        db.execute("UPDATE user_state SET tracked = ? WHERE user_id = ?", (json.dumps(new, ensure_ascii=False), uid))
        if ver < 8:
            # v8: 그룹을 계정과 분리 저장
            from groups import normalize
            for uid, raw in db.execute("SELECT user_id, tracked FROM user_state").fetchall():
                try:
                    lst = json.loads(raw or "[]")
                except ValueError:
                    continue
                if not isinstance(lst, list):
                    continue
                tracked, groups = normalize(lst)
                db.execute("UPDATE user_state SET tracked = ?, groups = ? WHERE user_id = ?",
                           (json.dumps(tracked, ensure_ascii=False), json.dumps(groups, ensure_ascii=False), uid))
                for g in groups[1:]:
                    db.execute("UPDATE OR IGNORE cm_seen SET scope = ? WHERE user_id = ? AND scope = ?", ("g:" + g["id"], uid, "g:" + g["name"]))
        if ver < 9:
            # v9: cm_notifs 채우기
            db.execute("""INSERT OR IGNORE INTO cm_notifs(user_id, comment_id, kind)
                          SELECT p.author, c.id, 'post' FROM cm_comments c JOIN cm_posts p ON p.id = c.post_id
                          WHERE c.author != p.author""")
            db.execute("""INSERT OR IGNORE INTO cm_notifs(user_id, comment_id, kind)
                          SELECT pc.author, c.id, 'reply' FROM cm_comments c JOIN cm_comments pc ON pc.id = c.parent_id
                          WHERE c.author != pc.author AND pc.author != ?""", (GHOST_ID,))
            db.execute("""INSERT OR IGNORE INTO cm_notifs(user_id, comment_id, kind)
                          SELECT u.id, c.id, 'reply' FROM cm_comments c JOIN users u
                            ON substr(c.body, 1, length(u.id) + 2) = '@' || u.id || ' '
                          WHERE c.parent_id IS NOT NULL AND u.id != c.author AND u.id != ?""", (GHOST_ID,))
        if ver < 10:
            # v10: 알림 읽음을 cm_notifs.read로
            if "read" not in {r["name"] for r in db.execute("PRAGMA table_info(cm_notifs)")}:
                db.execute("ALTER TABLE cm_notifs ADD COLUMN read INTEGER NOT NULL DEFAULT 0")
            db.execute("""UPDATE cm_notifs SET read = 1 WHERE comment_id <= COALESCE(
                            (SELECT last_id FROM cm_seen s WHERE s.user_id = cm_notifs.user_id AND s.scope = 'notif'),
                            (SELECT COALESCE(MAX(id), 0) FROM cm_comments))""")
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cm_notif_read'").fetchone():
                db.execute("""UPDATE cm_notifs SET read = 1 WHERE EXISTS (SELECT 1 FROM cm_notif_read r
                              WHERE r.user_id = cm_notifs.user_id AND r.comment_id = cm_notifs.comment_id)""")
                db.execute("DROP TABLE cm_notif_read")
            db.execute("DELETE FROM cm_seen WHERE scope = 'notif'")
        if ver < 11:
            migrate_v11(db)
        if ver < 12:
            migrate_v12(db)
        if ver < 13:
            # v13: 공지 계정 공식 계정으로 교체
            from groups import normalize
            for uid, raw, graw in db.execute("SELECT user_id, tracked, groups FROM user_state").fetchall():
                try:
                    lst, grp = json.loads(raw or "[]"), json.loads(graw or "[]")
                except ValueError:
                    continue
                if not isinstance(lst, list):
                    continue
                tracked, groups = normalize(lst, grp if isinstance(grp, list) and grp else None)
                db.execute("UPDATE user_state SET tracked = ?, groups = ? WHERE user_id = ?",
                           (json.dumps(tracked, ensure_ascii=False), json.dumps(groups, ensure_ascii=False), uid))
        if ver < 14:
            migrate_v14(db)
        for sql in REPORTS_INDEXES + STATS_INDEXES:
            db.execute(sql)
        if ver < SCHEMA_VERSION:
            db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        db.execute("INSERT OR IGNORE INTO users(id, salt, hash, sv, created_at) VALUES (?, '', '-', 0, 0)", (GHOST_ID,))
        cm_cleanup(db)
        now = int(time.time() * 1000)
        db.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
        db.execute("DELETE FROM rate_limits WHERE reset_at < ?", (now,))
