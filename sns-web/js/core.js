/* API 서버 주소: 화면과 API를 같은 서버(server/main.py)가 제공하므로 같은 주소의 /api를 부릅니다. */
const API_BASE = "";
/* 서버 호출. ms 안에 응답이 없으면 끊고 오류로 알립니다(기본 10초).
   서버가 크롬으로 직접 일하는 요청(계정 검색·게시물 읽기)은 부르는 쪽에서 더 길게 줍니다. */
const API_WAIT = 10000;
const LONG_WAIT = 75000; // 계정 검색·게시물 읽기: 서버가 최대 60초 + 사진 받기까지 기다립니다
// opts.signal: 부르는 쪽이 요청을 끊을 때(검색 취소 등). 끊으면 er.aborted가 붙은 오류를 던집니다.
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

/* 화면 아래쪽 알림(오류·안내). 어느 화면에 있든 보입니다.
   action: { label, fn } 을 주면 알림 안에 버튼(예: 되돌리기)이 붙고, 누를 시간을 주려고 조금 더 오래 떠 있습니다. */
function toast(msg, kind, action) {
  if (!msg) return;
  let box = document.getElementById("toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
  // 같은 문구가 이미 떠 있으면 새로 쌓지 않고 시간만 늘립니다(버튼이 있는 알림은 새로 띄움: 되돌릴 대상이 다를 수 있음).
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

// 계정의 프로필 주소(유튜브 @이름·채널, X, 인스타). 모르면 ""
function profileUrl(a) {
  const h = encodeURIComponent(a.handle || "");
  if (a.platform === "youtube") return a.handle ? "https://www.youtube.com/@" + h : a.channelId ? "https://www.youtube.com/channel/" + a.channelId : "";
  if (a.platform === "x") return a.handle ? "https://x.com/" + h : "";
  if (a.platform === "instagram") return a.handle ? "https://www.instagram.com/" + h + "/" : "";
  return "";
}
// 글자를 클립보드에 복사합니다. 클립보드 API를 못 쓰는 곳(https가 아닌 주소, 창에 초점이 없을 때 등)에서는 예전 방식(execCommand)으로 한 번 더 해 봅니다.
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
/* 오른쪽 "현재 작업" 카드 아래 표시되는 정보 — 여기서 바꾸면 됩니다 */
const WEB_VERSION = "v520";
// 브라우저가 예전 index.html(예전 ?v=)을 쓰고 있으면 화면 뼈대와 새 JS가 짝이 안 맞아 일부 화면이 빕니다.
// 이 파일이 예전 버전 주소로 불렸으면 한 번만 새로고침해서 새 index.html을 받습니다(같은 버전으로는 다시 하지 않음).
(() => {
  const s = document.currentScript;
  if (!s || !s.src || new URL(s.src, location.href).searchParams.get("v") === WEB_VERSION.slice(1)) return;
  try { if (sessionStorage.getItem("snsReloadFor") === WEB_VERSION) return; sessionStorage.setItem("snsReloadFor", WEB_VERSION); } catch (e) { return; }
  location.reload();
})();
const TEAM_NAME = "WebMonster";
// 로고 그림(index.html의 <symbol id="logo">). 검색 매체 메뉴의 '전체'에 씁니다.
const LOGO_SVG = '<svg viewBox="0 0 128 128" aria-hidden="true"><use href="#logo"/></svg>';
const TEAM_GITHUB = "https://github.com/WM-WebMonsters";
const SRC_LABELS = { "youtube-video": "유튜브 영상", "youtube-post": "유튜브 게시물", x: "X", instagram: "인스타" };

/* 이 브라우저에 저장하는 값 중 사용자마다 따로 둘 것(본 글 기록·그룹 사진·즐겨찾기 등)은 아이디별 이름으로 저장합니다.
   같은 브라우저에서 다른 아이디로 로그인해도 서로 섞이지 않습니다. (화면 설정·테마처럼 기기 설정은 공통) */
const PER_USER_KEYS = ["snsSeen", "snsSeenReset", "snsPics", "snsPicAt", "snsFavs", "snsGidKeys"];
let UID0 = "";
try { UID0 = localStorage.getItem("snsUid") || ""; } catch (e) {}
// 없앤 기능(계정 프로필 이미지)이 남긴 값은 지웁니다.
try { Object.keys(localStorage).filter((k) => k === "snsAvatar" || k.startsWith("snsAvatar@")).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
const ukey = (k) => (UID0 ? k + "@" + UID0 : k);
try {
  // 예전 버전(아이디 구분 없이 저장)의 값은 마지막으로 로그인했던 아이디의 것으로 옮깁니다.
  if (UID0) PER_USER_KEYS.forEach((k) => { const v = localStorage.getItem(k); if (v !== null) { if (localStorage.getItem(ukey(k)) === null) localStorage.setItem(ukey(k), v); localStorage.removeItem(k); } });
} catch (e) {}
function lsGet(k, def) { try { const v = localStorage.getItem(ukey(k)); return v === null ? def : v; } catch (e) { return def; } }
function lsSet(k, v) { try { localStorage.setItem(ukey(k), v); } catch (e) { /* 저장 불가 */ } }

let searchPlats = ["youtube", "x", "instagram"]; // 위쪽 글 검색에서 찾을 매체(검색창 왼쪽 동그라미)
try { const v = JSON.parse(localStorage.getItem("snsSearchPlats") || "null"); if (Array.isArray(v)) { const f = v.filter((p) => ["youtube", "x", "instagram"].includes(p)); if (f.length) searchPlats = f; } } catch (e) {}
let acctPlats = ["youtube", "x", "instagram"]; // 계정 찾기 대화 상자에서 찾을 매체
try { const v = JSON.parse(localStorage.getItem("snsAcctPlats") || "null"); if (Array.isArray(v)) { const f = v.filter((p) => ["youtube", "x", "instagram"].includes(p)); if (f.length) acctPlats = f; } } catch (e) {}
let ytMode = "both"; // 유튜브 탭: video(영상만) / both(둘 다) / post(게시물만)
try { const m = localStorage.getItem("snsYtMode"); if (m === "video" || m === "post") ytMode = m; } catch (e) {}
let ytLen = {}; // 유튜브 영상 칸마다(채널 계정 id → long 롱폼만 / short 쇼츠만, 없으면 모두)
try { const m = JSON.parse(localStorage.getItem("snsYtLen") || "{}"); if (m && typeof m === "object" && !Array.isArray(m)) ytLen = m; } catch (e) {}
const tabOf = (s) => (String(s).startsWith("youtube") ? "youtube" : s);
const PLAT_ORDER = ["instagram", "x", "youtube"]; // 표시 순서
function platOrder(a) { return a.slice().sort((p, q) => PLAT_ORDER.indexOf(p) - PLAT_ORDER.indexOf(q)); }
const PLATFORM = { youtube: "유튜브", x: "X", instagram: "인스타" };
const RESERVED = new Set(["home", "explore", "i", "search", "p", "reel", "reels", "accounts", "settings", "messages"]);
const MAX_TRACKED = 30;   // 공지 계정은 세지 않음
// 공지 그룹(서버 notice.py와 같음): 모든 사용자에게 들어 있는 운영 공지 계정(유튜브·X·인스타 하나씩). 지울 수 없고 그룹은 '공지' 고정.
// 보기 방식 nmode: off 완전 숨김 / new 새 공지가 있을 때만 홈에 표시(읽으면 숨김) / always 상시 표시. ntop: 홈 맨 위에
const NOTICE_GROUP = "공지";
const NOTICE_IDS = new Set(["youtube:snscollect_official", "x:snscofficial", "instagram:snscollect_official"]);
const isNotice = (t) => !!t && NOTICE_IDS.has(t.id);
/* ---------- 확인한 글 기록(이어보기) : 연 글을 기록하고, 로그인 중이면 계정에도 저장합니다 ---------- */
const seen = new Set();
try { JSON.parse(lsGet("snsSeen", "[]")).forEach((x) => typeof x === "string" && seen.add(x)); } catch (e) {}
let seenSaveTimer = 0;
// 본 글 기록을 비운 시각(서버 user_state.seen_reset). 서버가 더 늦은 시각을 알려 주면 이 기기의 기록도 버립니다.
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
  if (typeof queueSeen === "function") queueSeen(it.id); // 로그인 상태면 다른 기기에도 반영
  document.querySelectorAll(".card").forEach((c) => { if (c._item && c._item.id === it.id) c.classList.add("seen"); });
  if (typeof renderStories === "function") renderStories(); // 그룹 줄의 '안 읽은 글' 빨간 점
}
// 글 조회 알리기(관리 탭 대시보드의 조회 수, server/stats.py): 글 보기 창으로 연 글만. '모두 읽음'은 조회가 아님.
// 한 사람은 한 글을 한 번만 세므로 이 탭에서 이미 보낸 글은 다시 보내지 않습니다.
const viewSent = new Set();
function sendView(it) {
  if (!sess || !it || !it.id || typeof sapi !== "function") return;
  const k = sess + "|" + it.id;
  if (viewSent.has(k)) return;
  viewSent.add(k);
  sapi("view", { id: it.id }).catch(() => viewSent.delete(k));
}
// 여러 글을 한꺼번에 읽음으로(그룹 줄에서 '모두 읽음'). 새로 읽음 처리한 글 ID 목록을 돌려줍니다(되돌리기에 씀).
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
// '모두 읽음' 되돌리기: 이 기기와 서버의 본 글 기록에서 뺍니다.
function unmarkSeen(ids) {
  const set = new Set(ids);
  if (!set.size) return;
  set.forEach((id) => { seen.delete(id); if (typeof seenQueue !== "undefined") seenQueue.delete(id); });
  saveSeen();
  document.querySelectorAll(".card.seen").forEach((c) => { if (c._item && set.has(c._item.id)) c.classList.remove("seen"); });
  if (typeof renderStories === "function") renderStories();
  // 아직 보내는 중인 '본 글' 기록이 있으면 그게 끝난 뒤에 지웁니다(순서가 바뀌면 지운 기록이 다시 들어감).
  if (sess && typeof sapi === "function") (seenFlushP || Promise.resolve()).catch(() => {}).then(() => sapi("delSeen", { ids: [...set] })).catch(() => {});
}
const $ = (id) => document.getElementById(id);

let refreshing = false; // '지금 최신화'를 요청하는 중
let serverDown = false; // 저장된 로그인으로 들어왔는데 서버에 닿지 않음(홈 화면의 안내 문구를 '불러오는 중' 대신 '연결할 수 없음'으로)
const loadingText = () => (serverDown ? "지금은 서버에 연결할 수 없습니다. 서버가 다시 켜지면 자동으로 이어집니다." : "글을 불러오는 중…");
let trackedHold = 0; // 추적 계정을 서버에 저장하는 중이면, 그 사이 도착한 옛 목록이 화면 목록을 덮어쓰지 않게 막는 시각
let winDays = 30, items = [], settings = {}, tracked = [], checkStatus = {}, nextAuto = 0;
// 그룹 목록(서버 groups.py): [{id, name, members: [{id, hidden?, ytOff?}]}], 맨 앞은 공지 그룹. 늘 새 배열로 바꿔 끼웁니다(list.js의 peopleMap이 다시 계산)
let groupList = [];
let selKeys = []; // 계정 관리에서 고른 계정 ID(누른 순서). 어디서 고르든 계정 단위, manage.js
let isAdmin = false; // 관리자로 로그인했으면 왼쪽에 '관리' 탭(js/admin.js)
let personFocus = "", personPlat = "", activeTab = "people", connected = false, polling = null;

function el(tag, props = {}, children = []) {
  const n = document.createElement(tag);
  // 글자 입력칸은 브라우저 자동완성(저장된 아이디·검색 기록)을 끕니다. 로그인 칸(index.html)만 예외
  if ((tag === "input" || tag === "textarea") && !("autocomplete" in props)) n.setAttribute("autocomplete", "off");
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") n.textContent = v; else if (k === "class") n.className = v; else n.setAttribute(k, v);
  }
  children.forEach((c) => n.appendChild(c));
  return n;
}
