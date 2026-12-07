/* API 주소: 같은 서버의 /api */
const API_BASE = "";
/* 서버 호출 (기본 10초 제한, 검색·게시물 읽기는 더 길게) */
const API_WAIT = 10000;
const LONG_WAIT = 75000; // 검색·게시물 읽기용
// opts.signal로 요청 취소
async function apiPost(path, obj, ms, opts) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || API_WAIT);
  const outer = opts && opts.signal;
  const onOuter = () => ctl.abort();
  if (outer) { if (outer.aborted) ctl.abort(); else outer.addEventListener("abort", onOuter); }
  try {
    return await fetch(API_BASE + path, { method: "POST", headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "1" }, body: JSON.stringify(obj), signal: ctl.signal, keepalive: !!(opts && opts.keepalive) });
  } catch (e) {
    if (outer && outer.aborted) { const er = new Error("요청을 취소했습니다."); er.aborted = true; throw er; }
    const late = ctl.signal.aborted;
    const er = new Error(late ? "서버 응답이 너무 늦습니다. 잠시 뒤 다시 시도하세요." : "서버에 연결할 수 없습니다.");
    er.offline = true; er.timeout = late; throw er;
  } finally { clearTimeout(t); if (outer) outer.removeEventListener("abort", onOuter); }
}

/* 화면 아래 알림. action: {label, fn}이면 버튼 붙음 */
function toast(msg, kind, action) {
  if (!msg) return;
  let box = document.getElementById("toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
  // 같은 문구면 시간만 늘림
  const same = action ? null : Array.from(box.children).find((n) => n.dataset.msg === msg && !n._action);
  const n = same || document.createElement("div");
  if (!same) {
    n.className = "toast" + (kind === "error" ? " err" : "") + (action ? " act" : "");
    n.dataset.msg = msg;
    n._action = !!action;
    const t = document.createElement("span"); t.textContent = msg;
    const x = document.createElement("button"); x.type = "button"; x.className = "tx"; x.textContent = "×"; x.setAttribute("aria-label", "알림 닫기");
    x.addEventListener("click", () => n.remove());
    n.append(t);
    if (action) {
      const a = document.createElement("button"); a.type = "button"; a.className = "ta"; a.textContent = action.label;
      a.addEventListener("click", () => { n.remove(); try { action.fn(); } catch (e) { /* 무시 */ } });
      n.append(a);
    }
    n.append(x);
    box.appendChild(n);
    while (box.children.length > 4) box.firstChild.remove();
  }
  clearTimeout(n._t);
  n._t = setTimeout(() => n.remove(), action ? 9000 : kind === "error" ? 7000 : 4500);
}

// 계정 프로필 주소
function profileUrl(a) {
  const h = encodeURIComponent(a.handle || "");
  if (a.platform === "youtube") return a.handle ? "https://www.youtube.com/@" + h : a.channelId ? "https://www.youtube.com/channel/" + a.channelId : "";
  if (a.platform === "x") return a.handle ? "https://x.com/" + h : "";
  if (a.platform === "instagram") return a.handle ? "https://www.instagram.com/" + h + "/" : "";
  return "";
}
// 클립보드 복사 (안 되면 execCommand)
async function copyText(s) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(s); return true; } } catch (e) { /* 아래 방식으로 */ }
  const ta = document.createElement("textarea");
  ta.value = s; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  const prev = document.activeElement;
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
  ta.remove();
  if (prev && prev.focus) prev.focus({ preventScroll: true });
  return ok;
}

const LABELS = { people: "사람별", youtube: "유튜브", x: "X", instagram: "인스타" };
/* 오른쪽 카드 아래 정보 (버전·팀) */
const WEB_VERSION = "v524";
// 예전 index.html로 불렸으면 한 번만 새로고침
(() => {
  const s = document.currentScript;
  if (!s || !s.src || new URL(s.src, location.href).searchParams.get("v") === WEB_VERSION.slice(1)) return;
  try { if (sessionStorage.getItem("snsReloadFor") === WEB_VERSION) return; sessionStorage.setItem("snsReloadFor", WEB_VERSION); } catch (e) { return; }
  location.reload();
})();
const TEAM_NAME = "WebMonster";
// 로고 그림
const LOGO_SVG = '<svg viewBox="0 0 128 128" aria-hidden="true"><use href="#logo"/></svg>';
const TEAM_GITHUB = "https://github.com/WM-WebMonsters";
const SRC_LABELS = { "youtube-video": "유튜브 영상", "youtube-post": "유튜브 게시물", x: "X", instagram: "인스타" };

/* 사용자별 저장값은 아이디별 키로 (기기 설정은 공통) */
const PER_USER_KEYS = ["snsSeen", "snsSeenReset", "snsPics", "snsPicAt", "snsFavs", "snsGidKeys", "snsBorn"];
let UID0 = "";
try { UID0 = localStorage.getItem("snsUid") || ""; } catch (e) {}
// 없앤 기능의 값 정리
try { Object.keys(localStorage).filter((k) => k === "snsAvatar" || k.startsWith("snsAvatar@")).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
const ukey = (k) => (UID0 ? k + "@" + UID0 : k);
try {
  // 예전 값 옮기기
  if (UID0) PER_USER_KEYS.forEach((k) => { const v = localStorage.getItem(k); if (v !== null) { if (localStorage.getItem(ukey(k)) === null) localStorage.setItem(ukey(k), v); localStorage.removeItem(k); } });
} catch (e) {}
function lsGet(k, def) { try { const v = localStorage.getItem(ukey(k)); return v === null ? def : v; } catch (e) { return def; } }
function lsSet(k, v) { try { localStorage.setItem(ukey(k), v); } catch (e) { /* 저장 불가 */ } }

let searchPlats = ["youtube", "x", "instagram"]; // 글 검색 매체
try { const v = JSON.parse(localStorage.getItem("snsSearchPlats") || "null"); if (Array.isArray(v)) { const f = v.filter((p) => ["youtube", "x", "instagram"].includes(p)); if (f.length) searchPlats = f; } } catch (e) {}
let acctPlats = ["youtube", "x", "instagram"]; // 계정 찾기 매체
try { const v = JSON.parse(localStorage.getItem("snsAcctPlats") || "null"); if (Array.isArray(v)) { const f = v.filter((p) => ["youtube", "x", "instagram"].includes(p)); if (f.length) acctPlats = f; } } catch (e) {}
let ytMode = "both"; // video / both / post
try { const m = localStorage.getItem("snsYtMode"); if (m === "video" || m === "post") ytMode = m; } catch (e) {}
let ytLen = {}; // 채널별 long / short
try { const m = JSON.parse(localStorage.getItem("snsYtLen") || "{}"); if (m && typeof m === "object" && !Array.isArray(m)) ytLen = m; } catch (e) {}
const tabOf = (s) => (String(s).startsWith("youtube") ? "youtube" : s);
const PLAT_ORDER = ["instagram", "x", "youtube"];
function platOrder(a) { return a.slice().sort((p, q) => PLAT_ORDER.indexOf(p) - PLAT_ORDER.indexOf(q)); }
const PLATFORM = { youtube: "유튜브", x: "X", instagram: "인스타" };
const RESERVED = new Set(["home", "explore", "i", "search", "p", "reel", "reels", "accounts", "settings", "messages"]);
const MAX_TRACKED = 30;   // 공지 계정은 세지 않음
// 공지 그룹 (server/notice.py와 같음)
// nmode: off / new / always, ntop: 홈 맨 위
const NOTICE_GROUP = "공지";
const NOTICE_IDS = new Set(["youtube:snscollect_official", "x:snscofficial", "instagram:snscollect_official"]);
const isNotice = (t) => !!t && NOTICE_IDS.has(t.id);
/* ---------- 본 글 기록 ---------- */
const seen = new Set();
try { JSON.parse(lsGet("snsSeen", "[]")).forEach((x) => typeof x === "string" && seen.add(x)); } catch (e) {}
let seenSaveTimer = 0;
// 서버가 본 글 기록을 비운 시각
let seenReset = Number(lsGet("snsSeenReset", "0")) || 0;
function applySeenReset(at) {
  if (!(at > seenReset)) return false;
  seenReset = at;
  lsSet("snsSeenReset", String(at));
  seen.clear();
  if (typeof seenQueue !== "undefined") seenQueue.clear();
  clearTimeout(seenSaveTimer);
  lsSet("snsSeen", "[]");
  document.querySelectorAll(".card.seen").forEach((c) => c.classList.remove("seen"));
  if (typeof renderStories === "function") renderStories();
  return true;
}
function saveSeen() {
  clearTimeout(seenSaveTimer);
  seenSaveTimer = setTimeout(() => lsSet("snsSeen", JSON.stringify([...seen].slice(-8000))), 400);
}
function markSeen(it) {
  if (!it || !it.id || seen.has(it.id)) return;
  seen.add(it.id);
  saveSeen();
  if (typeof queueSeen === "function") queueSeen(it.id); // 다른 기기에도 반영
  document.querySelectorAll(".card").forEach((c) => { if (c._item && c._item.id === it.id) c.classList.add("seen"); });
  if (typeof renderStories === "function") renderStories(); // 안 읽은 글 점
}
// 글 조회 알림 (대시보드용, 탭마다 한 번)
const viewSent = new Set();
function sendView(it) {
  if (!sess || !it || !it.id || typeof sapi !== "function") return;
  const k = sess + "|" + it.id;
  if (viewSent.has(k)) return;
  viewSent.add(k);
  sapi("view", { id: it.id }).catch(() => viewSent.delete(k));
}
// 여러 글 읽음 → 새로 읽음 처리한 ID
function markSeenMany(ids) {
  const done = [];
  ids.forEach((id) => {
    if (!id || seen.has(id)) return;
    seen.add(id); done.push(id);
    if (typeof queueSeen === "function") queueSeen(id);
  });
  if (!done.length) return done;
  saveSeen();
  document.querySelectorAll(".card").forEach((c) => { if (c._item && seen.has(c._item.id)) c.classList.add("seen"); });
  if (typeof renderStories === "function") renderStories();
  return done;
}
// 모두 읽음 되돌리기
function unmarkSeen(ids) {
  const set = new Set(ids);
  if (!set.size) return;
  set.forEach((id) => { seen.delete(id); if (typeof seenQueue !== "undefined") seenQueue.delete(id); });
  saveSeen();
  document.querySelectorAll(".card.seen").forEach((c) => { if (c._item && set.has(c._item.id)) c.classList.remove("seen"); });
  if (typeof renderStories === "function") renderStories();
  // 보내는 중인 기록이 끝난 뒤 삭제
  if (sess && typeof sapi === "function") (seenFlushP || Promise.resolve()).catch(() => {}).then(() => sapi("delSeen", { ids: [...set] })).catch(() => {});
}
const $ = (id) => document.getElementById(id);

let refreshing = false;
let serverDown = false; // 서버 연결 안 됨
const loadingText = () => (serverDown ? "지금은 서버에 연결할 수 없습니다. 서버가 다시 켜지면 자동으로 이어집니다." : "글을 불러오는 중…");
let trackedHold = 0; // 추적 계정 저장 중 (옛 목록 무시)
let winDays = 30, items = [], settings = {}, tracked = [], checkStatus = {}, nextAuto = 0;
// 그룹 목록 (서버 groups.py), 맨 앞은 공지
let groupList = [];
let selKeys = []; // 고른 계정 ID (manage.js)
let isAdmin = false;
let personFocus = "", personPlat = "", activeTab = "people", connected = false, polling = null;

function el(tag, props = {}, children = []) {
  const n = document.createElement(tag);
  // 자동완성 끔 (로그인 칸 제외)
  if ((tag === "input" || tag === "textarea") && !("autocomplete" in props)) n.setAttribute("autocomplete", "off");
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") n.textContent = v; else if (k === "class") n.className = v; else n.setAttribute(k, v);
  }
  children.forEach((c) => n.appendChild(c));
  return n;
}
