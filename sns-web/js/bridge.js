/* ---------- 서버 연결 (/api/call) ---------- */
// call(op, payload, waitMs) → result (op는 server/api_call.py)
// opts: { signal, keepalive }
const CHANGING_OPS = ["set", "checkNow", "clearItems", "cancelCheck"];
async function call(op, payload, waitMs, opts) {
  const used = sess;
  const r = await apiPost("/api/call", { session: used, op, payload: payload || {} }, waitMs, opts);
  if (r.status === 401) throw sessionLost(used);
  let j;
  try { j = await r.json(); } catch (e) { const er = new Error("서버에 연결할 수 없습니다(서버 PC가 꺼져 있을 수 있습니다)."); er.offline = true; throw er; }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  // 바꾸는 요청 뒤에는 곧바로 상태 다시 읽기 (수집 시작이면 3초 간격)
  if (CHANGING_OPS.includes(op) && connected) {
    setTimeout(() => refresh().then(() => { if (checkStatus && checkStatus.running) startPolling(); }).catch(() => {}), 300);
  }
  return j.result;
}
// 세션 만료: 로그인 화면으로
// 그사이 새 세션을 받았으면 무시
function sessionLost(used) {
  const er = new Error("로그인이 필요합니다.");
  er.authLost = true;
  if (used && used === sess) {
    clearTimeout(polling); pollGen++;
    // 다른 탭이 새 세션을 저장했으면(비밀번호 변경·다시 로그인) 지우지 않고 그 세션으로 다시 열기
    if (!otherTabSess(used)) {
      try { sessionStorage.setItem("snsAuthMsg", "로그인이 만료되었습니다. 다시 로그인해 주세요."); } catch (e) {}
      setSess("");
    }
    location.reload();
  }
  return er;
}

// 화면 전환: 홈 · 커뮤니티 · 추적 계정 관리 · 관리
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
  // 관리 화면을 떠나면 선택 해제
  if (wasManage && !manage && selKeys.length) { selKeys = []; if (typeof renderTracked === "function") renderTracked(); }
  // 홈 밖에서는 글 검색 결과를 검색창 아래 상자에
  if (typeof setSearchMode === "function") setSearchMode(manage || adminOn || comm);
}
// 글 검색 결과를 상자에 보여 주는 화면인지
const searchAcctOnly = () => connected && (page === "manage" || page === "community" || page === "admin");

/* ---------- 화면 주소 (#fav, #manage, #admin, #c/…) ---------- */
const PAGE_HASH = { fav: "#fav", manage: "#manage", admin: "#admin" };
let lastRouteHash = location.hash || "";
function pageHash() { return page === "community" && typeof cmHash === "function" ? cmHash() : PAGE_HASH[page] || ""; }
// 지금 화면을 주소에 (push면 새 기록)
function syncRoute(push) {
  if (!connected) return;
  const h = pageHash();
  lastRouteHash = h;
  if ((location.hash || "") === h) return;
  try { history[push ? "pushState" : "replaceState"](null, "", h || location.pathname + location.search); } catch (e) {}
}
// 화면 이동
function goPage(p) { page = p; applyPage(); syncRoute(true); }
// 홈·즐겨찾기 들어갈 때 상태
function enterListPage(p) {
  if (p === "fav") { activeTab = "people"; personFocus = ""; personPlat = ""; }
  page = p; applyPage(); renderList(); window.scrollTo(0, 0);
}
// 주소대로 화면 열기
function applyRoute() {
  if (!connected) return;
  const h = location.hash || "";
  lastRouteHash = h;
  if (h === pageHash() && (page !== "admin" || isAdmin)) { applyPage(); return; }   // 이미 그 화면
  if (/^#c(\/|$)/.test(h) && typeof cmApplyHash === "function") { cmApplyHash(); return; }
  const p = h === "#fav" ? "fav" : h === "#manage" ? "manage" : h === "#admin" ? "admin" : "home";
  if (p === "home" || p === "fav") enterListPage(p);
  else { page = p; applyPage(); window.scrollTo(0, 0); }
  syncRoute(false);   // 열 수 없는 화면이면 주소 고침
}
function onRouteNav() {
  if ((location.hash || "") === lastRouteHash) return;   // 우리가 바꾼 주소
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
  $("checkNow").hidden = false; $("checkNow").classList.toggle("off", !ok); // 점 색 = 연결 상태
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
// 아이콘을 못 불러왔을 때 대신 그리는 기호
const PGLYPH = {
  youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 7.2v9.6l7.6-4.8z" fill="#fff"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 7.5l9 9M16.5 7.5l-9 9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="5.5" width="13" height="13" rx="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="#fff" stroke-width="2"/><circle cx="15.6" cy="8.4" r="1" fill="#fff"/></svg>',
};
// 매체 아이콘 (파비콘, 실패하면 기호)
const PLOCAL = { youtube: "img/youtube.png", x: "img/x.png", instagram: "img/instagram.png" };
const PDOMAIN = { youtube: "youtube.com", x: "x.com", instagram: "instagram.com" };
function pIcon(p) {
  const wrap = el("span", { class: "pg" });
  const d = PDOMAIN[p];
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
// 수집용 테스트 계정 로그아웃 (유튜브 제외)
const loggedOut = (p) => p !== "youtube" && !!(loginState[p] && loginState[p].loggedIn === false);
const LOGIN_HELP = (p) => "서버의 " + PLATFORM[p] + " 수집용 테스트 계정이 로그인되어 있지 않아 " + PLATFORM[p] + " 글을 모을 수 없습니다. 관리자가 서버 PC에서 login_setup.bat " + p + " 로 로그인해야 합니다.";
// 계정 찾기는 검색용 계정
const SEARCH_ACCT = { x: "x-search", instagram: "instagram-search" };
const searchLoggedOut = (p) => !!SEARCH_ACCT[p] && !!(loginState[SEARCH_ACCT[p]] && loginState[SEARCH_ACCT[p]].loggedIn === false);
const SEARCH_LOGIN_HELP = (p) => "서버의 " + PLATFORM[p] + " 검색용 테스트 계정이 로그인되어 있지 않아 이름으로 찾을 수 없습니다(@아이디·프로필 주소로는 바로 추가할 수 있습니다). 관리자가 서버 PC에서 login_setup.bat " + SEARCH_ACCT[p] + " 로 로그인해야 합니다.";
let loginRecheckAt = {};
function renderLogin() {
  const bar = $("loginBar");
  bar.textContent = "";
  bar.hidden = !connected;
  if (!connected) return;
  // 매체 아이콘 버튼: 로그아웃이면 회색, 수집 켜짐/꺼짐은 선명/흐리게
  LOGIN_PLATS.forEach((p) => {
    const out = loggedOut(p);
    const collect = settings[p] !== false;
    const cls = "lb pi pi-" + p + (out ? " nl" : collect ? " go" : " stop");
    const tip = PLATFORM[p] + (out ? " · 서버 테스트 계정 로그인 필요 (눌러서 다시 확인)" : collect ? " · 수집 켜짐 (눌러서 끄기)" : " · 수집 꺼짐 (눌러서 켜기)");
    const b = el("button", { type: "button", class: cls, "aria-label": tip, title: tip, "aria-pressed": out ? "false" : String(collect) });
    b.appendChild(pIcon(p));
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
