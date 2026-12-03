/* ---------- 계정 입력 해석 ---------- */
const FEED = { youtube: "내 구독 피드", x: "홈 타임라인", instagram: "홈 피드" }; // 예전 피드 항목 표시용
const FEED_MSG = "사이트 메인 주소(내 피드)는 지원하지 않습니다. 서버가 대신 수집하므로 내 계정의 피드를 볼 수 없습니다. @계정이나 프로필 주소를 넣어 주세요.";
const SITE_START = /^(www\.|m\.|mobile\.)?(youtube\.com|youtu\.be|x\.com|twitter\.com|instagram\.com)(\/|$)/i;
const VIDEO_MSG = "영상 주소입니다. 채널 주소(예: https://www.youtube.com/@이름)를 넣어 주세요.";

// 입력 → { account } 또는 { error }
function parseAccount(platformHint, raw) {
  let s = raw.trim();
  if (!s) return { error: "계정이나 주소를 입력하세요." };
  // 프로토콜 없는 주소도 주소로
  if (!/^https?:\/\//i.test(s) && !s.startsWith("@") && SITE_START.test(s)) s = "https://" + s;

  let platform = platformHint;
  let handle = "";
  let channelId = "";
  let resolveUrl = "";
  let feed = false;

  if (/^https?:\/\//i.test(s)) {
    let u;
    try {
      u = new URL(s);
    } catch (e) {
      return { error: "주소 형식이 올바르지 않습니다." };
    }
    const host = u.hostname.replace(/^(www|m|mobile)\./, "");
    const parts = u.pathname.split("/").filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch (e) {
        return p;
      }
    });
    if (host === "youtube.com") {
      platform = "youtube";
      if (!parts.length || parts[0] === "feed") feed = true;
      else if (parts[0].startsWith("@")) handle = parts[0].slice(1);
      else if (parts[0] === "channel" && /^UC[\w-]{22}$/.test(parts[1] || "")) channelId = parts[1];
      else if ((parts[0] === "c" || parts[0] === "user") && parts[1])
        resolveUrl = "https://www.youtube.com/" + parts[0] + "/" + encodeURIComponent(parts[1]);
      else if (parts[0] === "watch" || parts[0] === "shorts") return { error: VIDEO_MSG };
      else return { error: "인식하지 못한 유튜브 주소입니다. 채널 주소(@이름)를 넣어 주세요." };
    } else if (host === "youtu.be") {
      return { error: VIDEO_MSG };
    } else if (host === "x.com" || host === "twitter.com") {
      platform = "x";
      if (!parts.length || parts[0] === "home") feed = true;
      else handle = parts[0];
    } else if (host === "instagram.com") {
      platform = "instagram";
      if (!parts.length) feed = true;
      else handle = parts[0];
    } else {
      return { error: "지원하지 않는 사이트입니다. 유튜브·X·인스타 주소만 넣을 수 있습니다." };
    }
  } else {
    handle = s.replace(/^@/, "");
  }

  if (feed) return { error: FEED_MSG };
  if (!handle && !channelId && !resolveUrl) return { error: "계정을 인식하지 못했습니다. @이름이나 프로필 주소를 입력하세요." };
  if (handle && (!/^[^\s/?#@]{1,60}$/.test(handle) || RESERVED.has(handle.toLowerCase()))) {
    return { error: "계정 이름을 인식하지 못했습니다. @이름 형태로 입력하세요." };
  }
  const key = (handle || channelId || resolveUrl).toLowerCase();
  const account = { id: platform + ":" + key, platform, handle };
  if (channelId) account.channelId = channelId;
  if (resolveUrl) account.resolveUrl = resolveUrl;
  return { account };
}



/* ---------- 이벤트 ---------- */
// 글 검색은 ui.js, 계정 관리는 manage.js
async function removeTrackedIds(ids) {
  // 공지 계정은 못 지움
  if (ids.some((id) => NOTICE_IDS.has(id))) { ids = ids.filter((id) => !NOTICE_IDS.has(id)); toast("공지 그룹 계정은 지울 수 없습니다. 추적 계정 관리에서 숨김 설정을 바꿀 수 있습니다."); }
  const set = new Set(ids);
  if (!ids.length) return;
  tracked = tracked.filter((x) => !set.has(x.id));
  groupList = groupList.map((g) => (g.members.some((m) => set.has(m.id)) ? { ...g, members: g.members.filter((m) => !set.has(m.id)) } : g)).filter((g) => g.id === NOTICE_GID || g.members.length);
  // 이 계정으로 모은 글도 지움 (다른 계정에도 이어진 글은 남김)
  items = items.filter((it) => viasOf(it).some((v) => !set.has(v))).map((it) => (it.vias && it.vias.some((v) => set.has(v)) ? { ...it, vias: it.vias.filter((v) => !set.has(v)), via: it.vias.find((v) => !set.has(v)) } : it));
  selKeys = selKeys.filter((id) => !set.has(id));
  ids.forEach((i) => removedIds.add(i));
  renderTracked(); renderTabs(); renderList();
  try { await saveTracked(); toast(ids.length > 1 ? "계정 " + ids.length + "개를 제거했습니다." : "계정을 제거했습니다."); } catch (e) { showErr(e); }
}
// 저장 중에는 주기 갱신이 옛 목록으로 덮지 않게
async function saveTracked() {
  trackedHold = Date.now() + 8000;
  try { return await call("set", { tracked, groups: groupList }); } finally { trackedHold = Date.now() + 4000; }
}
/* ---------- 계정 추가 ---------- */
// 이미 추적 중인지 (ID 또는 유튜브 채널 ID)
const findTracked = (a) => tracked.find((t) => t.id === a.id || (!!a.channelId && t.platform === a.platform && t.channelId === a.channelId));
// 추가하면 바로 한 번 수집
function addAccount(acc) {
  const dup = findTracked(acc);
  if (dup) { toast(dup.id === acc.id ? "이미 추가된 계정입니다." : "같은 채널을 이미 " + accName(dup) + "(으)로 추가해 두었습니다.", "error"); return Promise.resolve(false); }
  if (tracked.filter((t) => !isNotice(t)).length >= MAX_TRACKED) { toast("계정은 최대 " + MAX_TRACKED + "개까지 추가할 수 있습니다.", "error"); return Promise.resolve(false); }
  if (!acc.days) acc.days = 30;
  const gname = (acc.group || "").trim().slice(0, 30);
  delete acc.group; delete acc.groups; delete acc.hidden; delete acc.ytOff;
  if (gname === NOTICE_GROUP) { toast("‘" + NOTICE_GROUP + "’은 공지 계정 전용 그룹이라 쓸 수 없습니다.", "error"); return Promise.resolve(false); }
  // 그룹에 넣기 (숨긴 그룹이면 그 안에서 숨김)
  const g0 = gname ? grpByName(gname) : null;
  const intoHidden = !!g0 && g0.members.length > 0 && g0.members.every((m) => m.hidden);
  const before = tracked, beforeG = groupList;
  removedIds.delete(acc.id);
  tracked = [...tracked, acc];
  if (g0) groupList = groupList.map((g) => (g === g0 ? { ...g, members: [...g.members, { id: acc.id, ...(intoHidden ? { hidden: true } : {}) }] } : g));
  else if (gname) groupList = [...groupList, { id: newGid(), name: gname, members: [{ id: acc.id }] }];
  renderTracked(); renderTabs(); renderList();
  return saveTracked().then(() => {
    const who = PLATFORM[acc.platform] + " " + (acc.handle ? "@" + acc.handle : acc.channelId || "계정");
    if (intoHidden) {
      // 숨긴 그룹은 수집 안 함
      toast(who + " 추가됨 · 숨긴 그룹 ‘" + gname + "’에 들어가 홈에 보이지 않고, 다시 보이게 할 때까지 글을 모으지 않습니다.");
    } else {
      toast(who + " 추가됨 · 글을 모으는 중입니다");
      call("checkNow", { only: acc.id }).catch(showErr);
    }
    fetchAvatars().catch(() => {});
    return true;
  }, (e) => { tracked = before; groupList = beforeG; renderTracked(); renderTabs(); renderList(); showErr(e); return false; });
}
// 추가할 때 기간·그룹 고르기 (기본 1M)
function pickPeriod() {
  const OPTS = [["7", "1W", "1주"], ["14", "2W", "2주"], ["30", "1M", "1개월"], ["60", "2M", "2개월"]];
  return new Promise((resolve) => {
    let cur = "30";
    const done = (v) => { back.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") done(null); };
    const row = el("div", { class: "periodrow" });
    const drawPeriods = () => {
      row.textContent = "";
      OPTS.forEach(([v, label, tip]) => {
        const b = el("button", { type: "button", class: "pbtn" + (v === cur ? " on" : ""), title: tip, text: label });
        b.addEventListener("click", () => { cur = v; drawPeriods(); });
        row.appendChild(b);
      });
    };
    drawPeriods();
    // 그룹: 직접 입력 또는 기존 그룹 검색
    const groups = userGroups().map((g) => g.name);
    const gin = el("input", { type: "text", maxlength: "30", placeholder: "그룹 이름 (선택) · 기존 그룹 검색", "aria-label": "그룹 이름", autocomplete: "off" });
    const gbox = el("div", { class: "gchips" });
    const drawGroups = () => {
      const q = gin.value.trim().toLowerCase();
      gbox.textContent = "";
      groups.filter((g) => !q || g.toLowerCase().includes(q)).slice(0, 12).forEach((g) => {
        const c = el("button", { type: "button", class: "gchip" + (gin.value.trim() === g ? " on" : ""), text: g });
        c.addEventListener("click", () => { gin.value = g; drawGroups(); });
        gbox.appendChild(c);
      });
      gbox.hidden = !gbox.children.length;
    };
    gin.addEventListener("input", drawGroups);
    drawGroups();
    const ok = el("button", { type: "button", class: "primary", text: "추가" });
    ok.addEventListener("click", () => done({ days: Number(cur), group: gin.value.trim().slice(0, 30) }));
    gin.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok.click(); } });
    const x = el("button", { type: "button", class: "x", text: "×", "aria-label": "닫기" });
    x.addEventListener("click", () => done(null));
    const box = el("div", { class: "modal" }, [x, el("h2", { text: "가져올 기간" }), row, el("h2", { text: "그룹" }), gin, gbox, el("div", { class: "row" }, [ok])]);
    const back = el("div", { class: "modal-back", role: "dialog", "aria-modal": "true" }, [box]);
    back.addEventListener("click", (e) => { if (e.target === back) done(null); });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(back);
    ok.focus();
  });
}
// 계정 찾기 결과의 소개글 말풍선 (하나를 같이 씀)
const resTip = (() => {
  let tip = null, cur = null;
  const hide = () => { cur = null; if (tip) tip.hidden = true; };
  const show = (row, text) => {
    if (!tip) { tip = el("div", { class: "res-tip", role: "tooltip", hidden: "" }); document.body.appendChild(tip); }
    cur = row; tip.textContent = text; tip.hidden = false;
    const t = (row.querySelector(".t") || row).getBoundingClientRect(), r = row.getBoundingClientRect();
    const w = Math.min(360, window.innerWidth - 16);
    tip.style.width = ""; tip.style.maxWidth = w + "px";
    const left = Math.max(8, Math.min(t.left, window.innerWidth - tip.offsetWidth - 8));
    const below = r.bottom + 6, above = r.top - 6 - tip.offsetHeight;
    tip.style.left = left + "px";
    tip.style.top = (below + tip.offsetHeight > window.innerHeight - 8 && above > 8 ? above : below) + "px";
  };
  // 스크롤·클릭·키 입력이면 숨김
  ["scroll", "pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, (e) => { if (cur && !(ev === "keydown" && e.key === "Tab")) hide(); }, true));
  return { show, hide, isFor: (row) => cur === row };
})();
function fillResults(box, platform, list) {
  if (!list.length) {
    const why = platform === "youtube" ? "" : searchLoggedOut(platform) ? " " + SEARCH_LOGIN_HELP(platform) : " " + PLATFORM[platform] + "이 이름 검색을 막았거나 결과가 없을 수 있습니다. @아이디나 프로필 주소로 검색하면 바로 추가할 수 있습니다.";
    box.appendChild(el("p", { class: "hint", text: "검색 결과가 없습니다." + why }));
  }
  list.forEach((r) => {
    let acc;
    if (r.acc) acc = { ...r.acc };
    else {
      acc = { id: platform + ":" + (r.handle || r.channelId).toLowerCase(), platform, handle: r.handle || "" };
      if (r.channelId) acc.channelId = r.channelId;
    }
    const add = el("button", { type: "button", text: "추가" });
    // 추적 중이면 제거, 아니면 추가
    const paint = () => { const on = !!findTracked(acc); add.textContent = on ? "제거" : "추가"; add.classList.toggle("rm", on); add.disabled = false; };
    paint();
    add.addEventListener("click", async () => {
      const had = findTracked(acc);
      if (had) {
        add.disabled = true;
        await removeTrackedIds([had.id]); paint(); return;
      }
      const pk = await pickPeriod(); if (!pk) return;
      const a = { ...acc, days: pk.days }; if (pk.group) a.group = pk.group;
      add.disabled = true;
      if (await addAccount(a)) { paint(); box.dispatchEvent(new CustomEvent("acct-added", { bubbles: true })); if (r.avatar) storePic(a.id, r.avatar).then((ok) => { if (ok) renderList(); }); } else paint();
    });
    const initial = (r.name || r.handle || acc.handle || "?").trim().charAt(0).toUpperCase();
    const ph = (why) => el("span", { class: "ph", text: initial, title: why || "" });
    let thumb = ph("사진 주소를 읽지 못했습니다");
    const swap = (img, kind, src) => img.addEventListener("error", () => img.replaceWith(ph("사진 불러오기 실패(" + kind + "): " + String(src).slice(0, 80))));
    if (r.avatar) { thumb = el("img", { src: r.avatar, alt: "", referrerpolicy: "no-referrer" }); swap(thumb, "서버가 전달한 데이터", r.avatar); }
    else if (r.avatarUrl) { thumb = el("img", { src: r.avatarUrl, alt: "", referrerpolicy: "no-referrer" }); swap(thumb, "주소로 직접", r.avatarUrl); }
    // 이름 / @아이디 / 설명
    const name = (() => { const n = (r.name || "").replace(/\s+/g, " ").trim(), h = Math.floor(n.length / 2); return n.length > 1 && n.length % 2 === 1 && n[h] === " " && n.slice(0, h) === n.slice(h + 1) ? n.slice(0, h) : n || (acc.handle ? "@" + acc.handle : acc.channelId || acc.resolveUrl || ""); })();
    const tag = r.handle ? "@" + r.handle : "";
    const desc = r.desc && r.desc.replace(/^@/, "").toLowerCase() !== String(r.handle || "").toLowerCase() ? r.desc : "";
    const t = el("div", { class: "t" }, [el("b", { text: name })]);
    if (tag && tag !== name) t.appendChild(el("span", { class: "tag", text: tag }));
    // 설명 줄은 팔로워 수 (소개글은 말풍선)
    if (r.acc) { if (desc) t.appendChild(el("span", { class: "desc", text: desc })); }
    else if (r.followers) t.appendChild(el("span", { class: "cnt", text: r.followers }));
    const row = el("div", { class: "res" }, [thumb, t, add]);
    // 말풍선: 잘린 이름 + 소개글
    const tipDesc = !r.acc && desc ? desc : "";
    if (tipDesc) row.setAttribute("aria-description", tipDesc);
    const nameEl = t.firstChild;
    const on = () => {
      const cut = nameEl.scrollHeight > nameEl.clientHeight + 1;
      const text = [cut ? name : "", tipDesc].filter(Boolean).join("\n\n");
      if (text) resTip.show(row, text);
    };
    const off = () => { if (resTip.isFor(row)) resTip.hide(); };
    row.addEventListener("mouseenter", on); row.addEventListener("mouseleave", off);
    row.addEventListener("focus", on); row.addEventListener("blur", off);
    // 줄을 누르면 계정 페이지 열기
    const url = profileUrl(acc) || acc.resolveUrl || "";
    if (url) {
      row.classList.add("go"); row.setAttribute("role", "link"); row.tabIndex = 0;
      row.setAttribute("aria-label", name + " 계정 페이지 새 탭에서 열기");
      const go = () => window.open(url, "_blank", "noopener,noreferrer");
      row.addEventListener("click", (e) => { if (!e.target.closest("button")) go(); });
      row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) { e.preventDefault(); go(); } });
    }
    box.appendChild(row);
  });
}
// 지금 최신화 (서버에 수집 요청)
// 수집 중이면 멈추기 (두 번 눌러야)
let stopArmed = 0;
async function startRefresh() {
  if (refreshing || !connected) return;
  if (checkStatus && checkStatus.running) {
    if (!stopArmed) { toast("한 번 더 누르면 수집을 멈춥니다."); stopArmed = setTimeout(() => { stopArmed = 0; }, 4000); return; }
    clearTimeout(stopArmed); stopArmed = 0;
    try { await call("cancelCheck"); toast("수집을 멈추는 중입니다. 지금 보고 있는 페이지까지만 모읍니다."); } catch (e) { showErr(e); }
    return;
  }
  if (!userAccs().length && noticeConf().mode === "off") { toast("먼저 위쪽 검색창에서 추적할 계정을 찾아 추가하세요.", "error"); return; }
  refreshing = true; paintCheckNow();
  try {
    peopleMap();
    const shown = tracked.filter((t) => !_hiddenVias.has(t.id));   // 숨긴 계정은 제외
    if (!shown.length) { toast("모든 그룹을 숨겨 둬서 모을 계정이 없습니다. 추적 계정 관리에서 다시 보이게 할 수 있습니다.", "error"); return; }
    const plats = Array.from(new Set(shown.filter((t) => settings[t.platform] !== false).map((t) => t.platform)));
    if (!plats.length) { toast("모든 매체의 수집이 꺼져 있습니다. 위쪽 매체 아이콘을 눌러 켜세요.", "error"); return; }
    const out = plats.filter(loggedOut);
    if (out.length) toast(out.map((p) => PLATFORM[p]).join("·") + "는 서버 테스트 계정이 로그인되어 있지 않아 건너뜁니다(관리자 확인 필요).", "error");
    await call("checkNow", { only: "" });
    checkStatus = { ...checkStatus, running: true, message: "수집 대기 중…" }; // 바로 '수집 중'으로
    renderWork();
  } catch (e) { showErr(e); }
  finally { refreshing = false; paintCheckNow(); }
}
$("checkNow").addEventListener("click", startRefresh);
let clearArmed = null;
$("clear").addEventListener("click", async (e) => {
  e.stopPropagation(); // 한 번 더 눌러야 삭제
  if (!clearArmed) { $("clear").textContent = "한 번 더 누르면 삭제됩니다"; clearArmed = setTimeout(() => { clearArmed = null; $("clear").textContent = "수집한 글 모두 삭제"; }, 4000); return; }
  clearTimeout(clearArmed); clearArmed = null; $("clear").textContent = "수집한 글 모두 삭제";
  try {
    await call("clearItems");
    // 공지 글은 유지
    const keepN = (it) => viasOf(it).some((v) => NOTICE_IDS.has(v));
    items = items.filter(keepN); serverItems = serverItems.filter(keepN);
    await pullSeen(); // 서버가 본 글 기록도 비웠음
    renderTabs(); renderList(); renderWork();
    toast("모은 글과 읽음 표시를 모두 지웠습니다(공지는 그대로). 다음 수집부터 다시 모입니다.");
  } catch (err) { showErr(err); }
});



/* 그룹 이름 입력칸: 기존 그룹 목록에서 걸러 고르기 */
(function () {
  function groupNames() {
    const m = new Map();
    userGroups().forEach((g) => m.set(g.name, g.members.length));
    return [...m.entries()].map(([name, n]) => ({ name, n }));
  }
  function attach(input) {
    if (!input) return;
    const wrap = input.parentElement;
    wrap.style.position = "relative";
    const box = document.createElement("div");
    box.className = "gsuggest";
    box.hidden = true;
    wrap.appendChild(box);
    let idx = -1;
    const items = () => Array.from(box.querySelectorAll("button"));
    const hide = () => { box.hidden = true; idx = -1; };
    const pick = (name) => { input.value = name; hide(); input.dispatchEvent(new Event("input", { bubbles: true })); input.focus(); };
    const show = () => {
      const q = input.value.trim().toLowerCase();
      const list = groupNames().filter((g) => !q || g.name.toLowerCase().includes(q))
        .sort((a, b) => (b.name.toLowerCase().startsWith(q) ? 1 : 0) - (a.name.toLowerCase().startsWith(q) ? 1 : 0) || a.name.localeCompare(b.name, "ko"));
      box.textContent = "";
      if (!list.length) { hide(); return; }
      list.slice(0, 8).forEach((g) => {
        const b = document.createElement("button");
        b.type = "button";
        const nm = document.createElement("span"); nm.textContent = g.name;
        const n = document.createElement("em"); n.textContent = g.n + "개 계정";
        b.append(nm, n);
        b.addEventListener("mousedown", (e) => { e.preventDefault(); pick(g.name); });
        box.appendChild(b);
      });
      idx = -1; box.hidden = false;
    };
    input.addEventListener("focus", show);
    input.addEventListener("input", show);
    input.addEventListener("blur", () => setTimeout(hide, 120));
    input.addEventListener("keydown", (e) => {
      const els = items();
      if (box.hidden || !els.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length;
        els.forEach((b, i) => b.classList.toggle("on", i === idx));
      } else if (e.key === "Enter" && idx >= 0) { e.preventDefault(); pick(els[idx].firstChild.textContent); }
      else if (e.key === "Escape") hide();
    });
  }
  attach($("gName"));
})();
