/* ---------- 관리(관리자 전용) : 대시보드 · 사용자 · SNS 계정 상태 · 커뮤니티 · 서버 ----------
   서버의 /api/admin(server/admin.py)을 부릅니다. 관리자가 아니면 서버가 거절하므로 화면은 탭만 숨깁니다. */
const AD_RESET_PW = "000000"; // server/admin.py의 RESET_PW와 같은 값(안내 문구용)
const AD_STATE = {
  error: { t: "오류", c: "bad" }, login: { t: "로그인 필요", c: "bad" }, stale: { t: "오래됨", c: "warn" },
  never: { t: "아직 안 모음", c: "warn" }, running: { t: "수집 중", c: "run" }, ok: { t: "정상", c: "ok" }, off: { t: "수집 안 함", c: "off" },
};
const AD_STATE_ORDER = ["error", "login", "stale", "never", "running", "ok", "off"];
// 지난 서버 자동 수집에서 그 페이지가 어떻게 됐는지(문제 있는 계정에만 보여 줌, server/admin.py의 auto_states)
const AD_AUTO = {
  visited: "지난 자동 수집에서 열어 봄", skipped: "지난 자동 수집: 방금 모은 페이지라 건너뜀", failed: "지난 자동 수집: 오류",
  unfinished: "지난 자동 수집: 열었지만 끝나지 않음(서버 로그 확인)", noLogin: "지난 자동 수집: 테스트 계정 로그인이 안 돼 뺌",
  notTarget: "지난 자동 수집 대상이 아님(모든 사용자가 숨김·수집 끔이거나, 그 뒤에 추가·변경됨)",
};
const AD_ACCT_NAME = { youtube: "유튜브", x: "X 수집용", instagram: "인스타 수집용", "x-search": "X 검색용", "instagram-search": "인스타 검색용" };

let adTab = "users", adUsers = [], adUid = "", adDetail = null, adSel = new Set(), adAccts = [], adQueued = [], adServer = null, adComm = null, adTimer = 0, adGen = 0;
const AD_TABS = [["dash", "adTabDash", "adDash"], ["users", "adTabUsers", "adUsers"], ["accts", "adTabAccts", "adAccts"], ["comm", "adTabComm", "adComm"], ["server", "adTabServer", "adServer"]];
try { const t = localStorage.getItem("snsAdminTab"); if (AD_TABS.some((x) => x[0] === t)) adTab = t; } catch (e) {}   // 마지막으로 본 탭

async function adminCall(action, body, ms) {
  const used = sess;
  const r = await apiPost("/api/admin", Object.assign({ session: used, action }, body || {}), ms);
  if (r.status === 401) throw sessionLost(used);
  let j;
  try { j = await r.json(); } catch (e) { const er = new Error("서버에 연결할 수 없습니다."); er.offline = true; throw er; }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  return j.result;
}
function setAdmin(on) { isAdmin = !!on; applyPage(); }

// 보이는 동안만 15초마다 새로 읽습니다(입력 중이거나 확인 창이 떠 있으면 건너뜀).
function adminShown(on) {
  clearInterval(adTimer); adTimer = 0;
  if (!on) return;
  adTabUI();
  adLoad();
  adTimer = setInterval(() => {
    if (document.hidden || $("adminPanel").hidden || document.querySelector(".ad-modal") || (document.activeElement && document.activeElement.closest && document.activeElement.closest("#adminPanel input, #adminPanel select"))) return;
    adLoad(true);
  }, 15000);
}

function adAgo(ms) {
  if (!ms) return "없음";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "방금";
  if (s < 3600) return Math.floor(s / 60) + "분 전";
  if (s < 86400) return Math.floor(s / 3600) + "시간 전";
  return Math.floor(s / 86400) + "일 전";
}
const adDate = (ms) => (ms ? new Date(ms).toLocaleString("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const adWhen = (ms) => el("span", { class: "ad-when", text: adAgo(ms), title: adDate(ms) });
const adProfileUrl = (a) => profileUrl(a);   // core.js
function adBtn(text, fn, cls, title) {
  const b = el("button", { type: "button", class: "ad-btn" + (cls ? " " + cls : ""), text });
  if (title) b.title = title;
  b.addEventListener("click", async () => {
    if (b.disabled) return;
    b.disabled = true;
    try { await fn(); } catch (e) { showErr(e); } finally { b.disabled = false; }
  });
  return b;
}
const adBadge = (text, cls) => el("span", { class: "ad-badge" + (cls ? " " + cls : ""), text });

// 확인 창(input: 값을 받을 때 처음 값). 확인하면 true 또는 입력값, 취소하면 null.
function adAsk({ title, text, ok = "확인", danger = false, input = null, placeholder = "" }) {
  return new Promise((done) => {
    const back = el("div", { class: "modal-back ad-modal", role: "dialog", "aria-modal": "true", "aria-label": title });
    const box = el("div", { class: "modal" });
    const inp = input === null ? null : el("input", { type: "text", maxlength: "30", autocomplete: "off", placeholder });
    if (inp) inp.value = input;
    const finish = (v) => { back.remove(); document.removeEventListener("keydown", onKey, true); done(v); };
    const okB = el("button", { type: "button", class: danger ? "danger" : "primary", text: ok });
    const noB = el("button", { type: "button", text: "취소" });
    okB.addEventListener("click", () => finish(inp ? inp.value.trim() : true));
    noB.addEventListener("click", () => finish(null));
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); finish(null); }
      if (e.key === "Enter" && inp && document.activeElement === inp) { e.preventDefault(); okB.click(); }
    };
    document.addEventListener("keydown", onKey, true);
    back.addEventListener("click", (e) => { if (e.target === back) finish(null); });
    box.append(el("h2", { text: title }));
    if (text) box.append(el("p", { class: "hint", text }));
    if (inp) box.append(inp);
    box.append(el("div", { class: "foot" }, [noB, okB]));
    back.append(box);
    document.body.append(back);
    (inp || okB).focus();
  });
}

/* ----- 탭 ----- */
function adTabUI() {
  AD_TABS.forEach(([k, b, v]) => { $(b).classList.toggle("on", k === adTab); $(b).setAttribute("aria-selected", String(k === adTab)); $(v).hidden = k !== adTab; });
  // 사용자 탭에서만 쓰는 '사용자 n명' 같은 글자는 탭을 바꾸면 그 탭 것으로 다시 씁니다
  $("adCount").textContent = "";
}
function adSetTab(t) {
  const changed = adTab !== t;
  adTab = t;
  try { localStorage.setItem("snsAdminTab", t); } catch (e) {}
  adTabUI();
  if (changed) $("adminPanel").scrollTop = 0;   // 다른 탭으로 가면 맨 위부터
  adLoad();
}
// 탭 단추에 처리할 신고 수(커뮤니티 표시와 같이 30초마다 맞춤)
function adPaintCommTab() {
  const n = adComm ? adComm.counts.reports : (typeof cmBadge !== "undefined" ? cmBadge.reports : 0);
  const b = $("adTabComm");
  b.querySelector(".n").textContent = n ? " · 신고 " + n : "";
  b.classList.toggle("alert", n > 0);
}
async function adLoad(quiet) {
  const gen = ++adGen;
  try {
    if (adTab === "dash") {
      const s = await adminCall("dashboard", {}, 20000);
      if (gen !== adGen) return;
      adDash = s; renderAdDash();
    } else if (adTab === "users") {
      const list = await adminCall("users");
      if (gen !== adGen) return;
      adUsers = list;
      renderAdUsers();
      if (adUid) await adOpenUser(adUid, true);
    } else if (adTab === "accts") {
      const r = await adminCall("accounts", {}, 20000);
      if (gen !== adGen) return;
      adAccts = r.accounts; adQueued = r.queued || []; renderAdAccts();
    } else if (adTab === "comm") {
      const c = await adminCall("community", {}, 20000);
      if (gen !== adGen) return;
      adComm = c; renderAdComm();
    } else {
      const s = await adminCall("server");
      if (gen !== adGen) return;
      adServer = s; renderAdServer();
    }
  } catch (e) { if (!quiet) showErr(e); }
}

/* ----- 사용자 목록 ----- */
function renderAdUsers() {
  const box = $("adUserList"), q = $("adFind").value.trim().toLowerCase();
  box.textContent = "";
  $("adCount").textContent = "사용자 " + adUsers.length + "명";
  const list = adUsers.filter((u) => !q || u.id.includes(q));
  if (!list.length) { box.append(el("p", { class: "hint", text: q ? "찾는 아이디가 없습니다." : "사용자가 없습니다." })); return; }
  list.forEach((u) => {
    const b = el("button", { type: "button", class: "ad-user" + (u.id === adUid ? " on" : ""), role: "option", "aria-selected": String(u.id === adUid) }, [
      el("span", { class: "ad-dot" + (u.running ? " run" : u.logins ? " live" : ""), title: u.running ? "수집 중" : u.logins ? "로그인된 기기 " + u.logins + "대" : "로그인된 기기 없음" }),
      el("span", { class: "ad-uid", text: u.id }),
    ]);
    if (u.admin) b.append(adBadge("관리자", "admin"));
    if (u.mustChange) b.append(adBadge("비번 초기화됨", "warn"));
    b.append(el("span", { class: "ad-umeta", text: "계정 " + u.accounts + (u.groups ? " · 그룹 " + u.groups : "") + (u.hidden ? " · 숨김 " + u.hidden : "") + " · 수집 " + adAgo(u.lastRun) }));
    b.addEventListener("click", () => { if (adUid !== u.id) adSel = new Set(); adUid = u.id; renderAdUsers(); adOpenUser(u.id); });
    box.append(b);
  });
}

async function adOpenUser(uid, quiet) {
  const d = $("adDetail");
  if (!quiet) { d.textContent = ""; d.append(el("p", { class: "hint", text: uid + " 불러오는 중…" })); }
  try {
    const u = await adminCall("user", { uid });
    if (adUid !== uid) return;
    adDetail = u;
    const ids = new Set(u.tracked.map((t) => t.id));
    adSel = new Set([...adSel].filter((id) => ids.has(id)));
    renderAdDetail();
  } catch (e) {
    if (adUid !== uid) return;
    if (/없는 사용자/.test(e.message)) { adUid = ""; adDetail = null; d.textContent = ""; d.append(el("p", { class: "hint", text: e.message })); return; }
    if (!quiet) showErr(e);
  }
}

// 사용자 데이터를 고친 뒤: 목록·상세를 다시 읽습니다.
async function adAfter(msg) { if (msg) toast(msg); await adLoad(true); }

/* ----- 사용자 상세 ----- */
// 사용자의 그룹(서버 groups.py): 그룹마다 계정(그 그룹에서의 숨김 값과 함께). 여러 그룹에 든 계정은 그룹마다. 그룹 없는 계정은 따로
function adGroups(u) {
  const byId = new Map(u.tracked.map((t) => [t.id, t])), inGroup = new Set();
  const groups = (u.groups || []).map((g) => ({ g, accs: g.members.map((m) => (inGroup.add(m.id), byId.get(m.id) && { ...byId.get(m.id), mhidden: !!m.hidden })).filter(Boolean) })).filter((x) => x.accs.length);
  const singles = u.tracked.filter((t) => !inGroup.has(t.id)).map((t) => ({ ...t, mhidden: t.hidden === true }));
  return { groups, singles };
}
function renderAdDetail() {
  const u = adDetail, d = $("adDetail");
  // 다시 그려도 입력 중이던 그룹 이름은 남깁니다
  const keepName = $("adGName") ? $("adGName").value : "";
  d.textContent = "";
  if (!u) return;
  const st = u.status || {};
  const head = el("div", { class: "ad-dhead" }, [el("h3", { text: u.id })]);
  if (u.admin) head.append(adBadge("관리자", "admin"));
  if (u.mustChange) head.append(adBadge("비밀번호 초기화됨 · 아직 안 바꿈", "warn"));
  if (st.running) head.append(adBadge("수집 중", "run"));
  d.append(head);
  d.append(el("p", { class: "ad-meta" }, [
    document.createTextNode("가입 " + adDate(u.createdAt) + " · 로그인된 기기 " + u.logins + "대 · 본 글 기록 " + u.seen + "개 · 마지막 수집 "), adWhen(st.lastRun),
  ]));
  if (st.message) d.append(el("p", { class: "ad-msg", text: st.message }));

  // 사용자 단위 작업
  const acts = el("div", { class: "ad-acts" });
  acts.append(adBtn("지금 수집", async () => { await adminCall("collect", { uid: u.id }); await adAfter(u.id + "의 추적 계정 수집을 요청했습니다."); }, "", "이 사용자의 추적 계정을 지금 모읍니다"));
  if (st.running) acts.append(adBtn("수집 멈추기", async () => { await adminCall("cancel", { uid: u.id }); await adAfter("수집을 멈추도록 했습니다."); }));
  acts.append(adBtn("수집한 글 비우기", async () => {
    if (!(await adAsk({ title: u.id + "의 수집한 글을 비울까요?", text: "지금까지 모은 글이 이 사용자에게 보이지 않게 됩니다(추적 계정은 그대로, 다음 수집부터 다시 모임). 읽음 표시도 모든 기기에서 지워집니다. 다른 사용자에게는 영향이 없습니다.", ok: "비우기", danger: true }))) return;
    await adminCall("clearItems", { uid: u.id }); await adAfter("수집한 글을 비웠습니다.");
  }));
  acts.append(adBtn("본 글 기록 지우기", async () => {
    if (!(await adAsk({ title: u.id + "의 본 글 기록을 지울까요?", text: "읽은 글 표시(흐리게)가 이 사용자의 모든 기기에서 사라집니다.", ok: "지우기", danger: true }))) return;
    const n = await adminCall("clearSeen", { uid: u.id }); await adAfter("본 글 기록 " + n + "개를 지웠습니다.");
  }));
  const lockTip = u.admin ? "관리자 계정은 여기서 바꿀 수 없습니다(계정 메뉴 또는 서버 PC의 admin_setup)" : "";
  const rp = adBtn("비밀번호 초기화", async () => {
    if (!(await adAsk({ title: u.id + "의 비밀번호를 초기화할까요?", text: "비밀번호가 " + AD_RESET_PW + "(으)로 바뀌고 모든 기기에서 로그아웃됩니다. 사용자가 다음에 로그인하면 새 비밀번호로 바꾸라는 안내가 뜹니다.", ok: "초기화", danger: true }))) return;
    await adminCall("resetPassword", { uid: u.id }); await adAfter(u.id + "의 비밀번호를 " + AD_RESET_PW + "(으)로 초기화했습니다.");
  }, "", lockTip);
  const del = adBtn("사용자 삭제", async () => {
    const v = await adAsk({ title: u.id + " 사용자를 삭제할까요?", text: "아이디와 추적 계정·설정·본 글 기록이 모두 지워집니다. 되돌릴 수 없습니다. 확인하려면 아이디를 그대로 적으세요.", ok: "삭제", danger: true, input: "", placeholder: u.id });
    if (v === null) return;
    if (v !== u.id) { toast("아이디가 맞지 않아 삭제하지 않았습니다.", "error"); return; }
    await adminCall("deleteUser", { uid: u.id });
    adUid = ""; adDetail = null; adSel = new Set();
    $("adDetail").textContent = ""; $("adDetail").append(el("p", { class: "hint", text: "삭제했습니다. 왼쪽에서 사용자를 고르세요." }));
    await adAfter(u.id + " 사용자를 삭제했습니다.");
  }, "danger", lockTip);
  if (u.admin) { rp.disabled = true; del.disabled = true; }
  acts.append(rp, del);
  d.append(acts);

  // 매체별 수집 켜기·끄기, 기본 기간
  const set = el("div", { class: "ad-set" }, [el("b", { text: "수집 설정" })]);
  ["youtube", "x", "instagram"].forEach((p) => {
    const on = (u.settings || {})[p] !== false;
    const b = el("button", { type: "button", class: "ad-plat" + (on ? " on" : ""), "aria-pressed": String(on), title: PLATFORM[p] + (on ? " 수집 켜짐 (눌러서 끄기)" : " 수집 꺼짐 (눌러서 켜기)") }, [
      el("span", { class: "mg-pi" }, [pIcon(p)]), el("span", { text: PLATFORM[p] + (on ? " 켜짐" : " 꺼짐") }),
    ]);
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await adminCall("setUser", { uid: u.id, settings: { ...(u.settings || {}), [p]: !on } }); await adAfter(u.id + "의 " + PLATFORM[p] + " 수집을 " + (on ? "껐습니다." : "켰습니다.")); }
      catch (e) { showErr(e); } finally { b.disabled = false; }
    });
    set.append(b);
  });
  const wd = el("select", { "aria-label": "기본 가져올 기간" });
  [7, 14, 30, 60].forEach((n) => { const o = el("option", { value: String(n), text: "기본 기간 " + daysText(n) }); if (n === u.windowDays) o.selected = true; wd.append(o); });
  wd.addEventListener("change", async () => {
    try { await adminCall("setUser", { uid: u.id, windowDays: Number(wd.value) }); await adAfter("기본 기간을 " + daysText(Number(wd.value)) + "(으)로 바꿨습니다."); } catch (e) { showErr(e); }
  });
  set.append(wd);
  d.append(set);

  // 그룹·계정
  const { groups, singles } = adGroups(u);
  const nG = groups.filter((x) => x.g.id !== "notice").length;
  d.append(el("div", { class: "ad-sub" }, [el("b", { text: "추적 계정 " + u.tracked.length + "개" + (nG ? " · 그룹 " + nG + "개" : "") }),
    el("span", { class: "hint", text: "계정이나 그룹 이름을 눌러 고른 뒤 아래 막대에서 고칩니다." })]));
  if (!u.tracked.length) d.append(el("p", { class: "hint", text: "추적 중인 계정이 없습니다." }));
  const list = el("div", { class: "mg-list ad-glist" });
  groups.sort((a, b) => (b.g.id === "notice") - (a.g.id === "notice") || a.g.name.localeCompare(b.g.name)).forEach((x) => list.append(adGroupCard(x.g, x.accs)));
  if (singles.length) list.append(adGroupCard(null, singles));
  d.append(list);
  d.append(adSelBar(keepName));
}

function adToggle(ids) {
  const all = ids.every((id) => adSel.has(id));
  ids.forEach((id) => (all ? adSel.delete(id) : adSel.add(id)));
  renderAdDetail();
}
// g: 그룹(null이면 그룹화하지 않은 계정). 계정의 mhidden은 그 그룹에서의 숨김(그룹 없는 계정은 계정의 숨김)
function adGroupCard(g, accs) {
  const u = adDetail, ids = accs.map((t) => t.id), group = g ? g.name : "", notice = !!g && g.id === "notice";
  const nSel = ids.filter((id) => adSel.has(id)).length, all = nSel === ids.length;
  const hidden = group ? accs.every((t) => t.mhidden) : false;
  const days = [...new Set(accs.map((t) => t.days || 0))];
  const sel = el("button", { type: "button", class: "mg-gsel", "aria-pressed": String(all), "aria-label": (group ? "‘" + group + "’ 그룹" : "그룹화하지 않은 계정") + " " + ids.length + "개 " + (all ? "모두 풀기" : "모두 고르기") }, [
    el("span", { class: "mg-check" + (all ? " on" : nSel ? " part" : ""), "aria-hidden": "true" }),
    el("span", { class: "mg-gtext" }, [
      el("span", { class: "mg-gname", text: group || "그룹화하지 않은 계정" }),
      el("span", { class: "mg-gmeta", text: (notice ? "공지 · 보기 방식 " + ({ off: "완전 숨김", new: "새 공지가 있을 때만", always: "상시" }[g.nmode] || g.nmode) + " · " : hidden ? "숨김 · " : "") + "계정 " + ids.length + (group && !notice ? " · " + (days.length === 1 ? daysText(days[0]) : "기간 섞임") : "") }),
    ]),
  ]);
  sel.addEventListener("click", () => adToggle(ids));
  const head = el("div", { class: "mg-ghead" }, [sel]);
  if (group && !notice) {   // 공지 그룹은 사용자가 보기 방식을 정함
    head.append(iconBtn("rename", "‘" + group + "’ 그룹 이름 바꾸기", "ar:" + g.id, async () => {
      const v = await adAsk({ title: "‘" + group + "’ 그룹 이름 바꾸기", ok: "저장", input: group, placeholder: "새 그룹 이름" });
      if (!v || v === group) return;
      try { await adminCall("editTracked", { uid: u.id, gid: g.id, change: { rename: v } }); await adAfter("그룹 이름을 ‘" + v + "’(으)로 바꿨습니다."); } catch (e) { showErr(e); }
    }));
    head.append(iconBtn(hidden ? "hidden" : "shown", "‘" + group + "’ 그룹 " + (hidden ? "다시 보이게 하기" : "숨기기") + "(이 그룹에서만)", "ae:" + g.id, async () => {
      try { await adminCall("editTracked", { uid: u.id, gid: g.id, ids, change: { hidden: !hidden } }); await adAfter("‘" + group + "’ 그룹을 " + (hidden ? "다시 보이게 했습니다." : "숨겼습니다.")); } catch (e) { showErr(e); }
    }));
  }
  const chips = accs.map((t) => {
    const on = adSel.has(t.id), c = (u.counts || {})[t.id];
    const b = el("button", { type: "button", class: "mg-acc" + (on ? " sel" : "") + (t.mhidden ? " off" : ""), "aria-pressed": String(on),
      title: PLATFORM[t.platform] + " " + accName(t) + " · 글 " + (c ? c.n : 0) + "개" + (t.mhidden ? " · " + (g ? "이 그룹에서 숨김" : "숨김") : "") + (t.hidden ? " · 수집 안 함(어디에서도 안 보임)" : "") },
    [el("span", { class: "mg-pi" }, [pIcon(t.platform)]), el("span", { class: "mg-an", text: accName(t) }), el("span", { class: "mg-ad", text: (t.mhidden ? "숨김 · " : "") + (notice ? "" : daysText(t.days) + " · ") + "글 " + (c ? c.n : 0) })]);
    b.addEventListener("click", () => adToggle([t.id]));
    return b;
  });
  return el("section", { class: "mg-group" + (group ? "" : " mg-singles") + (hidden ? " off" : "") + (nSel ? " has-sel" : "") }, [head, el("div", { class: "mg-accs" }, chips)]);
}

function adSelBar(keepName) {
  const u = adDetail, ids = [...adSel];
  const bar = el("div", { class: "mg-bar ad-bar" + (ids.length ? "" : " empty") });
  const info = el("div", { class: "mg-selinfo" });
  if (!ids.length) info.append(el("span", { class: "ph", text: "계정이나 그룹 이름을 눌러 고르세요 (여러 개 가능)" }));
  else info.append(el("b", { text: ids.length + "개 계정 선택" }));
  const row = el("div", { class: "mg-selrow" }, [info]);
  if (ids.length) {
    const clr = el("button", { type: "button", class: "mg-link", text: "선택 해제" });
    clr.addEventListener("click", () => { adSel = new Set(); renderAdDetail(); });
    row.append(clr);
  }
  bar.append(row);
  if (!ids.length) return bar;
  const edit = async (change, msg) => {
    await adminCall("editTracked", { uid: u.id, ids, change });
    if (change.remove) adSel = new Set();
    await adAfter(msg);
  };
  const dd = el("select", { "aria-label": "고른 계정의 가져올 기간" });
  [[0, "기본(사용자 기본 기간)"], [7, "1주 (7일)"], [14, "2주 (14일)"], [30, "1개월 (30일)"], [60, "2개월 (60일)"]].forEach(([v, t]) => dd.append(el("option", { value: String(v), text: t })));
  const gName = el("input", { id: "adGName", type: "text", maxlength: "30", placeholder: "그룹 이름", autocomplete: "off", "aria-label": "넣을 그룹 이름" });
  gName.value = keepName || "";
  const allHidden = ids.every((id) => (u.tracked.find((t) => t.id === id) || {}).hidden);
  bar.append(el("div", { class: "mg-actions" }, [
    el("div", { class: "mg-act" }, [dd, adBtn("기간 적용", () => edit({ days: Number(dd.value) }, "기간을 바꿨습니다."))]),
    el("div", { class: "mg-act" }, [gName,
      adBtn("그룹에 넣기", () => { const g = gName.value.trim(); if (!g) { toast("그룹 이름을 적으세요.", "error"); return; } return edit({ addGroup: g }, "‘" + g + "’ 그룹에 넣었습니다(든 다른 그룹은 그대로).").then(() => { if ($("adGName")) $("adGName").value = ""; }); }),
      adBtn("모든 그룹에서 빼기", () => edit({ ungroup: true }, "모든 그룹에서 뺐습니다."))]),
    el("div", { class: "mg-act" }, [
      adBtn(allHidden ? "다시 보이기" : "숨기기", () => edit({ hidden: !allHidden }, allHidden ? "든 모든 그룹에서 다시 보이게 했습니다(숨긴 동안 못 모은 글을 모읍니다)." : "든 모든 그룹에서 숨겼습니다(수집하지 않음).")),
      adBtn("제거", async () => {
        if (!(await adAsk({ title: "고른 계정 " + ids.length + "개를 제거할까요?", text: u.id + "의 추적 목록에서 빠집니다. 되돌릴 수 없습니다.", ok: "제거", danger: true }))) return;
        await edit({ remove: true }, "계정 " + ids.length + "개를 제거했습니다.");
      }, "danger"),
    ]),
  ]));
  return bar;
}

/* ----- SNS 계정 상태 ----- */
// 모든 계정 지금 수집: 사용자마다 '지금 최신화'를 누른 것과 같습니다(같은 페이지는 한 번만 엶). 수집 중인 사용자가 있으면 '모두 멈추기'도 보입니다.
function renderAdAcctActs() {
  const box = $("adAcctActs");
  box.textContent = "";
  const live = adAccts.filter((a) => a.owners.some((o) => !o.hidden && !o.off));
  const users = new Set(live.flatMap((a) => a.owners.filter((o) => !o.hidden && !o.off).map((o) => o.uid)));
  if (live.length) box.append(adBtn("모든 계정 지금 수집", async () => {
    if (!(await adAsk({ title: "모든 계정을 지금 수집할까요?", text: "사용자 " + users.size + "명 · 계정 " + live.length + "개. 사용자마다 ‘지금 최신화’를 누른 것과 같이 설정한 기간 끝까지 확인합니다(같은 계정은 한 번만 엶). 숨긴 계정·수집을 끈 매체는 빼고, 사용자마다 앞의 30개 계정만 모읍니다. 계정이 많으면 오래 걸리고, 그동안 서버 테스트 계정이 사이트를 자주 엽니다.", ok: "수집" }))) return;
    const r = await adminCall("collectAll");
    toast(r.users ? "사용자 " + r.users + "명의 수집을 시작했습니다." : "모을 계정이 없습니다.");
    await adLoad(true);
  }, "", "모든 사용자의 추적 계정을 지금 모읍니다"));
  if (adQueued.length) box.append(adBtn("모두 멈추기 (" + adQueued.length + "명)", async () => {
    const r = await adminCall("cancelAll");
    toast("사용자 " + r.users + "명의 수집을 멈춥니다(남은 페이지는 열지 않습니다).");
    await adLoad(true);
  }, "danger", "수집 대기·진행 중인 사용자: " + adQueued.join(", ")));
}
function renderAdAccts() {
  renderAdAcctActs();
  const box = $("adAcctList"), stSel = $("adAcctState"), plat = $("adAcctPlat").value, q = $("adAcctFind").value.trim().toLowerCase();
  const n = {};
  adAccts.forEach((a) => { n[a.state] = (n[a.state] || 0) + 1; });
  const cur = stSel.value;
  stSel.textContent = "";
  stSel.append(el("option", { value: "", text: "모든 상태 (" + adAccts.length + ")" }));
  AD_STATE_ORDER.forEach((k) => { if (n[k]) stSel.append(el("option", { value: k, text: AD_STATE[k].t + " (" + n[k] + ")" })); });
  stSel.value = n[cur] ? cur : "";
  $("adCount").textContent = "SNS 계정 " + adAccts.length + "개";
  $("adAcctSum").textContent = AD_STATE_ORDER.filter((k) => n[k]).map((k) => AD_STATE[k].t + " " + n[k]).join(" · ");
  const list = adAccts.filter((a) => (!stSel.value || a.state === stSel.value) && (!plat || a.platform === plat) &&
    (!q || (a.handle || a.channelId || "").toLowerCase().includes(q) || a.owners.some((o) => o.uid.includes(q) || (o.group || "").toLowerCase().includes(q))))
    .sort((a, b) => AD_STATE_ORDER.indexOf(a.state) - AD_STATE_ORDER.indexOf(b.state) || a.platform.localeCompare(b.platform) || (a.handle || "").localeCompare(b.handle || ""));
  box.textContent = "";
  if (!list.length) { box.append(el("p", { class: "hint", text: adAccts.length ? "조건에 맞는 계정이 없습니다." : "추적 중인 SNS 계정이 없습니다." })); return; }
  list.forEach((a) => {
    const s = AD_STATE[a.state] || { t: a.state, c: "" };
    const url = adProfileUrl(a);
    const name = el(url ? "a" : "span", { class: "ad-aname", text: a.handle ? "@" + a.handle : a.channelId || a.id });
    if (url) { name.href = url; name.target = "_blank"; name.rel = "noopener noreferrer"; }
    const owners = el("div", { class: "ad-owners" }, a.owners.map((o) => {
      const b = el("button", { type: "button", class: "ad-owner" + (o.hidden || o.off ? " off" : ""), title: o.uid + (o.group ? " · 그룹 ‘" + o.group + "’" : "") + (o.hidden ? " · 숨김" : "") + (o.off ? " · 이 매체 수집 꺼짐" : "") + " (눌러서 사용자 보기)" },
        [el("span", { text: o.uid }), ...(o.group ? [el("small", { text: o.group })] : []), ...(o.hidden ? [el("small", { text: "숨김" })] : o.off ? [el("small", { text: "꺼짐" })] : [])]);
      b.addEventListener("click", () => { adUid = o.uid; adSel = new Set(); adSetTab("users"); });
      return b;
    }));
    const pages = el("div", { class: "ad-pages" }, a.pages.map((p) => el("div", { class: "ad-page" + (p.error ? " bad" : "") }, [
      el("span", { class: "ad-ptab", text: p.tab || "페이지" }),
      ...(p.active ? [adBadge("수집 중", "run")] : p.at ? [adWhen(p.at)] : []),
      el("span", { class: "ad-pwhy", text: p.at ? (p.error || p.why || "결과 없음") + (!p.error && !p.old ? " · 본 글 " + p.found + " · 새 글 " + p.added : "") + (p.mode ? " · " + (p.mode === "deep" ? "사용자 수집" : "자동 수집") : "") : "아직 모으지 않음" }),
      ...(p.error && p.okAt ? [el("span", { class: "hint", text: "마지막 성공 " + adAgo(p.okAt) })] : []),
      ...(p.auto && ["stale", "never", "error"].includes(a.state) ? [el("span", { class: "ad-pauto" + (p.auto === "visited" ? "" : " warn"), text: AD_AUTO[p.auto] || p.auto })] : []),
    ])));
    box.append(el("section", { class: "ad-acct st-" + s.c }, [
      el("div", { class: "ad-ahead" }, [el("span", { class: "mg-pi" }, [pIcon(a.platform)]), name, adBadge(s.t, s.c),
        el("span", { class: "ad-ameta", text: "글 " + a.items + "개" + (a.lastPost ? " · 최근 글 " + String(a.lastPost).slice(0, 10) : "") })]),
      owners, pages,
    ]));
  });
}

/* ----- 커뮤니티 ----- */
function adBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + "B";
  if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + "KB";
  if (n < 1073741824) return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + "MB";
  return (n / 1073741824).toFixed(2) + "GB";
}
// 커뮤니티 글로 가기(그 글을 펼친 화면, 댓글이면 그 댓글)
function adGoPost(pid, cid) { if (typeof cmGoPost === "function") cmGoPost(pid, cid || 0); }
const adPostLink = (id, title, cid) => { const b = el("button", { type: "button", class: "ad-plink", title: "커뮤니티에서 이 글 보기", text: title || "(지운 글)" }); b.addEventListener("click", () => adGoPost(id, cid)); return b; };
async function adCmDel(kind, id, what) {
  if (!(await adAsk({ title: (kind === "post" ? "글" : "댓글") + "을 지울까요?", text: what + " · " + (kind === "post" ? "댓글·사진·신고도 모두 지워집니다." : "답글이 달린 댓글은 ‘지운 댓글’로 자리만 남습니다.") + " 되돌릴 수 없습니다.", ok: "지우기", danger: true }))) return;
  await adminCall(kind === "post" ? "cmDelPost" : "cmDelComment", { id });
  toast((kind === "post" ? "글" : "댓글") + "을 지웠습니다.");
  await adLoad(true);
}
function renderAdComm() {
  const s = adComm, box = $("adComm");
  box.textContent = "";
  if (!s) return;
  const c = s.counts;
  $("adCount").textContent = "글 " + c.posts + " · 댓글 " + c.comments;
  // 왼쪽 '관리' 버튼의 신고 수도 바로 맞춤(평소에는 30초마다)
  if (typeof cmBadge !== "undefined" && cmBadge.reports !== c.reports) { cmBadge.reports = c.reports; cmPaintBadges(); }
  adPaintCommTab();
  const row = (k, v) => el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: k }), typeof v === "string" ? el("span", { text: v }) : v]);
  // 요약 · DB 정리
  const sumCard = el("section", { class: "ad-card" }, [el("h3", { text: "요약" }),
    row("글 · 댓글", c.posts + "개 · " + c.comments + "개"),
    row("사진", c.imgs + "장 · " + adBytes(c.imgBytes)),
    row("DB 파일", adBytes(c.dbBytes) + (c.dbBytes ? " (사진 " + Math.round((c.imgBytes / c.dbBytes) * 100) + "%)" : "")),
    row("스크랩", c.scraps + "개"),
    row("처리할 신고", c.reports ? adBadge(c.reports + "건", "bad") : adBadge("없음", "ok")),
    el("p", { class: "hint", text: "사진은 DB 파일 안에 저장됩니다. 글을 지운 뒤 ‘DB 정리’를 하면 지운 사진이 차지하던 공간이 파일에서 빠집니다(수집 중이면 잠시 기다렸다가 합니다)." }),
    el("div", { class: "ad-acts" }, [adBtn("DB 정리", async () => {
      if (!(await adAsk({ title: "DB 파일을 정리할까요?", text: "지운 글·사진이 차지하던 빈 공간을 돌려줍니다. DB가 크면 몇 초 걸리고, 그동안 다른 요청이 잠깐 기다립니다.", ok: "정리" }))) return;
      const r = await adminCall("vacuum", {}, 120000);
      toast("DB를 정리했습니다: " + adBytes(r.before) + " → " + adBytes(r.after));
      await adLoad(true);
    }, "", "지운 글·사진이 차지하던 공간을 파일에서 비웁니다")]),
  ]);
  box.append(el("div", { class: "ad-cards" }, [sumCard]));

  // 신고: 대상(글·댓글)별로. 보기 · 지우기 · 기각
  const rep = el("section", { class: "ad-sec" }, [el("h3", { text: "신고 " + s.reports.length + "건" }), el("p", { class: "hint", text: "자동으로 숨기지 않습니다. 내용을 보고 지우거나, 문제가 없으면 기각(신고만 지움)하세요." })]);
  if (!s.reports.length) rep.append(el("p", { class: "ad-none", text: "처리할 신고가 없습니다." }));
  s.reports.forEach((t) => {
    const isC = !!t.comment;
    const reasons = {};
    t.reports.forEach((r) => { reasons[r.reason] = (reasons[r.reason] || 0) + 1; });
    const card = el("div", { class: "ad-rep" }, [
      el("div", { class: "ad-rhead" }, [adBadge(isC ? "댓글" : "글", isC ? "" : "warn"), adPostLink(t.post, t.title, t.comment), el("span", { class: "ad-rwho", text: (t.author || "?") + " · 신고 " + t.reports.length + "건" }), adWhen(t.at)]),
      el("p", { class: "ad-rtext", text: t.text || "(내용 없음)" }),
      el("div", { class: "ad-rwhy" }, Object.entries(reasons).map(([r, n]) => adBadge(r + (n > 1 ? " " + n : ""), "bad"))),
      el("ul", { class: "ad-rlist" }, t.reports.map((r) => el("li", {}, [el("b", { text: r.who }), el("span", { text: " · " + r.reason + (r.memo ? " · “" + r.memo + "”" : "") + " · " }), adWhen(r.at)]))),
      el("div", { class: "ad-acts" }, [
        adBtn("보기", () => adGoPost(t.post, t.comment)),
        adBtn(isC ? "댓글 지우기" : "글 지우기", () => adCmDel(isC ? "comment" : "post", isC ? t.comment : t.post, "‘" + (isC ? t.text.slice(0, 40) : t.title) + "’"), "danger"),
        adBtn("기각", async () => { await adminCall("cmDismiss", { post: t.post, comment: t.comment || 0 }); toast("신고를 기각했습니다(내용은 그대로)."); await adLoad(true); }, "", "문제가 없으면 신고만 지웁니다"),
      ]),
    ]);
    rep.append(card);
  });
  box.append(rep);

  // 최근 글 · 사진이 큰 글 · 최근 댓글 · 사용자별
  const postTable = (title, list, empty) => {
    const sec = el("section", { class: "ad-sec" }, [el("h3", { text: title })]);
    if (!list.length) { sec.append(el("p", { class: "ad-none", text: empty })); return sec; }
    const t = el("div", { class: "ad-table" });
    list.forEach((p) => t.append(el("div", { class: "ad-trow" }, [
      el("span", { class: "ad-tcat", text: p.cat }), adPostLink(p.id, p.title),
      el("span", { class: "ad-tmeta", text: p.author + " · 댓글 " + p.comments + (p.imgs ? " · 사진 " + p.imgs + "장 " + adBytes(p.imgBytes) : "") + (p.editedAt ? " · 수정됨" : "") }),
      adWhen(p.at), adBtn("지우기", () => adCmDel("post", p.id, "‘" + p.title + "’"), "danger sm"),
    ])));
    sec.append(t);
    return sec;
  };
  box.append(postTable("최근 글", s.posts, "아직 글이 없습니다."));
  if (s.bigPosts.length) box.append(postTable("사진 용량이 큰 글", s.bigPosts, ""));
  const cs = el("section", { class: "ad-sec" }, [el("h3", { text: "최근 댓글" })]);
  if (!s.comments.length) cs.append(el("p", { class: "ad-none", text: "아직 댓글이 없습니다." }));
  else {
    const t = el("div", { class: "ad-table" });
    s.comments.forEach((m) => t.append(el("div", { class: "ad-trow" }, [
      el("b", { class: "ad-tcat", text: m.author }), el("span", { class: "ad-tbody", text: m.body }),
      el("span", { class: "ad-tmeta" }, [document.createTextNode("글 "), adPostLink(m.post, m.title, m.id)]),
      adWhen(m.at), adBtn("지우기", () => adCmDel("comment", m.id, "‘" + m.body.slice(0, 40) + "’"), "danger sm"),
    ])));
    cs.append(t);
  }
  box.append(cs);
  const us = el("section", { class: "ad-sec" }, [el("h3", { text: "사용자별" }), el("p", { class: "hint", text: "사진 용량이 큰 순서입니다. 아이디를 누르면 그 사용자의 관리 화면으로 갑니다." })]);
  if (!s.users.length) us.append(el("p", { class: "ad-none", text: "아직 글·댓글을 쓴 사용자가 없습니다." }));
  else {
    const t = el("div", { class: "ad-table" });
    s.users.forEach((u) => {
      const b = el("button", { type: "button", class: "ad-plink", text: u.id, title: u.id + " 사용자 보기" });
      b.addEventListener("click", () => { adUid = u.id; adSel = new Set(); adSetTab("users"); });
      t.append(el("div", { class: "ad-trow" }, [b, el("span", { class: "ad-tmeta", text: "글 " + u.posts + " · 댓글 " + u.comments + " · 사진 " + u.imgs + "장 " + adBytes(u.imgBytes) })]));
    });
    us.append(t);
  }
  box.append(us);
}

/* ----- 서버 ----- */
function renderAdServer() {
  const s = adServer, box = $("adServer");
  box.textContent = "";
  if (!s) return;
  $("adCount").textContent = "";
  const login = el("section", { class: "ad-card" }, [el("h3", { text: "서버 테스트 계정 로그인" })]);
  s.loginAccts.forEach((a) => {
    const v = s.login[a] || {};
    const state = a === "youtube" ? ["로그인 없이 수집", "ok"] : v.loggedIn === true ? ["로그인됨", "ok"] : v.loggedIn === false ? ["로그인 필요", "bad"] : ["모름", "warn"];
    login.append(el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: AD_ACCT_NAME[a] || a }), adBadge(state[0], state[1]),
      el("span", { class: "hint", text: v.at ? "확인 " + adAgo(v.at) : "" })]));
  });
  login.append(el("p", { class: "hint", text: "로그인이 필요하면 서버 PC에서 login_setup.bat <계정> 으로 로그인합니다(예: login_setup.bat x-search)." }));
  login.append(el("div", { class: "ad-acts" }, [adBtn("로그인 상태 다시 확인", async () => { await adminCall("checkLogin"); toast("확인을 요청했습니다. 잠시 뒤 새로 읽습니다."); setTimeout(() => adLoad(true), 8000); })]));
  const auto = el("section", { class: "ad-card" }, [el("h3", { text: "수집기" }),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "작업 스레드" }), adBadge(s.thread ? "실행 중" : "멈춤", s.thread ? "ok" : "bad")]),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "자동 수집" }), el("span", { text: s.autoMinutes + "분마다 · 지난 수집 " }), adWhen(s.lastAuto),
      el("span", { text: s.nextAuto ? " · 다음 " + (s.nextAuto > Date.now() ? Math.max(1, Math.round((s.nextAuto - Date.now()) / 60000)) + "분 뒤" : "곧") : "" })]),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "기다리는 일" }), el("span", { text: s.queued + "개" + (s.users.length ? " · 수집 대기·진행 사용자: " + s.users.join(", ") : "") })]),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "쓰는 중인 창" }), el("span", { text: s.busy.length ? s.busy.join(", ") : "없음" })]),
  ]);
  // 지난 자동 수집: 대상·방문·건너뜀·오류·끝나지 않음. 계정이 '오래됨'이면 여기서 어디서 빠졌는지 봅니다.
  const d = s.autoDiag || {};
  const autoCard = el("section", { class: "ad-card" }, [el("h3", { text: "지난 자동 수집" })]);
  if (!d.at) autoCard.append(el("p", { class: "hint", text: "아직 기록이 없습니다(서버를 켠 뒤 첫 자동 수집이 끝나면 보입니다)." }));
  else {
    const list = (title, items, fmt) => {
      if (!items || !items.length) return null;
      const det = el("details", { class: "ad-dlist" }, [el("summary", { text: title + " " + items.length + "곳" })]);
      det.append(el("ul", {}, items.map((x) => el("li", { text: fmt(x) }))));
      return det;
    };
    autoCard.append(
      el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "끝난 시각" }), adWhen(d.at), el("span", { class: "hint", text: "걸린 시간 " + Math.max(1, Math.round((d.at - d.started) / 60000)) + "분" })]),
      el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "페이지" }), el("span", { text: "대상 " + d.pages + "곳 · 열어 봄 " + d.visited + "곳 · 방금 모아 건너뜀 " + (d.skipped || []).length + "곳" })]),
      el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "문제" }),
        (d.failed || []).length || (d.unfinished || []).length ? adBadge("오류 " + (d.failed || []).length + " · 끝나지 않음 " + (d.unfinished || []).length, "bad") : adBadge("없음", "ok"),
        ...((d.noLogin || []).length ? [adBadge("로그인 안 돼 뺌 " + d.noLogin.length, "warn")] : [])]),
      ...[list("오류", d.failed, (x) => x.url + " — " + x.error), list("끝나지 않음", d.unfinished, (x) => x),
        list("방금 모아 건너뜀", d.skipped, (x) => x.url + " (" + x.ago + "분 전 " + (x.mode === "deep" ? "사용자 수집" : "자동 수집") + ")"),
        list("로그인 안 돼 뺌", d.noLogin, (x) => x)].filter(Boolean));
  }
  const c = s.counts;
  const stats = el("section", { class: "ad-card" }, [el("h3", { text: "데이터" }),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "사용자" }), el("span", { text: c.users + "명" })]),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "저장된 글" }), el("span", { text: c.items + "개" })]),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "수집 기록이 있는 페이지" }), el("span", { text: c.pages + "곳" + (c.errors ? " · 마지막 수집이 오류인 곳 " + c.errors : "") })]),
  ]);
  box.append(el("div", { class: "ad-cards" }, [login, auto, autoCard, stats]));
}

/* ----- 대시보드 ----- */
// server/stats.py의 dashboard. 활성 사용자 = 그날 로그인 상태로 이용한 사람, 조회 = 글 보기 창으로 연 글(한 사람은 한 글을 한 번만)
const AD_DAILY = [["active", "활성 사용자", "명"], ["signups", "가입", "명"], ["views", "글 조회", "회"]];
let adDash = null, adDaily = "active";
try { const t = localStorage.getItem("snsAdminDaily"); if (AD_DAILY.some((x) => x[0] === t)) adDaily = t; } catch (e) {}
const adPct = (r) => (r >= 0.995 ? "100%" : r > 0 && r < 0.01 ? "1% 미만" : Math.round(r * 100) + "%");
const adMD = (d) => Number(d.slice(5, 7)) + "/" + Number(d.slice(8, 10));

// 막대·칸에 마우스를 올리거나(키보드는 포커스) 누르면 뜨는 작은 설명
let adTip = null;
function adTipShow(target, lines) {
  if (!adTip) { adTip = el("div", { class: "ad-tip", role: "tooltip" }); document.body.append(adTip); }
  adTip.textContent = "";
  lines.forEach((l, i) => adTip.append(el(i ? "span" : "b", { text: l })));
  adTip.hidden = false;
  const r = target.getBoundingClientRect(), w = adTip.offsetWidth, h = adTip.offsetHeight;
  adTip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8)) + "px";
  adTip.style.top = (r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8) + "px";
}
function adTipHide() { if (adTip) adTip.hidden = true; }
function adTipOn(node, lines) {
  node.addEventListener("mouseenter", () => adTipShow(node, lines()));
  node.addEventListener("focus", () => adTipShow(node, lines()));
  ["mouseleave", "blur"].forEach((e) => node.addEventListener(e, adTipHide));
}
document.addEventListener("scroll", adTipHide, true);

function adStat(label, value, sub) {
  return el("div", { class: "ad-stat" }, [el("span", { class: "ad-slabel", text: label }), el("b", { class: "ad-sval", text: String(value) }), el("span", { class: "ad-ssub", text: sub || "" })]);
}

// 최근 30일 막대(하나의 값만. 고르는 칸으로 활성 사용자·가입·조회를 바꿈)
function adDailyCard(s) {
  const [key, label, unit] = AD_DAILY.find((x) => x[0] === adDaily);
  const seg = el("div", { class: "segbar ad-seg", role: "group", "aria-label": "보일 값" }, AD_DAILY.map(([k, t]) => {
    const b = el("button", { type: "button", class: k === adDaily ? "active" : "", text: t, "aria-pressed": String(k === adDaily) });
    b.addEventListener("click", () => { if (k === adDaily) return; adDaily = k; try { localStorage.setItem("snsAdminDaily", k); } catch (e) {} renderAdDash(); });
    return b;
  }));
  const vals = s.daily.map((d) => d[key]);
  const max = Math.max(...vals), top = Math.max(1, max <= 5 ? max : max <= 10 ? 10 : Math.ceil(max / 10) * 10);   // 눈금 맨 위: 10 단위로 올림(가운데 눈금이 정수가 되게)
  const sum = vals.reduce((a, b) => a + b, 0);
  const plot = el("div", { class: "ad-plot", role: "img", "aria-label": "최근 30일 날짜별 " + label + ". 표로 보려면 아래 '표로 보기'" });
  const grid = el("div", { class: "ad-grid", "aria-hidden": "true" }, [el("span", { style: "bottom:100%", text: String(top) }), el("span", { style: "bottom:50%", text: top % 2 ? "" : String(top / 2) }), el("span", { style: "bottom:0", text: "0" })]);
  const bars = el("div", { class: "ad-bars" });
  s.daily.forEach((d, i) => {
    const v = d[key], isToday = d.day === s.today;
    const col = el("div", { class: "ad-col" + (isToday ? " today" : ""), tabindex: "0", "aria-label": d.day + " " + label + " " + v + unit });
    col.append(el("i", { style: "height:" + (v ? Math.max(2, (v / top) * 100) : 0) + "%" }));
    adTipOn(col, () => [d.day + (isToday ? " (오늘)" : ""), label + " " + v + unit]);
    bars.append(col);
  });
  const xs = el("div", { class: "ad-xs", "aria-hidden": "true" }, s.daily.map((d, i) => el("span", { text: i % 7 === 2 || i === s.daily.length - 1 ? adMD(d.day) : "" })));
  plot.append(grid, bars);
  const table = el("details", { class: "ad-dlist" }, [el("summary", { text: "표로 보기" }),
    el("div", { class: "ad-table ad-dtable" }, s.daily.slice().reverse().filter((d) => d.active || d.signups || d.views).map((d) =>
      el("div", { class: "ad-trow" }, [el("span", { class: "ad-tcat", text: adMD(d.day) }), el("span", { class: "ad-tmeta", text: "활성 " + d.active + "명 · 가입 " + d.signups + "명 · 조회 " + d.views + "회" })])))]);
  return el("section", { class: "ad-card ad-wide" }, [
    el("div", { class: "ad-chead" }, [el("h3", { text: "최근 30일" }), seg]),
    el("p", { class: "ad-csum", text: label + " 합계 " + sum + unit + (key === "active" ? " (날마다 센 수의 합)" : "") + " · 하루 최대 " + max + unit }),
    plot, xs,
    el("p", { class: "hint", text: { active: "활성 사용자: 그날 로그인한 상태로 사이트를 이용한 사람(하루에 한 번만 셈).", signups: "가입: 그날 새로 만든 아이디 수(지금 남아 있는 아이디만).", views: "글 조회: 글 보기 창으로 연 횟수(한 사람이 같은 글을 여러 번 열어도 한 번). 대시보드를 만들기 전 기록은 본 글 기록으로 어림한 값입니다." }[key] }),
    table,
  ]);
}

// 많이 추적되는 계정: 추적하는 사용자 수 ÷ 전체 사용자
function adFollowCard(s) {
  const card = el("section", { class: "ad-card" }, [el("h3", { text: "많이 추적되는 계정" }),
    el("div", { class: "ad-plats" }, ["youtube", "x", "instagram"].map((p) => el("span", { class: "ad-platn", title: PLATFORM[p] + " 계정 " + s.byPlat[p] + "개" }, [el("span", { class: "mg-pi" }, [pIcon(p)]), el("span", { text: PLATFORM[p] + " " + s.byPlat[p] })])))]);
  if (!s.follows.length) { card.append(el("p", { class: "ad-none", text: "추적 중인 계정이 없습니다." })); return card; }
  const list = el("div", { class: "ad-hbars" });
  s.follows.forEach((a) => {
    const name = a.handle ? "@" + a.handle : a.channelId || a.id;
    const url = adProfileUrl(a);
    const nm = el(url ? "a" : "span", { class: "ad-hname", text: name });
    if (url) { nm.href = url; nm.target = "_blank"; nm.rel = "noopener noreferrer"; }
    const bar = el("div", { class: "ad-hbar", tabindex: "0", "aria-label": name + " 팔로우 비율 " + adPct(a.ratio) + ", " + a.users + "명" }, [el("i", { style: "width:" + Math.max(1.5, a.ratio * 100) + "%" })]);
    adTipOn(bar, () => [name, "추적하는 사용자 " + a.users + "명 / 전체 " + s.totals.users + "명", "팔로우 비율 " + adPct(a.ratio)]);
    list.append(el("div", { class: "ad-hrow" }, [el("span", { class: "mg-pi" }, [pIcon(a.platform)]), nm, bar, el("span", { class: "ad-hval", text: adPct(a.ratio) + " · " + a.users + "명" })]));
  });
  card.append(list, el("p", { class: "hint", text: "팔로우 비율 = 그 계정을 추적하는 사용자 ÷ 전체 사용자 " + s.totals.users + "명. 위 숫자는 매체별 추적 계정 수(공지 계정 제외)." }));
  return card;
}

// 많이 조회된 글
function adViewsCard(s) {
  const card = el("section", { class: "ad-card" }, [el("h3", { text: "많이 조회된 글" })]);
  if (!s.views.length) { card.append(el("p", { class: "ad-none", text: "아직 조회 기록이 없습니다." })); return card; }
  const t = el("div", { class: "ad-table ad-vtable" });
  s.views.forEach((v, i) => {
    const a = el("a", { class: "ad-plink", href: v.url, target: "_blank", rel: "noopener noreferrer", text: (v.title || "").replace(/\s+/g, " ").trim() || "(제목 없음)", title: v.title || "" });
    t.append(el("div", { class: "ad-trow" }, [el("span", { class: "ad-rank", text: String(i + 1) }), el("span", { class: "mg-pi" }, [pIcon(tabOf(v.source))]),
      el("span", { class: "ad-vmain" }, [a, el("small", { text: v.author || "" })]), el("b", { class: "ad-vn", text: v.views + "회" })]));
  });
  card.append(t, el("p", { class: "hint", text: "글 보기 창으로 연 사람 수입니다. 오래돼 정리된 글은 빠집니다." }));
  return card;
}

// 수집 상태: 매체별 지금 수집 대상 페이지의 마지막 결과
const AD_COLL = [["ok", "정상", "ok"], ["stale", "오래됨", "warn"], ["error", "오류", "bad"], ["never", "아직 안 모음", "off"]];
function adCollectCard(s) {
  const card = el("section", { class: "ad-card" }, [el("h3", { text: "수집 상태" }),
    el("div", { class: "ad-row" }, [el("span", { class: "ad-k", text: "지난 자동 수집" }), adWhen(s.lastAuto)])]);
  ["youtube", "x", "instagram"].forEach((p) => {
    const c = s.collector[p];
    const stack = el("div", { class: "ad-stack", tabindex: "0", "aria-label": PLATFORM[p] + " 페이지 " + c.pages + "곳: " + AD_COLL.map(([k, t]) => t + " " + c[k]).join(", ") });
    AD_COLL.forEach(([k, , cls]) => { if (c[k]) stack.append(el("i", { class: cls, style: "flex-grow:" + c[k] })); });
    if (!c.pages) stack.append(el("i", { class: "none" }));
    adTipOn(stack, () => [PLATFORM[p] + " 페이지 " + c.pages + "곳", ...AD_COLL.filter(([k]) => c[k]).map(([k, t]) => t + " " + c[k])]);
    card.append(el("div", { class: "ad-crow" }, [el("span", { class: "mg-pi" }, [pIcon(p)]), el("span", { class: "ad-cname", text: PLATFORM[p] }), stack,
      el("span", { class: "ad-cval", text: c.pages ? Math.round((c.ok / c.pages) * 100) + "% 정상" : "대상 없음" })]));
  });
  card.append(el("div", { class: "ad-legend" }, AD_COLL.map(([, t, cls]) => el("span", {}, [el("i", { class: cls }), el("span", { text: t })]))));
  if (s.errors.length) {
    card.append(el("details", { class: "ad-dlist" }, [el("summary", { text: "최근 오류 " + s.errors.length + "곳" }),
      el("ul", {}, s.errors.map((e) => el("li", { text: e.url + " — " + e.error + " (" + adAgo(e.at) + ")" })))]));
  }
  card.append(el("p", { class: "hint", text: "지금 수집 대상인 페이지(누군가 숨기지 않았고 매체 수집을 켠 계정)의 마지막 결과입니다. 자세한 내용은 ‘SNS 계정 상태’ 탭." }));
  return card;
}

function renderAdDash() {
  const s = adDash, box = $("adDash");
  if (!s) return;
  const keepFocus = document.activeElement && box.contains(document.activeElement) && document.activeElement.closest(".ad-seg") ? adDaily : "";
  adTipHide();
  box.textContent = "";
  $("adCount").textContent = "";
  const t = s.totals;
  box.append(el("div", { class: "ad-stats" }, [
    adStat("전체 사용자", t.users + "명", "최근 7일 활성 " + t.active7 + "명"),
    adStat("오늘 활성 사용자", t.activeToday + "명", t.users ? "전체의 " + adPct(t.activeToday / t.users) : ""),
    adStat("추적 중인 SNS 계정", t.accounts + "개", "저장된 글 " + t.items + "개"),
    adStat("글 조회", t.views + "회", "조회된 글 " + t.viewedItems + "개"),
    adStat("처리할 신고", t.reports + "건", t.reports ? "커뮤니티 탭에서 처리" : "없음"),
  ]));
  box.append(el("div", { class: "ad-cards ad-dash" }, [adDailyCard(s), adFollowCard(s), adViewsCard(s), adCollectCard(s)]));
  if (keepFocus) { const b = box.querySelector(".ad-seg .active"); if (b) b.focus({ preventScroll: true }); }
}

/* ----- 이벤트 ----- */
$("adTabDash").addEventListener("click", () => adSetTab("dash"));
$("adTabUsers").addEventListener("click", () => adSetTab("users"));
$("adTabAccts").addEventListener("click", () => adSetTab("accts"));
$("adTabComm").addEventListener("click", () => adSetTab("comm"));
$("adTabServer").addEventListener("click", () => adSetTab("server"));
$("adFind").addEventListener("input", renderAdUsers);
["adAcctState", "adAcctPlat"].forEach((i) => $(i).addEventListener("change", renderAdAccts));
$("adAcctFind").addEventListener("input", renderAdAccts);
