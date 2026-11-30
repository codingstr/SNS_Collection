/* ---------- 서버 연결 : 글 목록·추적 계정·수집 요청을 서버의 /api/call로 보냅니다 ---------- */
// call(op, payload, waitMs) → 서버가 돌려준 result. op 종류는 server/api_call.py를 보세요.
// waitMs: 응답을 기다릴 최대 시간(기본 10초). 계정 검색·게시물 읽기는 LONG_WAIT로 길게 줍니다.
// opts: { signal } 요청을 도중에 끊을 때, { keepalive } 페이지를 떠나는 중에도 보낼 때
const CHANGING_OPS = ["set", "checkNow", "clearItems", "cancelCheck"];
async function call(op, payload, waitMs, opts) {
  const used = sess;
  const r = await apiPost("/api/call", { session: used, op, payload: payload || {} }, waitMs, opts);
  if (r.status === 401) throw sessionLost(used);
  let j;
  try { j = await r.json(); } catch (e) { const er = new Error("서버에 연결할 수 없습니다(서버 PC가 꺼져 있을 수 있습니다)."); er.offline = true; throw er; }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  // 내용을 바꾸는 요청 뒤에는 곧바로 서버 상태를 다시 읽습니다(평소 다시 읽는 간격이 30초라서).
  // 수집이 시작됐으면 다시 읽는 간격을 3초로 바꿉니다.
  if (CHANGING_OPS.includes(op) && connected) {
    setTimeout(() => refresh().then(() => { if (checkStatus && checkStatus.running) startPolling(); }).catch(() => {}), 300);
  }
  return j.result;
}
// 로그인 세션이 끝났을 때(다른 기기에서 비밀번호 변경, 30일 지남 등): 다시 로그인하도록 로그인 화면으로 돌아갑니다.
// 그 사이 이 기기에서 세션을 새로 받았다면(비밀번호 변경 직후 등) 옛 요청의 실패는 무시합니다.
function sessionLost(used) {
  const er = new Error("로그인이 필요합니다.");
  er.authLost = true;
  if (used && used === sess) {
    clearTimeout(polling); pollGen++;
    try { sessionStorage.setItem("snsAuthMsg", "로그인이 만료되었습니다. 다시 로그인해 주세요."); } catch (e) {}
    setSess("");
    location.reload();
  }
  return er;
}

// 화면 전환: 홈(글 모아보기) ↔ 커뮤니티 ↔ 추적 계정 관리 ↔ 관리(관리자만) — 홈 말고는 따로 분리된 화면
let page = "home";
function applyPage() {
  if (!connected && (page === "manage" || page === "community")) page = "home";
  if ((!connected || !isAdmin) && page === "admin") page = "home";
  const manage = connected && page === "manage", adminOn = page === "admin", comm = connected && page === "community";
  const wasAdmin = !$("adminPanel").hidden, wasComm = !$("communityPanel").hidden, wasManage = !$("trackPanel").hidden;
  $("trackPanel").hidden = !manage;
  $("adminPanel").hidden = !adminOn;
  $("communityPanel").hidden = !comm;
  document.querySelector(".layout main").hidden = manage || adminOn || comm;
  $("navManage").hidden = !connected;
  $("navCommunity").hidden = !connected;
  $("navAdmin").hidden = !(connected && isAdmin);
  $("navHome").classList.toggle("on", !manage && !adminOn && !comm && page !== "fav");
  $("navCommunity").classList.toggle("on", comm);
  $("navFav").classList.toggle("on", page === "fav");
  $("navManage").classList.toggle("on", manage);
  $("navAdmin").classList.toggle("on", adminOn);
  if (adminOn !== wasAdmin && typeof adminShown === "function") adminShown(adminOn);
  if (comm !== wasComm && typeof cmShown === "function") cmShown(comm);
  // 추적 계정 관리 화면을 떠나면 그 화면에서 고른 계정·그룹을 모두 풉니다(다시 들어오면 아무것도 안 고른 상태)
  if (wasManage && !manage && selKeys.length) { selKeys = []; if (typeof renderTracked === "function") renderTracked(); }
  // 커뮤니티·추적 계정 관리·관리자 화면에서는 위쪽 글 검색 결과를 검색창 아래 상자에 보여 줍니다(홈 글 목록은 거르지 않음)
  if (typeof setSearchMode === "function") setSearchMode(manage || adminOn || comm);
}
// 위쪽 글 검색 결과를 검색창 아래 상자에 보여 주는 화면인지(홈·즐겨찾기 밖. 그때는 입력해도 홈 글 목록을 거르지 않음)
const searchAcctOnly = () => connected && (page === "manage" || page === "community" || page === "admin");

/* ---------- 화면 주소 ----------
   홈은 주소 없음 · #fav 즐겨찾기 · #manage 추적 계정 관리 · #admin 관리(관리자 탭은 주소 없이 화면 안에서만 바꿈) · #c/… 커뮤니티(자세한 주소는 community.js의 cmHash)
   - 화면을 옮기면 새 기록을 남겨(pushState) 뒤로 가기로 이전 화면에 돌아갑니다. 커뮤니티 안의 이동도 같은 기록을 씁니다.
   - 서버와 연결되기 전(로그인 전·서버 꺼짐)에는 주소를 건드리지 않습니다. 그동안 화면은 홈으로 보이지만 주소는 그대로 남아,
     연결되면(처음·로그인 뒤·다시 연결) 주소대로 화면을 엽니다(applyRoute). 관리자 여부도 그 전에 알게 됩니다(account.js의 setAdmin).
   - 열 수 없는 주소(관리자가 아닌데 #admin, 모르는 주소)는 실제로 보이는 화면의 주소로 고칩니다. */
const PAGE_HASH = { fav: "#fav", manage: "#manage", admin: "#admin" };
let lastRouteHash = location.hash || "";
function pageHash() { return page === "community" && typeof cmHash === "function" ? cmHash() : PAGE_HASH[page] || ""; }
// 지금 화면을 주소에 적습니다. push: 새 기록으로(뒤로 가기로 돌아올 수 있게) / 아니면 지금 기록을 바꿈
function syncRoute(push) {
  if (!connected) return;
  const h = pageHash();
  lastRouteHash = h;
  if ((location.hash || "") === h) return;
  try { history[push ? "pushState" : "replaceState"](null, "", h || location.pathname + location.search); } catch (e) {}
}
// 화면 이동(왼쪽 버튼 등)
function goPage(p) { page = p; applyPage(); syncRoute(true); }
// 홈·즐겨찾기로 들어갈 때 화면 상태(즐겨찾기는 사람별 보기에서 시작)
function enterListPage(p) {
  if (p === "fav") { activeTab = "people"; personFocus = ""; personPlat = ""; }
  page = p; applyPage(); renderList(); window.scrollTo(0, 0);
}
// 주소대로 화면을 엽니다: 연결됐을 때(store.js) · 뒤로/앞으로 가기 · 주소창에 직접 입력
function applyRoute() {
  if (!connected) return;
  const h = location.hash || "";
  lastRouteHash = h;
  if (h === pageHash() && (page !== "admin" || isAdmin)) { applyPage(); return; }   // 이미 그 화면(다시 연결 등): 보던 상태 그대로
  if (/^#c(\/|$)/.test(h) && typeof cmApplyHash === "function") { cmApplyHash(); return; }
  const p = h === "#fav" ? "fav" : h === "#manage" ? "manage" : h === "#admin" ? "admin" : "home";
  if (p === "home" || p === "fav") enterListPage(p);
  else { page = p; applyPage(); window.scrollTo(0, 0); }
  syncRoute(false);   // 열 수 없는 화면이었으면(관리자 아님 등) 주소를 실제 화면으로 고침
}
function onRouteNav() {
  if ((location.hash || "") === lastRouteHash) return;   // 우리가 바꾼 주소(또는 hashchange·popstate가 둘 다 온 경우)
  applyRoute();
}
window.addEventListener("hashchange", onRouteNav);
window.addEventListener("popstate", onRouteNav);
function setConn(ok) {
  connected = ok;
  if (ok) serverDown = false;
  if (!ok) { $("loginBar").hidden = true; }
  $("connectPanel").hidden = ok;
  $("connAcct").hidden = !ok && !sess;
  applyPage();
  $("checkNow").hidden = false; $("checkNow").classList.toggle("off", !ok); // 새로고침 버튼은 항상 보이고, 가운데 점이 연결 상태(초록=연결됨)를 알려 줍니다
  updateConnText();
}
function updateConnText() {
  $("dot").className = "dot" + (connected ? " on" : "");
  if (connected) $("connText").textContent = "서버와 연결됨 · 글 " + items.length + "건";
  else $("connText").textContent = sess ? "서버와 연결되지 않았습니다. 잠시 뒤 다시 시도합니다." : "로그인하면 서버와 연결됩니다.";
  $("dot").title = $("connText").textContent;
}

/* ---------- 매체 아이콘 · 서버 테스트 계정 로그인 상태 ---------- */
const LOGIN_PLATS = ["youtube", "x", "instagram"];
// 아이콘을 하나도 못 불러왔을 때 대신 그리는 흰 기호(바탕은 매체 색, style.css의 .pg.fb). 글자 기호는 글꼴마다 모양·크기가 달라 그림으로 둡니다.
const PGLYPH = {
  youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 7.2v9.6l7.6-4.8z" fill="#fff"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 7.5l9 9M16.5 7.5l-9 9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="#fff" stroke-width="2"/><circle cx="15.6" cy="8.4" r="1" fill="#fff"/></svg>',
};
// 각 매체의 실제 아이콘(파비콘)을 불러옵니다. 못 불러오면 매체 색 동그라미 안의 기호로 대신합니다.
const PLOCAL = { youtube: "img/youtube.png", x: "img/x.png", instagram: "img/instagram.png" };
const PDOMAIN = { youtube: "youtube.com", x: "x.com", instagram: "instagram.com" };
function pIcon(p) {
  const wrap = el("span", { class: "pg" });
  const d = PDOMAIN[p];
  // 여러 곳에서 차례로 시도합니다. 모두 실패하면 기호로 대신합니다.
  const srcs = [
    PLOCAL[p],
    "https://www.google.com/s2/favicons?domain=" + d + "&sz=128",
    "https://icons.duckduckgo.com/ip3/" + d + ".ico",
  ];
  let i = 0;
  const img = el("img", { alt: "", referrerpolicy: "no-referrer", draggable: "false" });
  img.addEventListener("error", () => { if (++i < srcs.length) img.src = srcs[i]; else { img.remove(); wrap.classList.add("fb"); wrap.dataset.p = p; wrap.innerHTML = PGLYPH[p] || ""; } });
  img.src = srcs[0];
  wrap.appendChild(img);
  return wrap;
}
let loginState = {}, loginAsked = false;
// 서버 테스트 계정이 로그인되어 있지 않아 수집할 수 없는 매체. 유튜브 채널은 로그인 없이도 수집됩니다.
const loggedOut = (p) => p !== "youtube" && !!(loginState[p] && loginState[p].loggedIn === false);
const LOGIN_HELP = (p) => "서버의 " + PLATFORM[p] + " 수집용 테스트 계정이 로그인되어 있지 않아 " + PLATFORM[p] + " 글을 모을 수 없습니다. 관리자가 서버 PC에서 login_setup.bat " + p + " 로 로그인해야 합니다.";
// X·인스타의 '계정 찾기'는 수집용과 다른 검색용 계정(x-search, instagram-search)으로 합니다.
const SEARCH_ACCT = { x: "x-search", instagram: "instagram-search" };
const searchLoggedOut = (p) => !!SEARCH_ACCT[p] && !!(loginState[SEARCH_ACCT[p]] && loginState[SEARCH_ACCT[p]].loggedIn === false);
const SEARCH_LOGIN_HELP = (p) => "서버의 " + PLATFORM[p] + " 검색용 테스트 계정이 로그인되어 있지 않아 이름으로 찾을 수 없습니다(@아이디·프로필 주소로는 바로 추가할 수 있습니다). 관리자가 서버 PC에서 login_setup.bat " + SEARCH_ACCT[p] + " 로 로그인해야 합니다.";
let loginRecheckAt = {};
function renderLogin() {
  const bar = $("loginBar");
  bar.textContent = "";
  bar.hidden = !connected;
  if (!connected) return;
  // 매체 아이콘 버튼
  //  · 서버 테스트 계정이 로그인 안 됨(X·인스타): 회색 (누르면 안내 + 다시 확인)
  //  · 그 밖: 수집 켜짐 = 선명 / 수집 꺼짐 = 흐리게 (누를 때마다 켜고 끔)
  LOGIN_PLATS.forEach((p) => {
    const out = loggedOut(p);
    const collect = settings[p] !== false;
    const cls = "lb pi pi-" + p + (out ? " nl" : collect ? " go" : " stop");
    const tip = PLATFORM[p] + (out ? " · 서버 테스트 계정 로그인 필요 (눌러서 다시 확인)" : collect ? " · 수집 켜짐 (눌러서 끄기)" : " · 수집 꺼짐 (눌러서 켜기)");
    const b = el("button", { type: "button", class: cls, "aria-label": tip, title: tip, "aria-pressed": out ? "false" : String(collect) });
    b.appendChild(pIcon(p));   // 다른 곳과 같은 기본 매체 아이콘
    b.addEventListener("click", async () => {
      if (out) {
        toast(LOGIN_HELP(p), "error");
        if (Date.now() - (loginRecheckAt[p] || 0) > 20000) { loginRecheckAt[p] = Date.now(); call("checkLogin", { platforms: [p] }).catch(() => {}); }
        return;
      }
      settings = { ...settings, [p]: !collect };
      renderLogin();
      try { await call("set", { settings }); toast(PLATFORM[p] + " 수집을 " + (!collect ? "켰습니다." : "껐습니다.")); }
      catch (e) { settings = { ...settings, [p]: collect }; renderLogin(); showErr(e); }
    });
    bar.appendChild(b);
  });
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeViewer(); });
