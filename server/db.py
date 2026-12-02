"""SQLite 데이터베이스 (server/data/app.db 파일 하나에 모두 저장됩니다)."""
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
  token       TEXT NOT NULL DEFAULT '',    -- (사용 안 함: 예전 확장 연결 코드)
  sv          INTEGER NOT NULL DEFAULT 0,  -- 세션 버전: 비밀번호를 바꾸면 +1 → 예전 세션 무효
  created_at  INTEGER NOT NULL,
  is_admin    INTEGER NOT NULL DEFAULT 0,  -- 관리자(웹의 '관리' 탭). 가입으로는 만들 수 없고 admin_setup으로만 정합니다
  must_change INTEGER NOT NULL DEFAULT 0   -- 관리자가 비밀번호를 초기화함: 다음 로그인 때 새 비밀번호로 바꾸라고 안내
);
CREATE TABLE IF NOT EXISTS sessions (
  hash        TEXT PRIMARY KEY,            -- sha256(세션 값). 원래 값은 저장하지 않습니다
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sv          INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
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
  via             TEXT NOT NULL DEFAULT '',     -- 처음 모은 추적 계정 (예: youtube:채널핸들). 실제 연결은 item_via
  collected_at    INTEGER NOT NULL,             -- 처음 모은 시각(밀리초)
  seen_at         INTEGER NOT NULL DEFAULT 0,   -- 마지막으로 다시 본 시각(밀리초). '글 모두 삭제' 뒤에 다시 모으면 다시 보이게 하는 데 씀
  updated_at      INTEGER NOT NULL DEFAULT 0,   -- 내용(제목·썸네일·날짜 등)이 실제로 바뀐 시각(밀리초). 화면의 글 목록 버전에 씀
  detail          TEXT NOT NULL DEFAULT ''      -- 유튜브 게시물 자세히 보기 내용(JSON: 전체 본문·사진·첨부 영상·작성자 사진). 그 밖의 글은 빈칸
);
-- 글 ↔ 추적 계정 연결. 같은 계정을 사용자마다 다른 이름(@핸들 / 채널 주소)으로 추가해도 각자 글이 보이게 합니다.
CREATE TABLE IF NOT EXISTS item_via (
  item_id         TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  via             TEXT NOT NULL,
  PRIMARY KEY (item_id, via)
);
CREATE INDEX IF NOT EXISTS item_via_via ON item_via(via);
-- 계정 프로필 사진(검색 결과에서 받은 작은 데이터 주소). 모든 사용자·기기가 같이 씁니다.
CREATE TABLE IF NOT EXISTS avatars (
  id              TEXT PRIMARY KEY,             -- 추적 계정 ID (예: x:handle)
  data            TEXT NOT NULL,                -- data:image/...;base64,...
  at              INTEGER NOT NULL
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
  reset_at    INTEGER NOT NULL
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
  tags        TEXT NOT NULL DEFAULT '[]',  -- 태그한 SNS 계정(JSON: [{id, platform, label}]). 거르기는 cm_tags로
  links       TEXT NOT NULL DEFAULT '[]',  -- 링크 주소(JSON)
  imgs        TEXT NOT NULL DEFAULT '[]',  -- 첨부 이미지 열쇠(JSON). 내용은 cm_images
  created_at  INTEGER NOT NULL,            -- 밀리초
  edited_at   INTEGER NOT NULL DEFAULT 0   -- 마지막으로 고친 시각(밀리초). 0이면 고친 적 없음
);
CREATE INDEX IF NOT EXISTS cm_posts_author ON cm_posts(author);
-- 글 ↔ 태그한 계정(예: x:handle). 그룹 커뮤니티는 그 그룹 계정 중 하나라도 태그된 글을 보여 줍니다.
CREATE TABLE IF NOT EXISTS cm_tags (
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  tag         TEXT NOT NULL,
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
  data        BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS cm_images_post ON cm_images(post_id);
-- 사용자별 '어디까지 봤는지'(글·댓글 번호). 기기끼리 같이 씁니다.
--   scope: all(전체 커뮤니티) / g:그룹 ID(그룹 커뮤니티) → 카드의 새 글 수, visit(커뮤니티 화면) → 위쪽 '커뮤니티' 버튼의 새 글 점,
--          notif(댓글 알림, 댓글 번호)
CREATE TABLE IF NOT EXISTS cm_seen (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope       TEXT NOT NULL,
  last_id     INTEGER NOT NULL,
  PRIMARY KEY (user_id, scope)
);
-- 댓글 알림 중 하나씩 읽은 것(알림을 눌러 읽음). 그보다 앞은 cm_seen의 notif(모두 읽음·처음 기준)로 셉니다
CREATE TABLE IF NOT EXISTS cm_notif_read (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id  INTEGER NOT NULL REFERENCES cm_comments(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, comment_id)
) WITHOUT ROWID;
-- 스크랩(나중에 볼 글)
CREATE TABLE IF NOT EXISTS cm_scraps (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
-- 신고. 관리자가 관리 탭에서 지우거나 기각할 때까지 그대로 둡니다(자동으로 숨기지 않음).
CREATE TABLE IF NOT EXISTS cm_reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL REFERENCES cm_posts(id) ON DELETE CASCADE,
  comment_id  INTEGER NOT NULL DEFAULT 0,  -- 0이면 글 신고, 아니면 그 댓글 신고(댓글을 지우면 신고도 지움)
  reporter    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  memo        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  UNIQUE (reporter, post_id, comment_id)
);
"""
SCHEMA_VERSION = 8   # PRAGMA user_version. 한 번만 하면 되는 변환은 이 번호로 건너뜁니다.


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
        db.execute("INSERT OR IGNORE INTO users(id, salt, hash, token, sv, created_at) VALUES (?, '', '-', '', 0, 0)", (GHOST_ID,))
        marks = ",".join("?" * len(keep))
        db.execute(f"DELETE FROM cm_reports WHERE comment_id IN ({marks})", keep)
        db.execute(f"UPDATE cm_comments SET author = ?, deleted = 1, body = '', edited_at = 0 WHERE id IN ({marks})", (GHOST_ID, *keep))
    db.execute("DELETE FROM users WHERE id = ?", (uid,))
    cm_cleanup(db)


def cm_cleanup(db):
    """커뮤니티 뒷정리: 답글이 모두 없어진 '지운 댓글' 자리, 없는 댓글을 가리키는 신고."""
    db.execute("""DELETE FROM cm_comments WHERE deleted = 1
                  AND NOT EXISTS (SELECT 1 FROM cm_comments r WHERE r.parent_id = cm_comments.id)""")
    db.execute("DELETE FROM cm_reports WHERE comment_id != 0 AND comment_id NOT IN (SELECT id FROM cm_comments)")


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
        if ver < SCHEMA_VERSION:
            db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        # 탈퇴한 사용자의 댓글 자리를 맡는 예약 계정(없으면 만듦. 로그인할 수 없음)과 커뮤니티 뒷정리(예전 탈퇴로 남은 신고 등)
        db.execute("INSERT OR IGNORE INTO users(id, salt, hash, token, sv, created_at) VALUES (?, '', '-', '', 0, 0)", (GHOST_ID,))
        cm_cleanup(db)
        now = int(time.time())
        db.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
        db.execute("DELETE FROM rate_limits WHERE reset_at < ?", (now,))
