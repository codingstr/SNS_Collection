"""SQLite 데이터베이스 (server/data/app.db 파일 하나에 모두 저장됩니다).
시각은 모두 밀리초(1970-01-01 UTC부터 센 값)입니다. 보기: datetime(칸 / 1000, 'unixepoch', 'localtime')"""
import json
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
# 신고 표(버전 11에서 다시 만들므로 따로 둠). comment_id가 NULL이면 글 신고, 아니면 그 댓글 신고(댓글이 없어지면 신고도 같이 지워짐).
# 한 사람은 같은 글·같은 댓글을 한 번만 신고(부분 색인 두 개)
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
# 관리 탭 '대시보드'용 기록(stats.py). 사용자·글을 지우면 같이 지워집니다.
SCHEMA += """
-- 사용자별 활동한 날: 그날 로그인 상태로 서버를 한 번이라도 부름(하루 한 줄). 일별 활성 사용자
CREATE TABLE IF NOT EXISTS user_days (
  day         TEXT NOT NULL,               -- 날짜 'YYYY-MM-DD'(서버 PC 시간대)
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (day, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS user_days_user ON user_days(user_id);
-- 글 조회: 사용자가 글 보기 창으로 연 글. 한 사람은 한 글을 한 번만 셈. 본 글 기록(seen)과 따로 둠('모두 읽음'은 조회가 아님)
CREATE TABLE IF NOT EXISTS item_views (
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at          INTEGER NOT NULL,            -- 처음 연 시각(밀리초)
  PRIMARY KEY (item_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS item_views_user ON item_views(user_id);
"""
SCHEMA_VERSION = 13   # PRAGMA user_version. 한 번만 하면 되는 변환은 이 번호로 건너뜁니다.


@contextmanager
def get_db():
    """with get_db() as db: ...  — 블록이 끝나면 자동 저장(commit)하고 닫습니다."""
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA synchronous = NORMAL")  # WAL에서는 이것으로 충분히 안전하고, 잦은 작은 저장이 훨씬 빨라집니다
    # 지운 내용을 0으로 덮어씁니다. 끄면 계정을 지워도 비밀번호 해시·글 내용이 'DB 정리' 전까지 파일 안에 남습니다.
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
    """본 글 기록 비우기: 서버 기록을 지우고 비운 시각을 남깁니다. 기기들은 다음에 맞출 때 이 시각을 보고 자기 기록도 버린 뒤 서버 기록을 다시 받습니다.
    keep_notice: 공지 글의 읽음 기록은 남김('수집한 글 모두 삭제'는 공지에 영향 없음. 안 그러면 '새 공지가 있을 때만'인 공지 그룹이 다시 나타남)"""
    now = int(time.time() * 1000)
    db.execute("INSERT OR IGNORE INTO user_state(user_id) VALUES (?)", (uid,))
    db.execute("UPDATE user_state SET seen_reset = ? WHERE user_id = ?", (now, uid))
    if keep_notice:
        from notice import NOTICE_IDS
        marks = ",".join("?" * len(NOTICE_IDS))
        return db.execute(f"DELETE FROM seen WHERE user_id = ? AND item_id NOT IN (SELECT item_id FROM item_via WHERE via IN ({marks}))",
                          (uid, *NOTICE_IDS)).rowcount
    return db.execute("DELETE FROM seen WHERE user_id = ?", (uid,)).rowcount


# 탈퇴한 사용자의 '지운 댓글' 자리를 맡는 예약 계정. 아이디 규칙(영문 소문자·숫자·_ . -)에 맞지 않아 가입·로그인·admin_setup으로 쓸 수 없고,
# 비밀번호 해시도 없는 값이라 맞는 비밀번호가 없습니다. 관리 탭의 사용자 목록·수에서도 뺍니다(admin.py).
GHOST_ID = "~deleted"


def delete_user(db, uid: str):
    """사용자 삭제(탈퇴·관리자 삭제 공통). 세션·상태·글·댓글·좋아요 등은 ON DELETE CASCADE로 같이 지워집니다.
    - 남의 글에 단 댓글 중 다른 사람의 답글이 달린 것: 댓글 하나를 지울 때처럼 '지운 댓글' 자리로 남깁니다(작성자를 GHOST_ID로).
      안 그러면 그 아래 다른 사람의 답글까지 같이 지워집니다(cm_comments.parent_id도 연결 삭제)
    - 그 자리로 남긴 댓글의 신고는 지웁니다(내용이 없어졌으므로)
    - 지운 뒤 정리: 답글이 모두 없어진 빈 자리, 없는 댓글을 가리키는 신고(cm_reports.comment_id는 외래키가 아니라 저절로 안 지워짐)"""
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


def cm_cleanup(db):
    """커뮤니티 뒷정리: 답글이 모두 없어진 '지운 댓글' 자리(댓글 신고는 댓글과 같이 지워짐)."""
    db.execute("""DELETE FROM cm_comments WHERE deleted = 1
                  AND NOT EXISTS (SELECT 1 FROM cm_comments r WHERE r.parent_id = cm_comments.id)""")


def migrate_v11(db):
    """버전 11: 알아보기 쉽게 정리(성능은 같음).
    - 시각을 모두 밀리초로: users.created_at · sessions.expires_at · rate_limits.reset_at(초였음)
    - 쓰지 않던 users.token, cm_tags·item_via와 겹치던 cm_posts.tags·cm_posts.imgs·items.via 칸을 없앰
      (태그 이름·순서는 cm_tags.platform·label·pos, 이미지 순서는 cm_images.pos로 옮김)
    - avatars: 데이터 주소 글자 → mime + BLOB
    - cm_reports: 글 신고를 comment_id 0 → NULL로, 댓글 신고는 댓글에 연결(댓글이 없어지면 신고도 같이 지워짐)"""
    cols = lambda t: {r["name"] for r in db.execute(f"PRAGMA table_info({t})")}  # noqa: E731
    for table, col in (("users", "created_at"), ("sessions", "expires_at"), ("rate_limits", "reset_at")):
        db.execute(f"UPDATE {table} SET {col} = {col} * 1000 WHERE {col} > 0 AND {col} < 100000000000")   # 초(11자리 미만)만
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
                    pass   # 읽을 수 없는 사진은 버림(다음에 다시 받음)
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
    """대시보드 기록을 지금 있는 데이터로 채웁니다(앞으로는 stats.py가 그때그때 적음).
    - 활동한 날: 가입한 날 · 본 글 기록 · 커뮤니티 글·댓글을 쓴 날
    - 글 조회: 본 글 기록 중 한 번에 보낸 묶음이 작은 것(3개 이하)만. 화면은 본 글을 8초 모아 보내므로 글을 하나씩 연 기록은 작은 묶음이고,
      '모두 읽음'이나 다른 기기 기록 합치기는 큰 묶음입니다(어림값)."""
    day = "date({} / 1000, 'unixepoch', 'localtime')"
    for table, col, who in (("users", "created_at", "id"), ("seen", "at", "user_id"), ("cm_posts", "created_at", "author"), ("cm_comments", "created_at", "author")):
        db.execute(f"""INSERT OR IGNORE INTO user_days(day, user_id)
                       SELECT {day.format(col)}, {who} FROM {table} WHERE {col} > 0 AND {who} != ? AND {who} IN (SELECT id FROM users)""", (GHOST_ID,))
    db.execute("""INSERT OR IGNORE INTO item_views(item_id, user_id, at)
                  SELECT s.item_id, s.user_id, s.at FROM seen s JOIN items i ON i.id = s.item_id
                  WHERE (SELECT COUNT(*) FROM seen b WHERE b.user_id = s.user_id AND b.at = s.at) <= 3""")


def init_db():
    DB_PATH.parent.mkdir(exist_ok=True)
    with get_db() as db:
        db.execute("PRAGMA journal_mode = WAL")  # 읽기·쓰기가 동시에 와도 덜 막힙니다
        ver = db.execute("PRAGMA user_version").fetchone()[0]
        # 예전 DB: items에 새 칸이 없으면 먼저 붙입니다(CREATE TABLE IF NOT EXISTS는 있는 테이블을 고치지 않음).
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
        for table in ("cm_posts", "cm_comments"):   # 글·댓글 수정(edited_at)
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                if "edited_at" not in {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN edited_at INTEGER NOT NULL DEFAULT 0")
        db.executescript(SCHEMA)
        if ver < 2:
            # 한 번만 하면 되는 변환(예전에는 켤 때마다 전체 표를 훑었음)
            db.execute("UPDATE items SET seen_at = collected_at WHERE seen_at = 0")
            db.execute("UPDATE items SET updated_at = MAX(collected_at, seen_at) WHERE updated_at = 0")
            if "via" in {r["name"] for r in db.execute("PRAGMA table_info(items)")}:   # 버전 11에서 없앤 칸(새 DB에는 없음)
                db.execute("INSERT OR IGNORE INTO item_via(item_id, via) SELECT id, via FROM items WHERE via != ''")
            db.execute("DROP INDEX IF EXISTS items_via")   # item_via 표를 쓰면서 쓰이지 않게 된 색인
            # 예전에는 페이지별 수집 범위를 kv 한 칸에 JSON 하나로 두었습니다 → coverage 표로 옮깁니다.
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
            # 커뮤니티 분류를 일반·질문·소식으로 줄임: 예전 팁·건의·잡담 글은 모두 '일반'으로(질문·공지는 그대로)
            db.execute("UPDATE cm_posts SET cat = '일반' WHERE cat NOT IN ('일반', '질문', '소식', '공지')")
        if ver < 4:
            # 유튜브 동영상 탭의 "N개월 전" 영상을 정확한 날짜로 바꾸게 됨: 이미 모은 영상도 고치도록 한 번은 기간 끝까지 다시 봅니다
            db.execute("""UPDATE coverage SET data = '{"gap": true}' WHERE url LIKE 'https://www.youtube.com/%/videos'""")
        if ver < 5:
            # 검색 결과 프로필 사진을 모두 저장하던 때 쌓인, 아무도 추적하지 않는 계정의 사진을 지웁니다(이제는 추가한 계정 것만 저장)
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
            # X 글을 자동 번역 대신 원문(줄바꿈·이모지 포함)으로 모으게 됨: 이미 모은 X 글도 고치도록 한 번은 기간 끝까지 다시 봅니다
            # (다시 본 글은 제목이 새 원문으로 바뀜. 이미 모은 글에서 멈추지 않게 페이지 기억만 '빈틈 있음'으로)
            db.execute("""UPDATE coverage SET data = '{"gap": true}' WHERE url LIKE 'https://x.com/%'""")
        if ver < 7:
            # 공지 그룹 계정(유튜브·X·인스타, 지울 수 없음)을 모든 사용자에게 넣습니다. 처음에는 완전 숨김(수집 안 함)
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
            # 그룹을 계정과 따로 저장하게 됨(groups.py): 계정마다 적던 그룹 이름·숨김에서 그룹 목록(그룹 ID)을 만듭니다.
            # 예전 숨김 값은 그 계정이 든 모든 그룹에 똑같이 옮기므로 화면은 그대로입니다.
            # 커뮤니티의 그룹별 '어디까지 봤는지' 기록도 그룹 이름 → 그룹 ID로 옮깁니다(새 글 수가 처음부터 다시 세지지 않게).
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
            # 알림 받는 사람을 cm_notifs에 적어 두게 됨: 지금까지의 댓글로 채웁니다(예전 규칙: 내 글의 댓글 · 내 댓글의 답글).
            # 답글의 답글은 예전에 본문 앞에 "@아이디 "만 붙여 저장했으므로, 그 아이디(가입한 사용자)에게도 알림을 만듭니다.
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
            # 알림 읽음을 cm_notifs.read 하나로: 예전 방식(cm_seen의 notif 기준 번호 이하 + 하나씩 읽은 cm_notif_read)을 옮기고 지웁니다.
            # 기준 번호가 없던 사용자는 예전에도 처음 볼 때 그때의 마지막 댓글 번호부터 셌으므로, 지금 있는 알림은 모두 읽음으로.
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
            # 공지 계정을 임시(@SNSCollect_temp)에서 공식 계정으로 바꿈: 저장된 계정·그룹을 다시 검사해 예전 계정을 빼고 새 계정을 넣습니다
            # (공지 그룹의 보기 방식·맨 위 표시는 그대로)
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
        for sql in REPORTS_INDEXES:
            db.execute(sql)
        if ver < SCHEMA_VERSION:
            db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        # 탈퇴한 사용자의 댓글 자리를 맡는 예약 계정(없으면 만듦. 로그인할 수 없음)과 커뮤니티 뒷정리(예전 탈퇴로 남은 신고 등)
        db.execute("INSERT OR IGNORE INTO users(id, salt, hash, sv, created_at) VALUES (?, '', '-', 0, 0)", (GHOST_ID,))
        cm_cleanup(db)
        now = int(time.time() * 1000)
        db.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
        db.execute("DELETE FROM rate_limits WHERE reset_at < ?", (now,))
