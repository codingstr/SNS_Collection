/* ---------- 커뮤니티 (모든 사용자가 같이 보는 게시판) ----------
서버 /api/community에 저장. 주소 #c/…로 보던 화면 유지.
태그는 SNS 계정 ID라 같은 계정을 추적하는 다른 사용자의 그룹 커뮤니티에도 보임. */
const CM_CATS = ["일반", "질문", "소식"];
const CM_NOTICE = "공지", CM_HOT = "인기글";
const CM_REASONS = ["스팸·광고", "욕설·비방", "부적절한 내용", "기타"];
const CM_IMG_MAX = 4, CM_IMG_SIDE = 1280, CM_IMG_BYTES = 650000, CM_LINK_MAX = 5, CM_TAG_MAX = 20;
const CM_BUBBLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.5 11.5a9.5 9.5 0 01-13.8 8.5L2.5 21.5 4 16.6A9.5 9.5 0 1121.5 11.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// 스크랩 별
const CM_STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c.4 0 .8.2 1 .6l2 4.1 4.5.7c.9.1 1.2 1.2.6 1.8l-3.3 3.2.8 4.5c.2.9-.8 1.6-1.6 1.2L12 17.5l-4 2.1c-.8.4-1.8-.3-1.6-1.2l.8-4.5-3.3-3.2c-.6-.6-.3-1.7.6-1.8l4.5-.7 2-4.1c.2-.4.6-.6 1-.6z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const CM_STAR_O = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c.4 0 .8.2 1 .6l2 4.1 4.5.7c.9.1 1.2 1.2.6 1.8l-3.3 3.2.8 4.5c.2.9-.8 1.6-1.6 1.2L12 17.5l-4 2.1c-.8.4-1.8-.3-1.6-1.2l.8-4.5-3.3-3.2c-.6-.6-.3-1.7.6-1.8l4.5-.7 2-4.1c.2-.4.6-.6 1-.6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

// cmView: list / all / grp / post
let cmView = { t: "list" }, cmCat = "", cmQ = "", cmPosts = [], cmHot = [], cmMore = false, cmCounts = {};
let cmOpenId = 0, cmCmts = {}, cmReply = null, cmDraft = {}, cmMe = "", cmAdmin = false, cmHotMin = 3, cmSum = null, cmGen = 0;
let cmTagF = null, cmTags = null, cmTagOpen = false, cmSeenBefore = Infinity, cmEditCmt = 0, cmFocusCmt = 0, cmMissing = "";
let cmBadge = { notif: 0, newPosts: false, reports: 0 };
// 내 추적 계정 글만
let cmMine = false;
try { cmMine = localStorage.getItem("snsCmMine") === "1"; } catch (e) {}

async function cmCall(action, body, ms) {
  const used = sess;
  const r = await apiPost("/api/community", Object.assign({ session: used, action }, body || {}), ms);
  if (r.status === 401) throw sessionLost(used);
  let j;
  try { j = await r.json(); } catch (e) { const er = new Error("서버에 연결할 수 없습니다."); er.offline = true; throw er; }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  return j.result;
}
function cmAgo(ms) {
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (m < 1) return "방금";
  if (m < 60) return m + "분 전";
  if (m < 1440) return Math.floor(m / 60) + "시간 전";
  if (m < 1440 * 30) return Math.floor(m / 1440) + "일 전";
  return new Date(ms).toLocaleDateString("ko-KR");
}
const cmDate = (ms) => new Date(ms).toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const cmPostUrl = (id) => location.origin + location.pathname + location.search + "#c/" + id;
const cmSrcPlat = (src) => (/^youtube/.test(src || "") ? "youtube" : src === "x" ? "x" : src === "instagram" ? "instagram" : "");

/* ---------- 그룹 ↔ 커뮤니티 ---------- */
// 홈에 보이는 그룹 (숨긴 그룹 제외)
function cmGroups() {
  return visiblePeople().map((p) => {
    const accs = personAccounts(p, true);
    return { key: p.name, name: dispName(p), p, accs, ids: accs.map((t) => t.id) };
  }).filter((g) => g.ids.length);
}
const cmAcctLabel = (t) => (t.handle ? "@" + t.handle : t.channelId || t.id.split(":").slice(1).join(":"));
const cmGroupsOf = (id) => cmGroups().filter((g) => g.ids.includes(id));
// 그룹 고르기 메뉴
function cmGroupMenu(anchor, groups, onPick, title) {
  const old = document.querySelector(".cm-gmenu");
  if (old) { const same = old._anchor === anchor; old._close(); if (same) return; }
  const m = el("div", { class: "cm-gmenu", role: "menu", "aria-label": title || "그룹 고르기" }, [el("p", { class: "cm-gmh", text: title || "어느 그룹 커뮤니티로 갈까요?" })]);
  groups.forEach((g) => {
    const b = el("button", { type: "button", role: "menuitem" }, [el("span", { class: "cm-gmn", text: g.name }), el("span", { class: "cm-gmp" }, platOrder([...new Set(g.accs.map((t) => t.platform))]).map((p) => pIcon(p)))]);
    b.addEventListener("click", (e) => { e.stopPropagation(); close(); onPick(g); });
    m.appendChild(b);
  });
  const close = () => { m.remove(); document.removeEventListener("pointerdown", out, true); document.removeEventListener("keydown", esc, true); window.removeEventListener("scroll", close, true); };
  const out = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  m._anchor = anchor; m._close = close;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + "px";
  m.style.top = (r.bottom + 6 + m.offsetHeight > innerHeight - 8 ? r.top - 6 - m.offsetHeight : r.bottom + 6) + "px";
  document.addEventListener("pointerdown", out, true); document.addEventListener("keydown", esc, true); window.addEventListener("scroll", close, true);
  const first = m.querySelector("button"); if (first) first.focus();
}
const cmGrpView = (g) => (g ? { t: "grp", key: g.key, name: g.name, ids: g.ids } : { t: "all" });

/* ---------- 화면 이동 · 주소(#c/…) ---------- */
// #c · #c/all · #c/g/<그룹> · #c/<번호>, 스크랩은 /s
function cmViewHash(v) {
  const h = v.t === "list" ? "#c" : v.t === "all" ? "#c/all" : v.t === "grp" ? "#c/g/" + encodeURIComponent(v.key) : "#c/" + v.id;
  return v.sc ? h + "/s" : h;
}
function cmHash() {
  const v = cmView;
  return cmViewHash(v) + (cmOpenId && v.t !== "post" && v.t !== "list" ? "/" + cmOpenId : "");
}
// 주소 맞추기 (기록은 bridge.js syncRoute)
function cmSyncHash(push) {
  if (page !== "community") return;
  syncRoute(push);
}
function cmParseHash(h) {
  const m = /^#c(?:\/(.*))?$/.exec(h || "");
  if (!m) return null;
  const parts = (m[1] || "").split("/").filter(Boolean);
  const num = (x) => (/^\d{1,9}$/.test(x || "") ? Number(x) : 0);
  if (!parts.length) return { v: { t: "list" }, open: 0 };
  if (num(parts[0])) return { v: { t: "post", id: num(parts[0]) }, open: num(parts[0]) };
  if (parts[0] === "all") return parts[1] === "s" ? { v: { t: "all", sc: true }, open: num(parts[2]) } : { v: { t: "all" }, open: num(parts[1]) };
  if (parts[0] === "s") return { v: { t: "all", sc: true }, open: num(parts[1]) };   // 예전 스크랩 주소
  if (parts[0] === "g") {
    let key = "";
    try { key = decodeURIComponent(parts[1] || ""); } catch (e) {}
    // 예전 그룹 이름 주소도 지원
    const g = cmGroups().find((x) => x.key === key) || cmGroups().find((x) => x.p.group && x.p.group === key);
    if (!g) return { v: { t: "list" }, open: 0 };
    return parts[2] === "s" ? { v: { ...cmGrpView(g), sc: true }, open: num(parts[3]) } : { v: cmGrpView(g), open: num(parts[2]) };
  }
  return { v: { t: "list" }, open: 0 };
}
// 보기 바꾸고 불러오기
function cmGo(v, open, push = true) {
  cmCloseWrite(); cmCloseNotif();
  cmView = v; cmCat = ""; cmQ = ""; cmOpenId = open || 0; cmOpenPushed = false; cmReply = null; cmTagF = null; cmEditCmt = 0;
  cmSeenBefore = Infinity; cmPosts = []; cmHot = []; cmMore = false; cmCounts = {}; cmMissing = "";
  if (v.t === "all") cmTags = null;
  $("cmFind").value = "";
  if (page !== "community") { page = "community"; applyPage(); }
  else cmLoad();
  cmSyncHash(push);
  $("communityPanel").scrollTop = 0; window.scrollTo(0, 0);
  cmRefreshBadges();
}
function cmOpenGroup(g) { cmGo(cmGrpView(g)); }
// 글 하나로 바로 (cid면 그 댓글로)
function cmGoPost(pid, cid) { cmFocusCmt = cid || 0; delete cmCmts[pid]; cmGo({ t: "post", id: pid }, pid); }
// 주소대로 열기 (bridge.js applyRoute)
function cmApplyHash() {
  const r = cmParseHash(location.hash);
  if (!r || !connected) return false;
  // 펼친 글만 바뀌었으면 목록 다시 안 불러옴
  if (page === "community" && !cmW && r.v.t !== "post" && r.v.t !== "list" && cmViewHash(r.v) === cmViewHash(cmView)) {
    if (!r.open) { if (cmOpenId) cmCloseOpen(); return true; }
    if (r.open === cmOpenId) return true;
    if (cmPosts.some((x) => x.id === r.open) || cmHot.some((x) => x.id === r.open)) { cmOpenInList(r.open, false); return true; }
  }
  cmGo(r.v, r.open, false);
  return true;
}

// 그룹 머리줄의 커뮤니티 버튼
function cmBtn(r) {
  const b = el("button", { type: "button", class: "pcomm", title: "이 그룹의 커뮤니티 글 보기", "aria-label": dispName(r) + " 커뮤니티" });
  b.innerHTML = CM_BUBBLE;
  b.addEventListener("click", (e) => { e.stopPropagation(); const g = cmGroups().find((x) => x.key === r.name); cmOpenGroup(g || null); });
  return b;
}

/* ---------- 알림 수·새 글 점 ---------- */
// store.js 상태(d.cm)에서 받음
function cmBadges(b) {
  if (!b) return;
  cmBadge = { notif: Number(b.notif) || 0, newPosts: !!b.newPosts, reports: Number(b.reports) || 0 };
  cmPaintBadges();
}
// 화면 옮길 때 다시 받기 (2초에 한 번까지)
let cmBadgeAt = 0;
function cmRefreshBadges() {
  const now = Date.now();
  if (now - cmBadgeAt < 2000) return;
  cmBadgeAt = now;
  cmCall("badges", {}).then(cmBadges).catch(() => {});
}
function cmPaintBadges() {
  const nc = $("navCommunity"), na = $("navAdmin"), n = cmBadge.notif;
  if (n) nc.dataset.badge = n > 99 ? "99+" : String(n);
  else if (cmBadge.newPosts && page !== "community") nc.dataset.badge = "";
  else delete nc.dataset.badge;
  nc.dataset.tip = "커뮤니티" + (n ? " · 안 읽은 알림 " + n + "개" : cmBadge.newPosts ? " · 새 글 있음" : "");   // 왼쪽 메뉴 말풍선(ui.js)
  const bell = $("cmBell");
  bell.classList.toggle("has", n > 0);
  bell.querySelector(".n").textContent = n ? (n > 99 ? "99+" : String(n)) : "";
  bell.setAttribute("aria-label", "알림" + (n ? " " + n + "개 안 읽음" : ""));
  if (cmBadge.reports) na.dataset.badge = String(cmBadge.reports); else delete na.dataset.badge;
  na.dataset.tip = "관리자" + (cmBadge.reports ? " · 처리할 신고 " + cmBadge.reports + "건" : "");
  if (typeof adPaintCommTab === "function") adPaintCommTab();
}

/* ---------- 불러오기 ---------- */
// 커뮤니티 화면 보이기/숨기기 (bridge.js applyPage)
function cmShown(on) {
  if (!on) { cmCloseWrite(); cmCloseNotif(); cmPaintBadges(); return; }
  cmLoad();
  cmSyncHash(true);
  cmPaintBadges();
}
async function cmLoad(more) {
  const gen = ++cmGen, v = cmView;
  if (v.t === "list") {
    cmRender();
    try {
      const groups = cmGroups().map((g) => ({ key: g.key, ids: g.ids }));
      const res = await cmCall("summary", { groups });
      if (gen !== cmGen) return;
      cmSum = res; cmRender();
      cmBadge.newPosts = false; cmPaintBadges();   // 새 글 점 끔
    } catch (e) { if (gen === cmGen) { cmSum = null; cmRender(); showErr(e); } }
    return;
  }
  if (v.t === "post") {
    cmRender(true);
    try {
      const res = await cmCall("get", { id: v.id });
      if (gen !== cmGen) return;
      cmMe = res.me; cmAdmin = res.admin; cmHotMin = res.hotMin;
      cmPosts = [res.post]; cmHot = []; cmMore = false; cmCounts = {}; cmOpenId = v.id; cmMissing = "";
      cmRender();
      if (!cmCmts[v.id]) cmLoadCmts(v.id);
    } catch (e) { if (gen === cmGen) { cmPosts = []; cmMissing = e.message || "글을 불러오지 못했습니다."; cmRender(); } }
    return;
  }
  if (!more) cmRender(true);
  if (v.t === "all" && !more && !cmTags) cmLoadTags();
  const ids = v.t === "grp" ? v.ids : cmTagF ? [cmTagF.id] : [];
  const mine = v.t === "all" && cmMine;
  const scope = cmTagF || mine || v.sc ? "" : v.t === "all" ? "all" : v.t === "grp" ? "g:" + v.key : "";   // 거른 목록은 '여기까지 봄'으로 안 적음
  try {
    const res = await cmCall("list", { ids, cat: cmCat, q: cmQ, offset: more ? cmPosts.length : 0, scrap: !!v.sc, mine, scope });
    if (gen !== cmGen) return;
    cmMe = res.me; cmAdmin = res.admin; cmHotMin = res.hotMin; cmCounts = res.counts; cmMore = res.more;
    if (typeof res.seenBefore === "number") cmSeenBefore = res.seenBefore;
    if (more) { const have = new Set(cmPosts.map((p) => p.id)); cmPosts = cmPosts.concat(res.posts.filter((p) => !have.has(p.id))); }
    else { cmPosts = res.posts; cmHot = res.hot || []; cmHotChg.clear(); }
    cmRender();
    if (cmOpenId && !cmCmts[cmOpenId]) cmLoadCmts(cmOpenId);
  } catch (e) { if (gen === cmGen) { cmRender(); showErr(e); } }
}
async function cmLoadCmts(id) {
  try { cmCmts[id] = await cmCall("comments", { id }); }
  catch (e) { showErr(e); if (/없는 글/.test(e.message)) { cmDropOpen(); cmLoad(); return; } }
  cmRender();
  if (cmFocusCmt) {
    const c = document.querySelector('#cmList [data-cid="' + cmFocusCmt + '"]');
    cmFocusCmt = 0;
    if (c) { c.scrollIntoView({ block: "center", behavior: "smooth" }); c.classList.add("flash"); setTimeout(() => c.classList.remove("flash"), 2200); }
  }
}
async function cmLoadTags() {
  try { cmTags = await cmCall("tagStats", {}); } catch (e) { cmTags = []; }
  if (cmView.t === "all") cmRender();
}
// 다른 탭에서 돌아오면 다시 읽기
document.addEventListener("visibilitychange", () => {
  if (document.hidden || page !== "community" || $("communityPanel").hidden || !$("cmWrite").hidden || cmEditCmt) return;
  const a = document.activeElement;
  if (a && a.closest && a.closest("#cmList input, #cmList textarea")) return;   // 댓글 쓰는 중이면 그대로
  cmLoad();
  if (cmOpenId && cmView.t !== "post") cmLoadCmts(cmOpenId);
});

/* ---------- 그리기 ---------- */
const cmViewName = (v) => (v.t === "list" ? "커뮤니티" : v.t === "all" ? "전체 커뮤니티" : v.t === "grp" ? v.name : "글") + (v.sc ? " · 스크랩" : "");
// 왼쪽 위 돌아가기
function cmBackTo() {
  const v = cmView;
  if (cmW) return { label: cmOpenId ? "글" : cmViewName(v), go: () => cmCloseWrite() };
  if (v.t === "list") return null;
  if (v.t !== "post" && cmOpenId) return { label: cmViewName(v), go: () => (cmOpenPushed ? history.back() : cmCloseOpen()) };
  return { label: "커뮤니티", go: () => { cmQ = ""; $("cmFind").value = ""; cmGo({ t: "list" }); } };
}
// 지금 보고 있는 글
function cmCurPost() {
  if (cmW || cmView.t === "list" || !cmOpenId) return null;
  return cmPosts.find((x) => x.id === cmOpenId) || cmHot.find((x) => x.id === cmOpenId) || null;
}
// 스크랩 토글
async function cmScrapToggle(p, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await cmCall("scrap", { id: p.id, on: !p.scrapped });
    cmPatch(p.id, r); Object.assign(p, r);
    toast(r.scrapped ? "스크랩했습니다. 커뮤니티 목록 위쪽의 ‘스크랩’에서 볼 수 있습니다." : "스크랩에서 뺐습니다.");
    if (cmView.sc && !r.scrapped) { cmPosts = cmPosts.filter((x) => x.id !== p.id); cmCounts[cmCat] = Math.max(0, (cmCounts[cmCat] || 1) - 1); cmDropOpen(); }
    cmRender();
  } catch (e) { showErr(e); }
  finally { if (btn) btn.disabled = false; }
}
// 글 화면으로 열기
let cmListScroll = 0, cmOpenPushed = false;
function cmOpenInList(id, push) {
  cmListScroll = $("cmList").scrollTop;
  cmOpenId = id; cmReply = null; cmEditCmt = 0; cmOpenPushed = true;
  cmSyncHash(push);
  cmRender();
  if (!cmCmts[id]) cmLoadCmts(id);
  cmRefreshBadges();
}
// 글이 없어졌을 때 목록으로
function cmDropOpen() {
  const pushed = cmOpenPushed;
  cmOpenId = 0; cmOpenPushed = false;
  if (pushed) { lastRouteHash = cmHash(); history.back(); }
  else cmSyncHash(false);
}
// 펼친 글 닫기
function cmCloseOpen() {
  cmOpenId = 0; cmOpenPushed = false; cmReply = null; cmEditCmt = 0;
  cmSyncHash(false);
  if (cmHotApply()) { cmRefreshBadges(); return; }   // 인기글 분류면 다시 불러옴
  cmRender();
  requestAnimationFrame(() => { $("cmList").scrollTop = cmListScroll; });
  cmRefreshBadges();
}
function cmRender(loading) {
  const v = cmView, list = v.t === "list";
  const back = cmBackTo(), panel = $("communityPanel");
  $("cmPostActs").textContent = ""; $("cmPostActs").hidden = true;
  $("cmTagSlot").textContent = "";
  $("cmBack").hidden = $("cmBackTo").hidden = !back;
  if (back) { $("cmBackTo").textContent = back.label; $("cmBack").setAttribute("aria-label", back.label + "(으)로 돌아가기"); $("cmBack").title = back.label + "(으)로 돌아가기"; }
  const single = !list && v.t !== "post" && !!cmOpenId;
  panel.classList.toggle("cm-writing", !!cmW);
  panel.classList.toggle("cm-reading", single || v.t === "post");
  if (cmW) { const h = $("cmTitle"); h.textContent = cmW.edit ? "글 수정" : "글쓰기"; h.title = h.textContent; $("cmCount").textContent = ""; h.hidden = false; return; }
  $("cmCats").hidden = list || v.t === "post";
  $("cmNew").hidden = v.t === "post";
  // 스크랩 버튼
  const sb = $("cmScrap"), inComm = (v.t === "all" || v.t === "grp") && !single;
  const cur = cmCurPost();
  sb.hidden = !list && !inComm;
  sb.classList.toggle("on", !!v.sc);
  if (inComm) {
    sb.setAttribute("aria-pressed", String(!!v.sc));
    sb.querySelector(".n").textContent = "";
    sb.setAttribute("aria-label", v.sc ? "스크랩만 보기 끄기" : "이 커뮤니티의 스크랩한 글만 보기");
    sb.title = v.sc ? "모든 글 보기로 돌아갑니다" : "이 커뮤니티 글 중 내가 스크랩한 글만 봅니다";
  } else { sb.removeAttribute("aria-pressed"); sb.title = "스크랩한 글 (나중에 볼 글)"; }
  $("cmFind").hidden = v.t === "post";
  $("cmFind").placeholder = list ? "커뮤니티 찾기 (그룹 이름·@아이디)" : "글 검색 (제목·내용·쓴 사람·태그)";
  $("cmFind").setAttribute("aria-label", $("cmFind").placeholder);
  const h = $("cmTitle");
  // 글 화면 머리줄은 돌아가기와 버튼만
  h.hidden = !!cur;
  h.textContent = (list ? "커뮤니티" : v.t === "all" ? "전체 커뮤니티" : v.t === "grp" ? v.name : "글") + (v.sc ? " · 스크랩" : "");
  h.title = h.textContent;
  if (list) { cmRenderList(); return; }
  if (v.t !== "post") cmRenderCats();
  const box = $("cmList");
  box.textContent = ""; box.className = "cm-list cm-sec";
  if (single) {
    // 목록에 없으면 글 하나 화면으로
    const p = cmPosts.find((x) => x.id === cmOpenId) || cmHot.find((x) => x.id === cmOpenId);
    $("cmCount").textContent = "";
    if (p) { box.appendChild(cmPostEl(p, cmHot.some((x) => x.id === p.id) && !cmCat && !cmQ)); box.scrollTop = 0; return; }
    if (loading) { box.appendChild(el("p", { class: "cm-empty", text: "불러오는 중…" })); return; }
    const id = cmOpenId; cmOpenId = 0; cmGoPost(id); return;
  }
  if (v.t === "post") {
    $("cmCount").textContent = "";
    if (cmMissing) {
      const back = el("button", { type: "button", class: "cm-more", text: "커뮤니티 목록으로" });
      back.addEventListener("click", () => cmGo({ t: "list" }));
      box.append(el("p", { class: "cm-empty", text: cmMissing }), back);
      return;
    }
    if (loading && !cmPosts.length) { box.appendChild(el("p", { class: "cm-empty", text: "불러오는 중…" })); return; }
    cmPosts.forEach((p) => box.appendChild(cmPostEl(p, false)));
    return;
  }
  if (v.t === "all" && !cmQ) $("cmTagSlot").appendChild(cmTagPanel());
  if (cmTagF) $("cmTagSlot").appendChild(cmFilterEl());
  const n = cmCounts[cmCat] || 0;
  $("cmCount").textContent = loading && !cmPosts.length ? "" : (cmQ ? "검색 결과 " : "글 ") + n + "개";
  if (loading && !cmPosts.length) { box.appendChild(el("p", { class: "cm-empty", text: "불러오는 중…" })); return; }
  const hot = !cmCat && !cmQ && !v.sc ? cmHot : [];
  const rest = cmPosts;
  if (!hot.length && !rest.length) {
    box.appendChild(el("p", { class: "cm-empty", text: cmQ ? "검색 결과가 없습니다." : v.t === "all" && cmMine && !cmTagF ? "내가 추적하는 계정이 태그된 글이 없습니다. 위쪽 ‘내 추적 계정 글만’을 끄면 모든 글이 보입니다." : v.sc ? "이 커뮤니티에서 스크랩한 글이 없습니다. 위쪽 ‘스크랩’을 다시 누르면 모든 글이 보입니다." : cmCat ? "이 분류에는 아직 글이 없습니다." : "아직 글이 없습니다. 첫 글을 써 보세요." }));
    return;
  }
  hot.forEach((p) => box.appendChild(cmPostEl(p, true)));
  if (hot.length && rest.length) box.appendChild(el("div", { class: "cm-sep", role: "separator" }));
  rest.forEach((p) => box.appendChild(cmPostEl(p, false)));
  if (cmMore) {
    const b = el("button", { type: "button", class: "cm-more", text: "더 보기" });
    b.addEventListener("click", () => { b.disabled = true; b.textContent = "불러오는 중…"; cmLoad(true); });
    box.appendChild(b);
  }
}

function cmRenderList() {
  const box = $("cmList");
  box.textContent = ""; box.className = "cm-list cm-sec cm-grid";
  const q = $("cmFind").value.trim().toLowerCase();
  const sum = cmSum || { all: null, groups: {}, scraps: 0 };
  const info = (s) => (s ? el("span", { class: "cm-cmeta", text: "글 " + s.n + "개" + (s.last ? " · " + cmAgo(s.last.at) : "") }) : el("span", { class: "cm-cmeta", text: cmSum ? "글 0개" : "…" }));
  const last = (s) => el("span", { class: "cm-clast", text: s && s.last ? s.last.title : "아직 글이 없습니다" });
  const newPill = (s) => (s && s.new ? [el("i", { class: "cm-newn", title: "마지막으로 본 뒤 올라온 글", text: "새 글 " + (s.new > 99 ? "99+" : s.new) })] : []);
  const card = (face, name, meta, s, go, extra, lastEl) => {
    const c = el("button", { type: "button", class: "cm-comm" }, [face, el("span", { class: "cm-cinfo" }, [el("span", { class: "cm-ctop" }, [el("b", { class: "cm-cname", text: name }), ...(extra || [])]), meta, lastEl || last(s)])]);
    c.addEventListener("click", go);
    return c;
  };
  const groups = cmGroups();
  // 글 있는 그룹 먼저
  const at = (g) => { const s = sum.groups[g.key]; return s && s.last ? s.last.at : 0; };
  const shown = groups.filter((g) => !q || [g.name, g.key, ...g.accs.flatMap((t) => [t.handle || "", t.channelId || "", groupsOf(t).join(" "), PLATFORM[t.platform]])].join(" ").toLowerCase().includes(q))
    .map((g, i) => ({ g, i })).sort((a, b) => at(b.g) - at(a.g) || a.i - b.i).map((x) => x.g);
  const showAll = !q || "전체 커뮤니티".includes(q);
  $("cmCount").textContent = (q ? "검색 결과 " : "") + (shown.length + (showAll ? 1 : 0)) + "개";
  if (showAll) {
    const face = el("span", { class: "cm-cface all" }); face.innerHTML = LOGO_SVG;
    box.appendChild(card(face, "전체 커뮤니티", info(sum.all), sum.all, () => cmOpenGroup(null), newPill(sum.all)));
  }
  $("cmScrap").querySelector(".n").textContent = cmSum && sum.scraps ? String(sum.scraps > 99 ? "99+" : sum.scraps) : "";
  $("cmScrap").setAttribute("aria-label", "스크랩" + (cmSum ? " " + (sum.scraps || 0) + "개" : ""));
  shown.forEach((g) => {
    const chosen = facePick(g.accs);
    const face = el("span", { class: "cm-cface" }, [picFace(chosen, g.name.replace(/^@/, ""), "pface")]);
    const plats = el("span", { class: "cm-cplats" }, platOrder([...new Set(g.accs.map((t) => t.platform))]).map((p) => pIcon(p)));
    const s = sum.groups[g.key];
    box.appendChild(card(face, g.name, el("span", { class: "cm-cmeta" }, [plats, info(s)]), s, () => cmOpenGroup(g), [...(g.accs.length > 1 ? [el("i", { class: "cm-gtag", text: "그룹" })] : []), ...newPill(s)]));
  });
  if (!box.children.length) box.appendChild(el("p", { class: "cm-empty", text: "찾는 커뮤니티가 없습니다." }));
}

function cmRenderCats() {
  const bar = $("cmCats");
  bar.textContent = "";
  const cats = [["", "전체"], ...(cmCounts[CM_NOTICE] ? [[CM_NOTICE, CM_NOTICE]] : []), [CM_HOT, CM_HOT], ...CM_CATS.map((c) => [c, c])];
  cats.forEach(([k, label]) => {
    const b = el("button", { type: "button", class: "cm-cat" + (cmCat === k ? " on" : ""), role: "tab", "aria-selected": String(cmCat === k) }, [document.createTextNode(label), el("span", { class: "n", text: String(cmCounts[k] || 0) })]);
    if (k === CM_HOT) b.title = "좋아요 " + cmHotMin + "개 이상 받은 글";
    b.addEventListener("click", () => { if (cmCat === k) return; cmCat = k; cmOpenId = 0; cmPosts = []; cmSyncHash(false); cmLoad(); });
    bar.appendChild(b);
  });
  // 내 추적 계정 글만 보기
  if (cmView.t === "all") {
    const n = userAccs().length;   // 공지 계정 제외
    const b = el("button", { type: "button", class: "cm-mine" + (cmMine ? " on" : ""), role: "switch", "aria-checked": String(cmMine),
      title: n ? "내가 추적하는 계정 " + n + "개 중 하나라도 태그된 글만 봅니다" : "추적하는 계정이 없습니다" }, [el("span", { class: "sw", "aria-hidden": "true" }), document.createTextNode("내 추적 계정 글만")]);
    if (!n && !cmMine) b.disabled = true;
    b.addEventListener("click", () => {
      cmMine = !cmMine;
      try { localStorage.setItem("snsCmMine", cmMine ? "1" : "0"); } catch (e) {}
      cmOpenId = 0; cmPosts = []; cmSyncHash(false); cmLoad();
    });
    bar.appendChild(b);
  }
}

// 계정 태그 칩
function cmTagEl(t, addable) {
  const gs = cmGroupsOf(t.id);
  const mine = trackedOf(t.id);
  const label = mine ? cmAcctLabel(mine) : t.label || t.id.split(":").slice(1).join(":");
  const kids = [pIcon(t.platform), el("span", { text: label })];
  if (!mine && addable) {
    const chip = el("span", { class: "cm-chip", title: PLATFORM[t.platform] + " " + label + " · 추적하지 않는 계정" }, kids);
    const add = el("button", { type: "button", class: "cm-tadd", text: "＋", title: label + " 을(를) 내 추적 계정에 추가", "aria-label": label + " 추가" });
    add.addEventListener("click", (e) => { e.stopPropagation(); cmAddTagAcct(t, label); });
    return el("span", { class: "cm-tpair" }, [chip, add]);
  }
  if (!gs.length) return el("span", { class: "cm-chip", title: PLATFORM[t.platform] + " " + label }, kids);
  // 그룹이 여러 개면 고르는 메뉴
  const b = el("button", { type: "button", class: "cm-chip go", title: gs.length === 1 ? gs[0].name + " 커뮤니티로" : "그룹 " + gs.length + "개 중 골라서 커뮤니티로", "aria-haspopup": gs.length > 1 ? "menu" : "false" }, kids);
  b.addEventListener("click", (e) => { e.stopPropagation(); if (gs.length === 1) cmOpenGroup(gs[0]); else cmGroupMenu(b, gs, cmOpenGroup, label + " 이(가) 든 그룹"); });
  return b;
}

/* ---------- 전체 커뮤니티: 태그된 계정 ---------- */
// 태그된 계정을 내 그룹별로 묶음
function cmTagPanel() {
  const stats = cmTags || [];
  const det = el("details", { class: "cm-tagbox" });
  det.open = cmTagOpen;
  det.addEventListener("toggle", () => { cmTagOpen = det.open; });
  det.appendChild(el("summary", {}, [el("b", { text: "태그된 계정" }), el("span", { class: "n", text: cmTags ? stats.length + "개" : "…" }),
    el("span", { class: "hint", text: "누르면 그 계정 글만 · ＋로 내 추적 계정에 추가" })]));
  if (!cmTags) { det.appendChild(el("p", { class: "cm-empty sm", text: "불러오는 중…" })); return det; }
  if (!stats.length) { det.appendChild(el("p", { class: "cm-empty sm", text: "아직 계정이 태그된 글이 없습니다." })); return det; }
  const groups = cmGroups(), byGroup = new Map(), hiddenMine = [], others = {};
  stats.forEach((t) => {
    if (trackedOf(t.id)) {
      const gs = groups.filter((x) => x.ids.includes(t.id));
      gs.forEach((g) => { if (!byGroup.has(g.key)) byGroup.set(g.key, { g, list: [] }); byGroup.get(g.key).list.push(t); });
      if (!gs.length) hiddenMine.push(t);
    } else (others[t.platform] = others[t.platform] || []).push(t);
  });
  const sec = (head, chips, cls) => el("div", { class: "cm-tsec" + (cls ? " " + cls : "") }, [head, el("div", { class: "cm-tchips" }, chips)]);
  groups.filter((g) => byGroup.has(g.key)).forEach((g) => {
    const hb = el("button", { type: "button", class: "cm-thead go", title: g.name + " 커뮤니티로", text: g.name });
    hb.addEventListener("click", () => cmOpenGroup(g));
    det.appendChild(sec(hb, byGroup.get(g.key).list.map((t) => cmTagChip(t, false))));
  });
  if (hiddenMine.length) det.appendChild(sec(el("span", { class: "cm-thead", text: "숨긴 그룹의 내 계정" }), hiddenMine.map((t) => cmTagChip(t, false))));
  const plats = platOrder(Object.keys(others));
  if (plats.length) {
    det.appendChild(el("p", { class: "cm-tnote", text: "내가 추적하지 않는 계정" }));
    plats.forEach((p) => det.appendChild(sec(el("span", { class: "cm-thead" }, [pIcon(p), document.createTextNode(PLATFORM[p])]), others[p].map((t) => cmTagChip(t, true)), "other")));
  }
  return det;
}
function cmTagLabel(t) { const mine = trackedOf(t.id); return mine ? cmAcctLabel(mine) : t.label || t.id.split(":").slice(1).join(":"); }
function cmTagChip(t, addable) {
  const label = cmTagLabel(t);
  const on = cmTagF && cmTagF.id === t.id;
  const b = el("button", { type: "button", class: "cm-chip go" + (on ? " on" : ""), title: PLATFORM[t.platform] + " " + label + " · 태그된 글 " + t.n + "개 (눌러서 이 계정 글만 보기)" },
    [pIcon(t.platform), el("span", { text: label }), el("small", { text: String(t.n) })]);
  b.addEventListener("click", () => { cmTagF = on ? null : { id: t.id, platform: t.platform, label }; cmOpenId = 0; cmPosts = []; cmCat = ""; cmLoad(); });
  if (!addable) return b;
  const add = el("button", { type: "button", class: "cm-tadd", text: "＋", title: label + " 을(를) 내 추적 계정에 추가", "aria-label": label + " 추가" });
  add.addEventListener("click", () => cmAddTagAcct(t, label));
  return el("span", { class: "cm-tpair" }, [b, add]);
}
// 태그된 계정을 내 추적 계정으로 추가
async function cmAddTagAcct(t, label) {
  const p = t.platform, key = t.id.slice(p.length + 1), lab = String(t.label || "").trim().replace(/^@/, "");
  const acc = { id: t.id, platform: p, handle: "" };
  if (p === "youtube") {
    if (/^UC[\w-]{22}$/.test(lab)) acc.channelId = lab;
    else if (lab && lab.toLowerCase() === key) acc.handle = lab;
    else if (/^uc[\w-]{22}$/.test(key)) { toast("이 채널은 채널 주소로 직접 추가해 주세요(위쪽 계정 찾기).", "error"); return; }
    else if (!/^https?:/.test(key)) acc.handle = lab && /^[^\s/?#@]{1,60}$/.test(lab) && !/\s/.test(lab) && lab.toLowerCase() === key ? lab : key;
  } else acc.handle = lab && lab.toLowerCase() === key.toLowerCase() ? lab : key;
  if (!acc.handle && !acc.channelId) { toast("이 계정은 여기서 추가할 수 없습니다. 위쪽 계정 찾기에서 추가해 주세요.", "error"); return; }
  const pk = await pickPeriod();
  if (!pk) return;
  acc.days = pk.days;
  if (pk.group) acc.group = pk.group;
  if (await addAccount(acc)) { toast(label + " 을(를) 추가했습니다."); cmRender(); }
}
function cmFilterEl() {
  const x = el("button", { type: "button", class: "cm-tx", text: "×", "aria-label": "거르기 풀기", title: "모든 글 보기" });
  x.addEventListener("click", () => { cmTagF = null; cmOpenId = 0; cmPosts = []; cmLoad(); });
  return el("div", { class: "cm-filter" }, [el("span", { text: "태그된 글만:" }), el("span", { class: "cm-chip" }, [pIcon(cmTagF.platform), el("span", { text: cmTagF.label })]), x]);
}

/* ---------- 링크 · 모은 글 카드 ---------- */
const cmYt = (u) => { const m = String(u).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/); return m ? m[1] : ""; };
const CM_LINK_PLAT = [[/(^|\.)(x|twitter)\.com$/, "x"], [/(^|\.)instagram\.com$/, "instagram"], [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"]];
function cmLinkEl(u) {
  let host = u;
  try { host = new URL(u).hostname.replace(/^www\./, ""); } catch (e) {}
  const yt = cmYt(u);
  if (yt) {
    const a = el("a", { class: "cm-yt", href: u, target: "_blank", rel: "noopener noreferrer", title: "유튜브에서 보기" });
    const img = el("img", { src: "https://i.ytimg.com/vi/" + yt + "/hqdefault.jpg", alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.remove());
    a.append(img, el("span", { class: "cm-play", "aria-hidden": "true" }), el("span", { class: "cm-ytl", text: "YouTube에서 보기 ↗" }));
    return a;
  }
  const plat = (CM_LINK_PLAT.find((x) => x[0].test(host)) || [])[1];
  const a = el("a", { class: "cm-link", href: u, target: "_blank", rel: "noopener noreferrer" });
  if (plat) a.appendChild(pIcon(plat));
  a.append(el("b", { text: (plat ? PLATFORM[plat] : host) + " 열기 ↗" }), el("span", { text: u.replace(/^https?:\/\/(www\.)?/, "") }));
  return a;
}
// 모은 글 카드 (누르면 자세히보기)
function cmItemCard(it) {
  const plat = cmSrcPlat(it.source);
  const when = it.publishedAt && !Number.isNaN(Date.parse(it.publishedAt)) ? cmAgo(Date.parse(it.publishedAt)) : it.publishedText || "";
  const kind = it.source === "youtube-post" ? "유튜브 게시물" : /\/shorts\//.test(it.url) ? "쇼츠" : it.source === "youtube-video" ? "유튜브 영상" : PLATFORM[plat] || "";
  const b = el("button", { type: "button", class: "cm-icard" + (/\/shorts\//.test(it.url) ? " short" : ""), title: "자세히 보기" });
  if (it.thumb && thumbOk(it.thumb)) {
    const img = el("img", { src: it.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => { imgBad.add(it.thumb); img.remove(); });
    b.appendChild(el("span", { class: "cm-ithumb" }, [img, ...(it.source === "youtube-video" ? [el("span", { class: "cm-play", "aria-hidden": "true" })] : [])]));
  }
  b.appendChild(el("span", { class: "cm-iinfo" }, [
    el("b", { text: it.title || it.author || it.url }),
    el("span", { class: "cm-imeta" }, [...(plat ? [pIcon(plat)] : []), el("span", { text: [kind, it.author, when].filter(Boolean).join(" · ") })]),
  ]));
  b.addEventListener("click", (e) => { e.stopPropagation(); viewCtx = [it]; viewIdx = 0; openItem(it); });
  return b;
}

/* ---------- 글 ---------- */
const cmIsNew = (p) => !p.mine && p.id > cmSeenBefore;
// 사진·링크 수 · 쓴 사람 · 시간
const cmMarks = (p) => "사진 " + p.imgs.length + " · 링크 " + p.links.length + " · " + p.author + " · " + cmAgo(p.at);
// 글 하나 (목록 줄 / 글 화면 본문)
function cmPostEl(p, asHot) {
  const open = cmOpenId === p.id;
  const art = el("article", { class: "cm-post" + (open ? " open" : "") + (p.cat === CM_NOTICE ? " notice" : "") + (asHot || (cmCat === CM_HOT && p.hot) ? " hot" : ""), "data-pid": String(p.id) });
  if (open) { art.appendChild(cmOpenEl(p)); return art; }
  // 태그: 첫 계정 + N
  const tagBox = el("span", { class: "cm-htags" });
  if (p.tags.length) {
    const c = cmTagEl(p.tags[0]); c.classList.add("sm"); tagBox.appendChild(c);
    if (p.tags.length > 1) tagBox.appendChild(el("span", { class: "cm-chip sm more", text: "+" + (p.tags.length - 1) }));
    const tip = "태그된 계정 " + p.tags.length + "개\n" + p.tags.map((t) => PLATFORM[t.platform] + " " + cmTagLabel(t)).join("\n");
    tagBox.setAttribute("aria-label", tip.replace(/\n/g, ", "));
    tagBox.addEventListener("mouseenter", () => resTip.show(tagBox, tip));
    tagBox.addEventListener("mouseleave", () => { if (resTip.isFor(tagBox)) resTip.hide(); });
  }
  const meta = el("span", { class: "cm-meta", title: cmDate(p.at), text: cmMarks(p) });
  const head = el("div", { class: "cm-head", role: "button", tabindex: "0" }, [
    el("span", { class: "cm-tag", text: asHot || (cmCat === CM_HOT && p.hot) ? CM_HOT : p.cat }),
    el("span", { class: "cm-ttl" }, [...(cmIsNew(p) ? [el("i", { class: "cm-newdot", title: "새 글", "aria-label": "새 글" })] : []), el("b", { text: p.title }), ...(p.scrapped ? [el("span", { class: "cm-scr", title: "스크랩한 글" })] : [])]),
    tagBox,
    meta,
    el("span", { class: "cm-nums" }, [el("span", { class: "cm-lk" + (p.liked ? " on" : ""), text: "♥ " + p.likes }), el("span", { class: "cm-cn", text: "댓글 " + p.comments })]),
  ]);
  const openIt = () => cmOpenInList(p.id, true);
  head.addEventListener("click", (e) => { if (!e.target.closest("button")) openIt(); });
  head.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === head) { e.preventDefault(); openIt(); } });
  art.appendChild(head);
  return art;
}
// 목록·인기글의 같은 글 모두 맞춤
function cmPatch(id, ch) { [...cmPosts, ...cmHot].filter((x) => x.id === id).forEach((x) => Object.assign(x, ch)); }
// 인기글이 되거나 빠진 글
const cmHotChg = new Map();
// 목록으로 돌아올 때 인기글 다시 맞춤
function cmHotApply() {
  if (!cmHotChg.size) return false;
  const chg = [...cmHotChg.values()], v = cmView;
  cmHotChg.clear();
  if (v.t === "list" || v.t === "post") return false;
  if (cmCat === CM_HOT) { cmLoad(); return true; }
  chg.forEach((p) => {
    if (typeof cmCounts[CM_HOT] === "number") cmCounts[CM_HOT] = Math.max(0, cmCounts[CM_HOT] + (p.hot ? 1 : -1));
    cmHot = cmHot.filter((x) => x.id !== p.id);
    if (p.hot) cmHot.push(cmPosts.find((x) => x.id === p.id) || p);
  });
  cmHot = cmHot.sort((a, b) => b.id - a.id).slice(0, 3);
  if (cmCat || cmQ || v.sc) return false;
  const gen = cmGen, ids = v.t === "grp" ? v.ids : cmTagF ? [cmTagF.id] : [];
  cmCall("list", { ids, cat: "", q: "", offset: 0, scrap: false, mine: v.t === "all" && cmMine, scope: "" })
    .then((res) => {
      if (gen !== cmGen || cmOpenId || cmCat || cmQ) return;   // 그사이 화면이 바뀌었으면 그대로
      cmHot = (res.hot || []).map((h) => cmPosts.find((x) => x.id === h.id) || h);
      if (res.counts) cmCounts[CM_HOT] = res.counts[CM_HOT];
      cmRender();
    }).catch(() => {});
  return false;
}

function cmOpenEl(p) {
  const info = el("div", { class: "cm-pinfo", title: cmDate(p.at) + (p.editedAt ? " · 수정 " + cmDate(p.editedAt) : "") },
    [el("span", { text: cmMarks(p) + (p.editedAt ? " · 수정됨" : "") }), el("span", { class: "cm-cn", text: "댓글 " + p.comments })]);
  const ttl = el("div", { class: "cm-pttl" }, [el("span", { class: "cm-tag", text: p.cat }), el("h3", { text: p.title })]);
  const body = el("div", { class: "cm-open" }, [el("div", { class: "cm-ptop" }, [ttl, info]), el("p", { class: "cm-text", text: p.body })]);
  if (p.imgs.length) {
    const g = el("div", { class: "cm-imgs" });
    p.imgs.forEach((src, i) => {
      const b = el("button", { type: "button", class: "cm-im", title: "크게 보기", "aria-label": "첨부 사진 " + (i + 1) + " 크게 보기" }, [el("img", { src, alt: "", loading: "lazy" })]);
      b.addEventListener("click", () => cmLightbox(p.imgs, i, p.title));
      g.appendChild(b);
    });
    body.appendChild(g);
  }
  if (p.links.length) body.appendChild(el("div", { class: "cm-links" }, p.links.map((u) => (p.cards && p.cards[u] ? cmItemCard(p.cards[u]) : cmLinkEl(u)))));
  if (p.tags.length) body.appendChild(el("div", { class: "cm-tags" }, p.tags.map((t) => cmTagEl(t, true))));
  if (p.editedAt) body.appendChild(el("p", { class: "cm-editnote", text: "수정됨 · " + cmDate(p.editedAt) }));
  // 좋아요 · 스크랩 · 링크 복사 · 수정 · 신고 · 지우기
  const like = el("button", { type: "button", class: "cm-like" + (p.liked ? " on" : ""), "aria-pressed": String(p.liked), text: "♥ 좋아요 " + p.likes });
  if (p.mine) { like.disabled = true; like.title = "내 글에는 좋아요를 누를 수 없습니다"; }
  like.addEventListener("click", async () => {
    like.disabled = true;
    try { const r = await cmCall("like", { id: p.id, on: !p.liked }); const was = !!p.hot; Object.assign(p, r); cmPatch(p.id, r); if (was !== !!r.hot) cmHotChg.set(p.id, p); toast(r.liked ? "좋아요를 눌렀습니다." : "좋아요를 취소했습니다."); cmRender(); }
    catch (e) { like.disabled = false; showErr(e); }
  });
  const scr = el("button", { type: "button", class: "cm-act cm-scract" + (p.scrapped ? " on" : ""), "aria-pressed": String(p.scrapped), title: p.scrapped ? "스크랩에서 빼기" : "나중에 볼 글로 모아 두기(커뮤니티 목록 위쪽의 ‘스크랩’)" });
  scr.innerHTML = p.scrapped ? CM_STAR : CM_STAR_O;
  scr.appendChild(document.createTextNode(p.scrapped ? "스크랩함" : "스크랩"));
  scr.addEventListener("click", () => cmScrapToggle(p, scr));
  const copy = el("button", { type: "button", class: "cm-act", text: "링크 복사", title: "이 글의 주소를 복사합니다(받은 사람이 누르면 이 글이 바로 열림)" });
  copy.addEventListener("click", async () => {
    const u = cmPostUrl(p.id);
    if (await copyText(u)) toast("글 주소를 복사했습니다.");
    else toast("복사하지 못했습니다. 주소: " + u, "error");
  });
  const acts = $("cmPostActs");
  acts.textContent = ""; acts.hidden = false;
  [like, scr, copy].forEach((b) => acts.appendChild(b));
  if (p.canEdit) {
    const ed = el("button", { type: "button", class: "cm-act", text: "수정" });
    ed.addEventListener("click", () => cmOpenWrite({ edit: p }));
    acts.appendChild(ed);
  }
  if (!p.mine) {
    const rp = el("button", { type: "button", class: "cm-act warn", text: p.reported ? "신고함" : "신고", title: p.reported ? "신고했습니다. 관리자가 확인합니다." : "이 글을 관리자에게 신고합니다" });
    if (p.reported) rp.disabled = true;
    rp.addEventListener("click", async () => {
      const r = await cmReportBox("글 신고", "‘" + p.title + "’");
      if (!r) return;
      try { await cmCall("report", { id: p.id, reason: r.reason, memo: r.memo }); cmPatch(p.id, { reported: true }); p.reported = true; toast("신고했습니다. 관리자가 확인합니다."); cmRender(); }
      catch (e) { showErr(e); if (/이미 신고/.test(e.message)) { cmPatch(p.id, { reported: true }); cmRender(); } }
    });
    acts.appendChild(rp);
  }
  if (p.canDel) {
    const del = el("button", { type: "button", class: "cm-del", text: p.mine ? "삭제" : "삭제(관리자)", title: "이 글을 지웁니다" });
    del.addEventListener("click", async () => {
      if (!(await confirmBox({ title: "글을 지울까요?", text: "‘" + p.title + "’ 글과 댓글·사진이 모두 지워집니다. 되돌릴 수 없습니다.", ok: "지우기" }))) return;
      try {
        await cmCall("delete", { id: p.id }); toast("글을 지웠습니다.");
        if (cmView.t === "post") { cmGo({ t: "list" }, 0, false); return; }
        cmDropOpen(); cmLoad();
      } catch (e) { showErr(e); }
    });
    acts.appendChild(del);
  }
  body.appendChild(cmCommentsEl(p));
  return body;
}

// 신고 창. {reason, memo} 또는 null
function cmReportBox(title, what) {
  return new Promise((done) => {
    let reason = "";
    const opts = el("div", { class: "cm-reasons", role: "radiogroup", "aria-label": "신고 이유" });
    const ok = el("button", { type: "button", class: "danger", text: "신고", disabled: "" });
    CM_REASONS.forEach((r) => {
      const b = el("button", { type: "button", class: "cm-reason", role: "radio", "aria-checked": "false", text: r });
      b.addEventListener("click", () => { reason = r; opts.querySelectorAll(".cm-reason").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", String(x === b)); }); ok.disabled = false; });
      opts.appendChild(b);
    });
    const memo = el("textarea", { rows: "3", maxlength: "200", placeholder: "자세한 내용 (선택, 200자까지)", "aria-label": "신고 메모" });
    const no = el("button", { type: "button", text: "취소" });
    const back = el("div", { class: "modal-back cm-rmodal", role: "dialog", "aria-modal": "true", "aria-label": title });
    const finish = (v) => { back.remove(); document.removeEventListener("keydown", onKey, true); done(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); finish(null); } };
    ok.addEventListener("click", () => { if (reason) finish({ reason, memo: memo.value.trim() }); });
    no.addEventListener("click", () => finish(null));
    back.addEventListener("click", (e) => { if (e.target === back) finish(null); });
    document.addEventListener("keydown", onKey, true);
    back.appendChild(el("div", { class: "modal" }, [el("h2", { text: title }), el("p", { class: "hint", text: what + " · 관리자가 확인하고 지우거나 그대로 둡니다. 신고한 사실은 다른 사용자에게 보이지 않습니다." }), opts, memo, el("div", { class: "foot" }, [no, ok])]));
    document.body.appendChild(back);
    opts.firstChild.focus();
  });
}

// 사진 크게 보기
function cmLightbox(srcs, start, title) {
  let i = start;
  const prevFocus = document.activeElement;
  const img = el("img", { class: "cm-lbimg", alt: "" });
  const cap = el("b");
  const tab = el("button", { type: "button", text: "새 탭으로 열기", title: "이 사진을 원래 크기로 새 탭에서 엽니다" });
  const x = el("button", { type: "button", text: "×", "aria-label": "닫기" });
  const pv = el("button", { type: "button", class: "vnav cm-lbprev", text: "‹", "aria-label": "이전 사진" });
  const nx = el("button", { type: "button", class: "vnav cm-lbnext", text: "›", "aria-label": "다음 사진" });
  const box = el("div", { class: "viewer cm-lbv" }, [el("div", { class: "vh" }, [cap, tab, x]), el("div", { class: "vb" }, [img])]);
  const back = el("div", { class: "viewer-back cm-lb", role: "dialog", "aria-modal": "true", "aria-label": "사진 크게 보기" }, [pv, nx, box]);
  const show = () => {
    img.src = srcs[i];
    cap.textContent = title + (srcs.length > 1 ? " · " + (i + 1) + " / " + srcs.length : "");
    pv.hidden = nx.hidden = srcs.length < 2;
    pv.disabled = i === 0; nx.disabled = i === srcs.length - 1;
  };
  const go = (d) => { const j = i + d; if (j >= 0 && j < srcs.length) { i = j; show(); } };
  const close = () => {
    back.remove(); document.removeEventListener("keydown", onKey, true);
    if (prevFocus && prevFocus.isConnected && prevFocus.focus) prevFocus.focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
  };
  pv.addEventListener("click", () => go(-1));
  nx.addEventListener("click", () => go(1));
  x.addEventListener("click", close);
  tab.addEventListener("click", () => window.open(srcs[i], "_blank", "noopener"));
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  show();
  x.focus();
}

/* ---------- 댓글 ---------- */
// 댓글 입력 칸 (쓰던 내용 유지)
function cmCmtForm(p, parent, to, at) {
  const key = p.id + ":" + (parent || 0);
  const inp = el("input", { type: "text", maxlength: "500", placeholder: parent ? (to ? "@" + to + " 에게 답글" : "답글 달기") : "댓글 달기", "aria-label": parent ? "답글" : "댓글", autocomplete: "off" });
  inp.value = cmDraft[key] || "";
  inp.addEventListener("input", () => { cmDraft[key] = inp.value; });
  const ok = el("button", { type: "submit", text: "등록" });
  const f = el("form", { class: "cm-cform" + (parent ? " reply" : "") }, [inp, ok]);
  if (parent) {
    const no = el("button", { type: "button", class: "cm-x", text: "취소" });
    no.addEventListener("click", () => { cmReply = null; delete cmDraft[key]; cmRender(); });
    f.appendChild(no);
    setTimeout(() => inp.focus(), 0);
  }
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = inp.value.trim();
    if (!t || ok.disabled) return;
    ok.disabled = true;
    try {
      cmCmts[p.id] = await cmCall("comment", { id: p.id, body: (to ? "@" + to + " " : "") + t, parent: at || parent || null });
      delete cmDraft[key]; cmReply = null;
      toast(parent ? "답글을 달았습니다." : "댓글을 달았습니다.");
      p.comments = cmCmts[p.id].filter((c) => !c.deleted).length; cmPatch(p.id, { comments: p.comments });
      cmRender();
    } catch (er) { ok.disabled = false; showErr(er); }
  });
  return f;
}
// 답글의 @아이디 태그 (수정 불가)
const CM_TAG_RE = /^@[a-z0-9_.-]{3,30} /;
// 댓글 수정 칸
function cmCmtEditForm(p, c) {
  const tag = c.parent ? (c.body.match(CM_TAG_RE) || [""])[0] : "", text0 = c.body.slice(tag.length);
  const inp = el("input", { type: "text", maxlength: String(500 - tag.length), "aria-label": tag ? tag.trim() + " 에게 단 답글 수정" : "댓글 수정", autocomplete: "off" });
  inp.value = text0;
  const ok = el("button", { type: "submit", text: "저장" });
  const no = el("button", { type: "button", class: "cm-x", text: "취소" });
  no.addEventListener("click", () => { cmEditCmt = 0; cmRender(); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); no.click(); } });
  const f = el("form", { class: "cm-cform edit", "data-cid": String(c.id) }, [...(tag ? [el("span", { class: "cm-to", text: tag.trim(), title: "답글을 받은 사람(바꿀 수 없음)" })] : []), inp, ok, no]);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const t = inp.value.trim();
    if (!t || ok.disabled) return;
    if (t === text0) { cmEditCmt = 0; cmRender(); return; }
    ok.disabled = true;
    try { cmCmts[p.id] = await cmCall("editComment", { id: c.id, body: tag + t }); cmEditCmt = 0; toast("댓글을 수정했습니다."); cmRender(); }
    catch (er) { ok.disabled = false; showErr(er); }
  });
  setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 0);
  return f;
}
function cmCommentsEl(p) {
  const wrap = el("div", { class: "cm-cmts" });
  const all = cmCmts[p.id];
  if (!all) { wrap.appendChild(el("p", { class: "cm-empty sm", text: "댓글을 불러오는 중…" })); return wrap; }
  const top = all.filter((c) => !c.parent);
  const line = (c) => {
    if (cmEditCmt === c.id && c.canEdit) return cmCmtEditForm(p, c);
    const row = el("div", { class: "cm-cmt" + (c.parent ? " reply" : "") + (c.deleted ? " gone" : ""), "data-cid": String(c.id) });
    if (c.deleted) { row.appendChild(el("span", { class: "cm-cbody", text: "지운 댓글입니다." })); return row; }
    row.append(el("b", { text: c.author }), el("span", { class: "cm-cbody", text: c.body }), el("em", { title: cmDate(c.at) + (c.editedAt ? " · 수정 " + cmDate(c.editedAt) : ""), text: cmAgo(c.at) + (c.editedAt ? " · 수정됨" : "") }));
    const rb = el("button", { type: "button", class: "cm-rbtn", text: "답글" });
    rb.addEventListener("click", () => { cmReply = { post: p.id, parent: c.parent || c.id, to: c.parent ? c.author : "", at: c.id }; cmEditCmt = 0; cmRender(); });
    row.appendChild(rb);
    if (c.canEdit) {
      const eb = el("button", { type: "button", class: "cm-rbtn", text: "수정" });
      eb.addEventListener("click", () => { cmEditCmt = c.id; cmReply = null; cmRender(); });
      row.appendChild(eb);
    }
    if (!c.mine) {
      const rp = el("button", { type: "button", class: "cm-rbtn", text: c.reported ? "신고함" : "신고", title: c.reported ? "신고했습니다. 관리자가 확인합니다." : "이 댓글을 관리자에게 신고합니다" });
      if (c.reported) rp.disabled = true;
      rp.addEventListener("click", async () => {
        const r = await cmReportBox("댓글 신고", c.author + ": " + c.body.slice(0, 60));
        if (!r) return;
        try { await cmCall("report", { id: p.id, cid: c.id, reason: r.reason, memo: r.memo }); c.reported = true; toast("신고했습니다. 관리자가 확인합니다."); cmRender(); }
        catch (e) { showErr(e); if (/이미 신고/.test(e.message)) { c.reported = true; cmRender(); } }
      });
      row.appendChild(rp);
    }
    if (c.canDel) {
      const db = el("button", { type: "button", class: "cm-rbtn danger", text: "지우기" });
      db.addEventListener("click", async () => {
        if (!(await confirmBox({ title: "댓글을 지울까요?", text: "되돌릴 수 없습니다. 답글이 달린 댓글은 ‘지운 댓글’로 남습니다.", ok: "지우기" }))) return;
        try { cmCmts[p.id] = await cmCall("delComment", { id: c.id }); p.comments = cmCmts[p.id].filter((x) => !x.deleted).length; cmPatch(p.id, { comments: p.comments }); toast("댓글을 지웠습니다."); cmRender(); } catch (e) { showErr(e); }
      });
      row.appendChild(db);
    }
    return row;
  };
  top.forEach((c) => {
    const box = el("div", { class: "cm-cwrap" }, [line(c)]);
    const reps = all.filter((x) => x.parent === c.id);
    const replying = cmReply && cmReply.post === p.id && cmReply.parent === c.id;
    if (reps.length || replying) {
      const rl = el("div", { class: "cm-replies" }, reps.map(line));
      if (replying) rl.appendChild(cmCmtForm(p, c.id, cmReply.to, cmReply.at));
      box.appendChild(rl);
    }
    wrap.appendChild(box);
  });
  if (!top.length) wrap.appendChild(el("p", { class: "cm-empty sm", text: "아직 댓글이 없습니다." }));
  wrap.appendChild(cmCmtForm(p, 0, ""));
  return wrap;
}

/* ---------- 알림 ---------- */
// 알림 창. 누른 알림만 읽음
function cmCloseNotif() { $("cmNotif").hidden = true; $("cmBell").classList.remove("on"); $("cmBell").setAttribute("aria-expanded", "false"); }
async function cmToggleNotif() {
  const box = $("cmNotif");
  if (!box.hidden) { cmCloseNotif(); return; }
  box.hidden = false; $("cmBell").classList.add("on"); $("cmBell").setAttribute("aria-expanded", "true");
  box.textContent = ""; box.appendChild(el("p", { class: "cm-empty sm", text: "불러오는 중…" }));
  let res;
  try { res = await cmCall("notifs", {}); } catch (e) { box.textContent = ""; box.appendChild(el("p", { class: "cm-empty sm", text: e.message })); return; }
  if (box.hidden) return;
  box.textContent = "";
  if (typeof res.unread === "number" && res.unread !== cmBadge.notif) { cmBadge.notif = res.unread; cmPaintBadges(); }   // 숫자도 맞춤
  const top = res.items.length ? res.items[0].id : 0;
  const head = el("div", { class: "cm-nhead" }, [el("b", { text: "알림" }), el("span", { class: "hint", text: "내 글의 댓글 · 내 댓글의 답글" })]);
  if (res.unread && top) {
    const all = el("button", { type: "button", class: "cm-nall", text: "모두 읽음" });
    all.addEventListener("click", (e) => {
      e.stopPropagation(); all.disabled = true;
      cmCall("notifRead", { upto: top }).then(() => {
        cmBadge.notif = 0; cmPaintBadges();
        box.querySelectorAll(".cm-nitem.unread").forEach((x) => x.classList.remove("unread"));
        all.remove();
      }).catch((er) => { all.disabled = false; toast(er.message, "error"); });
    });
    head.appendChild(all);
  }
  box.appendChild(head);
  if (!res.items.length) box.appendChild(el("p", { class: "cm-empty sm", text: "아직 알림이 없습니다." }));
  res.items.forEach((n) => {
    const b = el("button", { type: "button", class: "cm-nitem" + (n.unread ? " unread" : "") }, [
      el("span", { class: "cm-ntop" }, [el("b", { text: n.author }), el("span", { text: n.kind === "post" ? "님이 내 글에 댓글을 달았습니다" : "님이 내 댓글에 답글을 달았습니다" }), el("em", { title: cmDate(n.at), text: cmAgo(n.at) })]),
      el("span", { class: "cm-nbody", text: n.body }),
      el("span", { class: "cm-npost", text: "‘" + n.title + "’" }),
    ]);
    b.addEventListener("click", () => {
      if (n.unread) {
        n.unread = false;
        cmCall("notifRead", { id: n.id }).then(() => { cmBadge.notif = Math.max(0, cmBadge.notif - 1); cmPaintBadges(); }).catch(() => {});
      }
      cmCloseNotif(); cmGoPost(n.post, n.id);
    });
    box.appendChild(b);
  });
}
document.addEventListener("click", (e) => {
  if ($("cmNotif").hidden || e.target.closest("#cmNotif, #cmBell")) return;
  cmCloseNotif();
});

/* ---------- 글쓰기 · 수정 ---------- */
let cmW = null; // 쓰는 중인 글
function cmCloseWrite() { const was = !!cmW; cmW = null; $("cmWrite").hidden = true; $("cmWrite").textContent = ""; $("cmWrite").classList.remove("picking"); $("cmNew").classList.remove("on"); if (was && page === "community") cmRender(); }
// 투명한 부분이 있는지
function cmHasAlpha(im) {
  try {
    const k = Math.min(1, 256 / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    const g = c.getContext("2d"); g.drawImage(im, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let j = 3; j < d.length; j += 4) if (d[j] < 255) return true;
  } catch (e) {}
  return false;
}
// 사진 줄이기 (JPEG / 투명하면 WebP·PNG)
function cmShrink(file) {
  return new Promise((res) => {
    const rd = new FileReader();
    rd.onload = () => {
      const im = new Image();
      im.onload = () => {
        const alpha = !/jpe?g/i.test(file.type) && cmHasAlpha(im);
        const fits = (d) => d && d.length * 0.75 < CM_IMG_BYTES;
        let side = CM_IMG_SIDE;
        for (let t = 0; t < 5; t++, side = Math.round(side * 0.75)) {
          const k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight));
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
          const g = c.getContext("2d");
          if (!alpha) { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
          g.drawImage(im, 0, 0, c.width, c.height);
          const tries = alpha ? [() => c.toDataURL("image/webp", 0.9), () => c.toDataURL("image/webp", 0.75), () => c.toDataURL("image/png")]
            : [0.85, 0.75, 0.65].map((q) => () => c.toDataURL("image/jpeg", q));
          for (const f of tries) {
            const d = f();
            if (alpha && !/^data:image\/(webp|png)/.test(d)) continue;
            if (fits(d)) { res(d); return; }
          }
        }
        res("");
      };
      im.onerror = () => res("");
      im.src = String(rd.result);
    };
    rd.onerror = () => res("");
    rd.readAsDataURL(file);
  });
}
const cmParseLinks = (s) => [...new Set(String(s || "").split(/[\s,]+/).map((u) => u.trim()).filter(Boolean).map((u) => (/^https?:\/\//i.test(u) ? u : "https://" + u)))];
// 모은 글의 계정 → 태그
function cmItemTag(it) {
  if (!it || !/^(youtube|x|instagram):/.test(it.via || "")) return null;
  const mine = trackedOf(it.via);
  return { id: it.via, platform: it.via.split(":")[0], label: mine ? cmAcctLabel(mine) : (it.author || it.via.split(":").slice(1).join(":")).slice(0, 60) };
}
// opts.edit: 수정 / opts.share: 홈에서 공유
function cmOpenWrite(opts = {}) {
  const box = $("cmWrite");
  const ed = opts.edit || null;
  if (cmW && !ed && !opts.share && !cmW.edit) { $("cmWTitle").focus(); return; }
  if (cmW) cmCloseWrite();
  const lock = ed ? [] : (opts.lockIds || (cmView.t === "grp" ? cmView.ids : [])).map((id) => trackedOf(id)).filter(Boolean);
  cmW = {
    edit: ed ? ed.id : 0,
    tags: ed ? ed.tags.map((t) => ({ id: t.id, platform: t.platform, label: t.label || cmTagLabel(t) })) : lock.map((t) => ({ id: t.id, platform: t.platform, label: cmAcctLabel(t), lock: true })),
    imgs: ed ? ed.imgs.slice() : [], found: {},
  };
  if (opts.share) { const t = cmItemTag(opts.share.item); if (t && !cmW.tags.some((x) => x.id === t.id)) cmW.tags.push(t); }
  if (!ed) $("cmNew").classList.add("on");
  const cat = el("select", { id: "cmWCat", "aria-label": "분류" });
  [...(cmAdmin || (ed && ed.cat === CM_NOTICE) ? [CM_NOTICE] : []), ...CM_CATS].forEach((c) => cat.appendChild(el("option", { value: c, text: c })));
  cat.value = ed ? ed.cat : cmCat && cmCat !== CM_HOT && (cmCat !== CM_NOTICE || cmAdmin) ? cmCat : "일반";
  const title = el("input", { id: "cmWTitle", type: "text", maxlength: "80", placeholder: "제목", "aria-label": "제목", autocomplete: "off" });
  const text = el("textarea", { id: "cmWBody", rows: "5", maxlength: "2000", placeholder: "내용을 적어 주세요", "aria-label": "내용" });
  const links = el("input", { id: "cmWLinks", type: "text", placeholder: "링크 (유튜브·X·인스타 등, 여러 개는 띄어쓰기로 · 최대 5개)", "aria-label": "링크", autocomplete: "off" });
  if (ed) { title.value = ed.title; text.value = ed.body; links.value = ed.links.join(" "); }
  if (opts.share) links.value = opts.share.url;
  if (opts.groups && opts.groups.length > 1) title.placeholder = "제목 · " + opts.groups.join(", ") + " 커뮤니티에 함께 올라감";
  // 모은 글 찾아 넣기
  const find = el("input", { type: "search", class: "cm-wfind", placeholder: "모은 글 찾아 넣기 (제목·작성자)", "aria-label": "모은 글 찾기", autocomplete: "off" });
  const found = el("div", { class: "cm-wfound", hidden: "" });
  const sug = el("div", { class: "cm-wsug", hidden: "" });
  const file = el("input", { type: "file", accept: "image/*", multiple: "", hidden: "" });
  const pick = el("button", { type: "button", class: "cm-pick", text: "사진 추가" });
  const thumbs = el("div", { class: "cm-thumbs" });
  const tagBox = el("div", { class: "cm-wtags" });
  const tagAdd = el("button", { type: "button", class: "cm-tadd", "aria-expanded": "false" });
  const tagQ = el("input", { type: "search", class: "cm-tpq", placeholder: "그룹·계정 찾기", "aria-label": "태그할 그룹·계정 찾기", autocomplete: "off" });
  const tagDone = el("button", { type: "button", class: "cm-tpdone", text: "완료" });
  const tagList = el("div", { class: "cm-tplist" });
  const tagPick = el("div", { class: "cm-tpick", hidden: "" }, [el("div", { class: "cm-tptop" }, [tagQ, tagDone]), tagList]);
  const err = el("p", { class: "error", hidden: "" });
  const drawThumbs = () => {
    thumbs.textContent = "";
    cmW.imgs.forEach((src, i) => {
      const x = el("button", { type: "button", class: "cm-tx", text: "×", "aria-label": "사진 빼기" });
      x.addEventListener("click", () => { cmW.imgs.splice(i, 1); drawThumbs(); });
      thumbs.appendChild(el("span", { class: "cm-th" }, [el("img", { src, alt: "" }), x]));
    });
    pick.disabled = cmW.imgs.length >= CM_IMG_MAX;
    pick.textContent = "사진 추가 (" + cmW.imgs.length + "/" + CM_IMG_MAX + ")";
  };
  // 태그: 계정 하나씩 또는 그룹째
  const myAccs = () => tracked.filter((t) => t.kind !== "feed");
  const myGroups = () => {
    const m = new Map();
    myAccs().forEach((t) => groupsOf(t).forEach((g) => { if (!m.has(g)) m.set(g, []); m.get(g).push(t); }));
    return [...m].map(([name, accs]) => ({ name, accs }));
  };
  const hasTag = (id) => cmW.tags.some((x) => x.id === id);
  const accTag = (t) => ({ id: t.id, platform: t.platform, label: cmAcctLabel(t) });
  const redraw = () => { drawTags(); drawSug(); drawPick(); };
  const addTags = (list) => {
    const add = list.filter((t, i) => t && !hasTag(t.id) && list.findIndex((y) => y && y.id === t.id) === i);
    if (!add.length) return;
    if (cmW.tags.length + add.length > CM_TAG_MAX) {
      toast("태그는 " + CM_TAG_MAX + "개까지 넣을 수 있습니다" + (add.length > 1 ? "(지금 " + cmW.tags.length + "개 + 이 그룹 " + add.length + "개)" : "") + ".", "error");
      return;
    }
    add.forEach((t) => cmW.tags.push({ id: t.id, platform: t.platform, label: t.label }));
    redraw();
  };
  const addTag = (t) => addTags([t]);
  const dropTags = (ids) => { const s = new Set(ids); cmW.tags = cmW.tags.filter((x) => x.lock || !s.has(x.id)); redraw(); };
  const xBtn = (label, fn) => { const x = el("button", { type: "button", class: "cm-tx", text: "×", "aria-label": label + " 태그 빼기" }); x.addEventListener("click", fn); return x; };
  const drawTags = () => {
    tagBox.textContent = "";
    tagBox.appendChild(el("span", { class: "cm-wl", text: "태그 " + cmW.tags.length + "/" + CM_TAG_MAX }));
    const used = new Set();
    myGroups().forEach((g) => {
      if (g.accs.length < 2 || !g.accs.every((t) => hasTag(t.id))) return;
      const tags = cmW.tags.filter((x) => g.accs.some((t) => t.id === x.id));
      tags.forEach((x) => used.add(x.id));
      const lock = tags.every((x) => x.lock);
      const c = el("span", { class: "cm-chip grp" + (lock ? " lock" : ""), title: tags.map((x) => x.label).join(", ") + (lock ? " (지금 보고 있는 커뮤니티라 뺄 수 없음)" : "") }, [
        el("i", { class: "cm-gtag", text: "그룹" }), el("span", { text: g.name + " · " + tags.length + "개" }),
      ]);
      if (!lock) c.appendChild(xBtn(g.name + " 그룹", () => dropTags(g.accs.map((t) => t.id))));
      tagBox.appendChild(c);
    });
    cmW.tags.filter((t) => !used.has(t.id)).forEach((t) => {
      const c = el("span", { class: "cm-chip" + (t.lock ? " lock" : ""), title: t.lock ? "지금 보고 있는 커뮤니티의 계정(뺄 수 없음)" : "" }, [pIcon(t.platform), el("span", { text: t.label })]);
      if (!t.lock) c.appendChild(xBtn(t.label, () => dropTags([t.id])));
      tagBox.appendChild(c);
    });
    if (!cmW.tags.length) tagBox.appendChild(el("span", { class: "cm-wnone", text: "태그 없음 · 전체 커뮤니티에만 보입니다" }));
    tagAdd.textContent = tagPick.hidden ? "＋ 그룹·계정 태그" : "고르기 닫기";
    tagAdd.setAttribute("aria-expanded", String(!tagPick.hidden));
    tagAdd.hidden = !myAccs().length;
    tagBox.appendChild(tagAdd);
  };
  // 태그 고르기 칸
  const drawPick = () => {
    if (tagPick.hidden) return;
    tagList.textContent = "";
    const q = tagQ.value.trim().toLowerCase();
    const hit = (t) => !q || [cmAcctLabel(t), t.id, PLATFORM[t.platform]].join(" ").toLowerCase().includes(q);
    const accBtn = (t) => {
      const on = hasTag(t.id), lock = on && cmW.tags.find((x) => x.id === t.id).lock;
      const b = el("button", { type: "button", class: "cm-tpa" + (on ? " on" : ""), "aria-pressed": String(on), title: lock ? "지금 보고 있는 커뮤니티의 계정(뺄 수 없음)" : on ? "태그 빼기" : "태그하기" }, [pIcon(t.platform), el("span", { text: cmAcctLabel(t) })]);
      if (lock) b.disabled = true;
      b.addEventListener("click", () => (hasTag(t.id) ? dropTags([t.id]) : addTag(accTag(t))));
      return b;
    };
    const groups = myGroups().filter((g) => !q || g.name.toLowerCase().includes(q) || g.accs.some(hit));
    if (groups.length) tagList.appendChild(el("p", { class: "cm-tph", text: "그룹 · 이름을 누르면 그룹의 계정을 한 번에 넣거나 뺍니다" }));
    groups.forEach((g) => {
      const n = g.accs.filter((t) => hasTag(t.id)).length, all = n === g.accs.length;
      const locked = g.accs.every((t) => { const x = cmW.tags.find((y) => y.id === t.id); return x && x.lock; });
      const head = el("button", { type: "button", class: "cm-tpg" + (all ? " on" : n ? " part" : ""), "aria-pressed": all ? "true" : n ? "mixed" : "false",
        title: locked ? "지금 보고 있는 커뮤니티의 그룹(뺄 수 없음)" : all ? "이 그룹의 태그를 모두 뺍니다" : "이 그룹의 계정 " + g.accs.length + "개를 모두 태그합니다" }, [
        el("span", { class: "ck", "aria-hidden": "true", text: all ? "✓" : n ? "−" : "" }), el("b", { text: g.name }), el("span", { class: "cnt", text: n + "/" + g.accs.length }),
      ]);
      if (locked) head.disabled = true;
      head.addEventListener("click", () => (all ? dropTags(g.accs.map((t) => t.id)) : addTags(g.accs.map(accTag))));
      const accs = q && !g.name.toLowerCase().includes(q) ? g.accs.filter(hit) : g.accs;
      tagList.appendChild(el("div", { class: "cm-tprow" }, [head, el("div", { class: "cm-tpaccs" }, accs.map(accBtn))]));
    });
    const singles = myAccs().filter((t) => !groupsOf(t).length && hit(t));
    if (singles.length) {
      tagList.appendChild(el("p", { class: "cm-tph", text: "그룹에 없는 계정" }));
      tagList.appendChild(el("div", { class: "cm-tprow" }, [el("div", { class: "cm-tpaccs" }, singles.map(accBtn))]));
    }
    if (!groups.length && !singles.length) tagList.appendChild(el("p", { class: "cm-wnone", text: "찾는 그룹·계정이 없습니다." }));
  };
  // 고르기 칸 열면 글쓰기 칸 키움
  const showPick = () => {
    const w = $("cmWrite"), wr = w.getBoundingClientRect(), tb = tagBox.getBoundingClientRect(), pb = tagPick.getBoundingClientRect();
    if (w.scrollHeight > w.clientHeight + 1) {
      const d = Math.min(pb.bottom - wr.bottom + 8, tb.top - wr.top - 8);
      if (d > 0) w.scrollTop += d;
    } else {
      const d = Math.min(pb.bottom - window.innerHeight + 16, tb.top - 80);
      if (d > 0) window.scrollBy(0, d);
    }
  };
  const openPick = (on) => {
    tagPick.hidden = !on;
    $("cmWrite").classList.toggle("picking", on);
    if (on) { tagQ.value = ""; drawPick(); setTimeout(() => tagQ.focus({ preventScroll: true }), 0); }
    drawTags();
    if (on) setTimeout(showPick, 0);
  };
  tagAdd.addEventListener("click", () => openPick(tagPick.hidden));
  tagDone.addEventListener("click", () => { openPick(false); tagAdd.focus(); });
  tagQ.addEventListener("input", drawPick);
  tagQ.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
    if (e.key === "Escape") { e.stopPropagation(); if (tagQ.value) { tagQ.value = ""; drawPick(); } else { openPick(false); tagAdd.focus(); } }
  });
  // 이미 모은 글이면 그 계정을 태그로 제안
  const drawSug = () => {
    sug.textContent = "";
    const items = cmParseLinks(links.value).map((u) => cmW.found[u]).filter(Boolean);
    if (!items.length) { sug.hidden = true; return; }
    sug.appendChild(el("span", { class: "hint", text: "모은 글 " + items.length + "개 · 글에서 썸네일 카드로 보입니다" }));
    const seen = new Set();
    items.map(cmItemTag).filter((t) => t && !seen.has(t.id) && seen.add(t.id) && !cmW.tags.some((x) => x.id === t.id)).forEach((t) => {
      const b = el("button", { type: "button", class: "cm-chip go sug", title: "이 계정을 태그합니다" }, [document.createTextNode("＋"), pIcon(t.platform), el("span", { text: t.label + " 태그" })]);
      b.addEventListener("click", () => addTag(t));
      sug.appendChild(b);
    });
    sug.hidden = false;
  };
  let lookT = 0, lookGen = 0;
  const lookup = () => {
    clearTimeout(lookT);
    lookT = setTimeout(async () => {
      const urls = cmParseLinks(links.value).filter((u) => !(u in cmW.found)).slice(0, CM_LINK_MAX);
      if (urls.length) {
        const g = ++lookGen;
        let res = {};
        try { res = await cmCall("lookup", { urls }); } catch (e) { return; }
        if (g !== lookGen || !cmW) return;
        urls.forEach((u) => { cmW.found[u] = res[u] || null; });
      }
      if (cmW) drawSug();
    }, 350);
  };
  links.addEventListener("input", lookup);
  let findT = 0, findGen = 0;
  find.addEventListener("input", () => {
    clearTimeout(findT);
    const q = find.value.trim();
    if (!q) { found.hidden = true; found.textContent = ""; return; }
    findT = setTimeout(async () => {
      const g = ++findGen;
      let list = [];
      try { list = await cmCall("findItems", { q }); } catch (e) { return; }
      if (g !== findGen || !cmW) return;
      found.textContent = "";
      if (!list.length) found.appendChild(el("p", { class: "cm-empty sm", text: "찾는 글이 없습니다(이미 모은 글에서만 찾습니다)." }));
      // 썸네일 실패하면 뺌
      const cmFoundImg = (src) => { const im = el("img", { src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }); im.onerror = () => im.remove(); return im; };
      list.forEach((it) => {
        const b = el("button", { type: "button", class: "cm-fitem" }, [
          ...(it.thumb && thumbOk(it.thumb) ? [cmFoundImg(it.thumb)] : []),
          el("span", { class: "cm-iinfo" }, [el("b", { text: it.title || it.url }), el("span", { class: "cm-imeta" }, [pIcon(cmSrcPlat(it.source) || "youtube"), el("span", { text: it.author || "" })])]),
        ]);
        b.addEventListener("click", () => {
          const cur = cmParseLinks(links.value);
          if (!cur.includes(it.url)) {
            if (cur.length >= CM_LINK_MAX) { toast("링크는 " + CM_LINK_MAX + "개까지 넣을 수 있습니다.", "error"); return; }
            links.value = [...cur, it.url].join(" ");
          }
          cmW.found[it.url] = it;
          addTag(cmItemTag(it));
          find.value = ""; found.hidden = true; found.textContent = "";
          drawSug();
        });
        found.appendChild(b);
      });
      found.hidden = false;
    }, 300);
  });
  find.addEventListener("keydown", (e) => { if (e.key === "Escape" && find.value) { e.stopPropagation(); find.value = ""; found.hidden = true; } if (e.key === "Enter") e.preventDefault(); });
  pick.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    for (const f of [...file.files]) {
      if (cmW.imgs.length >= CM_IMG_MAX) { toast("사진은 " + CM_IMG_MAX + "장까지 붙일 수 있습니다."); break; }
      const d = await cmShrink(f);
      if (d && cmW) cmW.imgs.push(d); else if (!d) toast("‘" + f.name + "’은(는) 사진으로 읽을 수 없습니다.", "error");
    }
    file.value = "";
    if (cmW) drawThumbs();
  });
  const cancel = el("button", { type: "button", text: "취소" });
  const go = el("button", { type: "submit", class: "primary", text: ed ? "저장" : "등록" });
  cancel.addEventListener("click", cmCloseWrite);
  const form = el("form", { class: "cm-form" + (ed ? " editing" : "") }, [
    ...(ed ? [el("p", { class: "cm-wmode", text: "글 수정 · ‘" + ed.title + "’" })] : opts.share ? [el("p", { class: "cm-wmode", text: "커뮤니티에 공유 · 링크와 계정 태그를 채워 두었습니다" })] : []),
    el("div", { class: "cm-frow" }, [cat, title]), text, links,
    el("div", { class: "cm-wfindbox" }, [find, found]), sug,
    el("div", { class: "cm-frow" }, [pick, file, thumbs]), tagBox, tagPick, err,
    el("div", { class: "cm-frow end" }, [cancel, go]),
  ]);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!title.value.trim()) { title.focus(); return; }
    if (!text.value.trim()) { text.focus(); return; }
    const linkList = cmParseLinks(links.value);
    if (linkList.length > CM_LINK_MAX) { err.textContent = "링크는 " + CM_LINK_MAX + "개까지 넣을 수 있습니다."; err.hidden = false; return; }
    go.disabled = true; err.hidden = true;
    const body = { cat: cat.value, title: title.value, body: text.value, links: linkList, imgs: cmW.imgs, tags: cmW.tags.map((t) => ({ id: t.id, label: t.label })) };
    try {
      if (cmW.edit) {
        const p = await cmCall("edit", Object.assign({ id: cmW.edit }, body), 30000);
        cmCloseWrite();
        cmPatch(p.id, p);
        toast("글을 수정했습니다.");
        cmRender();
        return;
      }
      const p = await cmCall("write", body, 30000);
      cmCloseWrite();
      if (cmView.t === "list") { toast("글을 올렸습니다. 전체 커뮤니티에서 볼 수 있습니다."); cmGo({ t: "all" }, p.id); return; }
      // 스크랩만 보는 중이면 전체 글 보기로
      if (cmView.sc) { const n = { ...cmView }; delete n.sc; toast("글을 올렸습니다."); cmGo(n, p.id); return; }
      cmCat = ""; cmQ = ""; cmTagF = null; $("cmFind").value = ""; cmOpenId = p.id; cmCmts[p.id] = [];
      toast("글을 올렸습니다.");
      cmSyncHash(false);
      cmLoad();
    } catch (er) { go.disabled = false; err.textContent = er.message; err.hidden = false; }
  });
  box.textContent = ""; box.appendChild(form); box.hidden = false;
  cmRender();
  drawThumbs(); drawTags();
  if (links.value) lookup();
  box.scrollTop = 0;
  title.focus();
}

/* ---------- 홈 자세히보기 → 커뮤니티에 공유 ---------- */
// 계정이 든 그룹 커뮤니티에서 (여러 그룹이면 고름)
function cmShareItem(it) {
  if (!connected || !it) return;
  const acc = trackedOf(it.via);
  const gs = acc ? cmGroupsOf(acc.id) : [];
  const open = (chosen) => {
    if (chosen.length <= 1) { cmGo(cmGrpView(chosen[0] || null)); cmOpenWrite({ share: { url: it.url, item: it } }); return; }
    cmGo({ t: "all" });
    cmOpenWrite({ share: { url: it.url, item: it }, lockIds: [...new Set(chosen.flatMap((g) => g.ids))], groups: chosen.map((g) => g.name) });
  };
  if (gs.length < 2) { open(gs); return; }
  const boxes = gs.map((g) => {
    const cb = el("input", { type: "checkbox", "aria-label": g.name });
    cb.checked = true; cb._g = g;
    return el("label", { class: "yh-row" }, [el("span", { class: "yh-t" }, [el("b", { text: g.name }), el("small", { text: "계정 " + g.ids.length + "개 · " + platOrder([...new Set(g.accs.map((t) => t.platform))]).map((p) => PLATFORM[p]).join("·") })]), cb]);
  });
  settingsBox("cmshare", "어느 그룹 커뮤니티에 공유할까요?", [el("p", { class: "hint", text: (acc ? cmAcctLabel(acc) : "이 계정") + " 이(가) 든 그룹입니다. 고른 그룹 커뮤니티 모두에 글이 올라갑니다(여러 개 가능)." }), el("div", { class: "yh-rows" }, boxes)], () => {
    const chosen = boxes.map((b) => b.querySelector("input")).filter((c) => c.checked).map((c) => c._g);
    if (!chosen.length) { toast("공유할 그룹을 하나 이상 고르세요.", "error"); return; }
    open(chosen);
  }, "글쓰기");
}

/* ---------- 버튼 연결 ---------- */
(function () {
  $("navCommunity").addEventListener("click", () => {
    // 커뮤니티 안에서 다시 누르면 목록으로
    if (page === "community") cmGo({ t: "list" });
    else goPage("community");
    window.scrollTo(0, 0);
  });
  $("cmBack").addEventListener("click", () => { const b = cmBackTo(); if (b) b.go(); });
  $("cmNew").addEventListener("click", () => { if (cmW && !cmW.edit) cmCloseWrite(); else cmOpenWrite(); });
  $("cmBell").addEventListener("click", (e) => { e.stopPropagation(); cmToggleNotif(); });
  $("cmScrap").querySelector(".ic").innerHTML = CM_STAR;
  $("cmScrap").addEventListener("click", () => {
    const v = cmView;
    if (v.t === "all" || v.t === "grp") { const n = { ...v }; if (v.sc) delete n.sc; else n.sc = true; cmGo(n); }
    else cmGo({ t: "all", sc: true });
  });
  $("vShare").addEventListener("click", () => { const it = viewCtx[viewIdx]; if (!it) return; closeViewer(); cmShareItem(it); });
  let t = 0;
  $("cmFind").addEventListener("input", () => {
    if (cmView.t === "list") { cmRenderList(); return; }
    clearTimeout(t);
    t = setTimeout(() => { const v = $("cmFind").value.trim(); if (v === cmQ) return; cmQ = v; cmOpenId = 0; cmPosts = []; cmSyncHash(false); cmLoad(); }, 300);
  });
  $("cmFind").addEventListener("keydown", (e) => { if (e.key === "Escape" && $("cmFind").value) { e.stopPropagation(); $("cmFind").value = ""; $("cmFind").dispatchEvent(new Event("input")); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("cmNotif").hidden) { e.stopPropagation(); cmCloseNotif(); } }, true);
})();
