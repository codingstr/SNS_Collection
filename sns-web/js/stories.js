/* ---------- 위쪽 그룹 줄 (스토리 모양) ----------
누르면 그룹 고르기/풀기, 두 번 누르면 안 읽은 글 이어 보기, 우클릭(길게)은 모두 읽음.
안 읽은 글이 있는 그룹이 앞으로. 숨긴 그룹은 안 나옴. */
let storySig = "", storyScroll = 0;

// 그룹마다 안 읽은 글·최근 글 시각·사진
// keep: 안 읽은 글이 없어도 남길 그룹
function storyData(keep) {
  const vp = visiblePeople();
  if (!vp.length) return null;
  // 그룹 숨김 설정으로 거름 (pShows)
  const byVia = new Map();
  for (const it of items) {
    if (!it.via || !inPeriod(it)) continue;
    viasOf(it).forEach((v) => { if (!byVia.has(v)) byVia.set(v, []); byVia.get(v).push(it); });
  }
  const sel = effSel();
  // 매체 탭: 그 매체 글이 없는 그룹 제외 (고른 그룹은 남김)
  const plat = activeTab !== "people" && activeTab !== "all" ? activeTab : "";
  const onlyNew = newView !== "all";
  const list = [];
  vp.forEach((p) => {
    const unread = new Set();
    let latest = 0, hasPlat = false, newPlat = false;
    p.ids.forEach((id) => (byVia.get(id) || []).forEach((it) => {
      if (!pShows(p, id, it)) return;
      const t = publishedMs(it);
      if (t > latest) latest = t;
      const isNew = !seen.has(it.id);
      if (isNew) unread.add(it.id);   // 공동 게시물은 한 번만
      if (plat && tabOf(it.source) === plat) { hasPlat = true; if (isNew) newPlat = true; }
    }));
    const stay = sel.has(p.name) || (keep && keep.has(p.name));
    if (plat && !hasPlat && !stay) return;
    if (onlyNew && !(plat ? newPlat : unread.size) && !stay) return;
    const accs = personAccounts(p);
    const chosen = facePick(accs);
    list.push({ p, unread: [...unread], latest, chosen, on: sel.has(p.name) });
  });
  // 안 읽은 그룹 먼저, 그 안에서는 최근 순
  list.sort((a, b) => (b.unread.length > 0) - (a.unread.length > 0) || b.latest - a.latest);
  return { list: noticeFirst(list, (s) => s.p.notice), sel };
}
const storySigOf = (d) => JSON.stringify([d.sel.size, d.list.map((s) => [s.p.name, s.on, s.unread.length > 0, s.chosen ? s.chosen.id : "", s.chosen && picMap[s.chosen.id] ? picMap[s.chosen.id].length : 0])]);

function storyItem({ face, label, on, dot, badge, aria, name }) {
  const ring = el("span", { class: "sring" }, [el("span", { class: "sinner" }, [face])]);
  if (badge) ring.appendChild(el("span", { class: "sbadge", "aria-hidden": "true" }, [pIcon(badge)]));
  const nm = el("span", { class: "sname" }, [el("span", { class: "st", text: label })]);
  if (dot) nm.appendChild(el("i", { class: "sdot", "aria-hidden": "true" }));
  const b = el("button", { type: "button", class: "story" + (on ? " on" : "") + (dot ? " new" : ""), "aria-pressed": String(on), "aria-label": aria }, [ring, nm]);
  if (name) b.dataset.name = name;
  return b;
}

// 보기 기준 버튼 그림
const PEOPLE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.7a3.5 3.5 0 010 6.6M18 14.8c2 .6 3.2 2.2 3.5 5.2"/></svg>';
function modeFace(k) {
  if (k === "people" || !PLATFORM[k]) { const s = el("span", { class: "sface speople", "aria-hidden": "true" }); s.innerHTML = PEOPLE_SVG; return s; }
  return el("span", { class: "sface smode", "aria-hidden": "true" }, [pIcon(k)]);
}
// 보기 기준 메뉴 (사람별·매체)
let modeMenu = null;
function closeModeMenu() { if (modeMenu) { modeMenu.remove(); modeMenu = null; } }
function openModeMenu(btn) {
  if (modeMenu) { closeModeMenu(); return; }
  const m = el("div", { class: "modemenu", role: "menu", "aria-label": "보기 기준" });
  Object.keys(LABELS).forEach((k) => {
    const on = k === activeTab;
    const b = el("button", { type: "button", role: "menuitemradio", "aria-checked": String(on), class: on ? "on" : "" }, [el("span", { class: "mi" }, [modeFace(k)]), el("span", { text: LABELS[k] })]);
    b.addEventListener("click", (e) => { e.stopPropagation(); closeModeMenu(); if (k !== activeTab) setTab(k); });
    m.appendChild(b);
  });
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left + r.width / 2 - m.offsetWidth / 2, window.innerWidth - m.offsetWidth - 8)) + "px";
  m.style.top = r.bottom + 6 + "px";
  modeMenu = m;
  const cur = m.querySelector(".on"); if (cur) cur.focus({ preventScroll: true });
}
document.addEventListener("pointerdown", (e) => { if (modeMenu && !e.target.closest(".modemenu, .story.mode .smode-pick")) closeModeMenu(); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modeMenu) { e.stopPropagation(); closeModeMenu(); } }, true);
document.addEventListener("scroll", (e) => { if (modeMenu && !(e.target.closest && e.target.closest(".modemenu"))) closeModeMenu(); }, true);

// 길게 누르기 = 우클릭 (iOS 사파리용)
function onLongPress(b, fn) {
  let timer = 0, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(timer); timer = 0; };
  b.addEventListener("pointerdown", (e) => {
    b._longPressed = false;
    if (e.pointerType !== "touch") return;
    x0 = e.clientX; y0 = e.clientY; stop();
    timer = setTimeout(() => { timer = 0; b._longPressed = true; fn(); }, 550);
  });
  b.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => b.addEventListener(ev, stop));
}

// 그룹 선택 후 다시 그리고 포커스 유지
function afterStorySelect(name) {
  const hadFocus = !!(document.activeElement && document.activeElement.closest && document.activeElement.closest("#storyBar"));
  personFocus = ""; personPlat = ""; backCtx = null; rowFocus = null;
  renderList();
  const g = $("grid");
  if (g) g.scrollTop = 0;
  if (hadFocus) {
    const bar = $("storyBar");
    const b = name ? bar && Array.from(bar.children).find((x) => x.dataset.name === name) : bar && bar.querySelector(".smode-all");
    if (b) b.focus({ preventScroll: true });
  }
}
function toggleStory(name) {
  if (storySel.has(name)) storySel.delete(name); else storySel.add(name);
  afterStorySelect(name);
}
// 한 번 = 고르기, 두 번 = 안 읽은 글 이어 보기
// 한 번 누르기는 STORY_TAP_MS 기다렸다 적용
const STORY_TAP_MS = 260;
let storyTap = null;
function storyClick(p) {
  if (storyTap && storyTap.name === p.name) {
    clearTimeout(storyTap.timer); storyTap = null;
    playUnread(p);
    return;
  }
  if (storyTap) { clearTimeout(storyTap.timer); const prev = storyTap.name; storyTap = null; toggleStory(prev); } // 다른 그룹을 이어서 누름
  const name = p.name;
  storyTap = { name, timer: setTimeout(() => { storyTap = null; toggleStory(name); }, STORY_TAP_MS) };
}
// 이 그룹의 글인지
const groupHas = (p, it) => pHas(p, it);
// 안 읽은 글을 오래된 것부터 차례로 열기
function playUnread(p) {
  const label = personLabel(p);
  const list = items.filter((it) => groupHas(p, it) && inPeriod(it) && !seen.has(it.id)).sort((a, b) => publishedMs(a) - publishedMs(b));
  if (!list.length) { toast("‘" + label + "’에는 읽지 않은 글이 없습니다."); return; }
  viewCtx = list; viewIdx = 0;
  toast("‘" + label + "’의 안 읽은 글 " + list.length + "개를 오래된 것부터 엽니다. ‹ › 또는 ← →로 넘기세요.");
  openItem(list[0]);
}

// 맨 앞 칸: 동그라미 = 전체, 이름 = 보기 기준 메뉴
function modeItem(allOn) {
  const label = LABELS[activeTab] || "사람별";
  const ring = el("button", { type: "button", class: "smode-all", "aria-pressed": String(allOn), "aria-label": allOn ? "전체(모든 그룹을 보는 중)" : "전체: 고른 그룹을 모두 풀기" },
    [el("span", { class: "sring" }, [el("span", { class: "sinner" }, [modeFace(activeTab)])])]);
  ring.addEventListener("click", () => { if (!storySel.size) return; storySel = new Set(); afterStorySelect(""); });
  const pick = el("button", { type: "button", class: "smode-pick", "aria-haspopup": "menu", "aria-label": "보기 기준 바꾸기(지금 " + label + ")" },
    [el("span", { class: "sname" }, [el("span", { class: "st", text: label })])]);
  pick.addEventListener("click", (e) => { e.stopPropagation(); openModeMenu(pick); });
  return el("div", { class: "story mode" + (allOn ? " on" : ""), role: "group", "aria-label": "전체 · 보기 기준" }, [ring, pick]);
}
function storyBar(d) {
  d = d || storyData();
  if (!d) { storySig = ""; return null; }
  const bar = el("div", { id: "storyBar", class: "storybar", role: "toolbar", "aria-label": "볼 그룹 고르기(여러 개 가능). 사진을 우클릭하면 모두 읽음" });
  bar.appendChild(modeItem(!d.sel.size));
  d.list.forEach((s) => {
    const label = personLabel(s.p);
    const single = s.p.accs.length === 1 && !s.p.group;   // 그룹 아닌 계정 하나면 매체 아이콘
    const n = s.unread.length;
    const b = storyItem({
      face: picFace(s.chosen, label.replace(/^@/, ""), "sface"), label, on: s.on, dot: n > 0,
      badge: single ? s.p.accs[0].platform : "", name: s.p.name,
      aria: label + (single ? " (" + PLATFORM[s.p.accs[0].platform] + ")" : "") + (n ? ", 안 읽은 글 " + n + "개" : "") + (s.on ? ", 고름" : ""),
    });
    b.addEventListener("click", () => { if (b._longPressed) { b._longPressed = false; return; } storyClick(s.p); });
    b.addEventListener("contextmenu", (e) => { e.preventDefault(); askReadAll(s.p); });
    onLongPress(b, () => askReadAll(s.p));
    bar.appendChild(b);
  });
  enableDrag(bar);   // 끌어서 스크롤
  bar.addEventListener("scroll", () => { storyScroll = bar.scrollLeft; }, { passive: true });
  // 접힌 섬에 보일 글
  const onL = d.list.filter((s) => s.on);
  const names = onL.map((s) => personLabel(s.p));
  bar._island = { names, dot: (onL.length ? onL : d.list).some((s) => s.unread.length) };
  storySig = storySigOf(d);
  return bar;
}

/* ---------- 섬: 내리면 그룹 줄을 알약 모양으로 접음 (clip-path라 레이아웃은 그대로) ---------- */
let islandTop = 0;
// 글 스크롤 위치
function gridScrollPos() {
  const g = $("grid");
  return g ? Math.max(g.scrollTop, -g.getBoundingClientRect().top) : 0;
}
// 접기/펴기: 내리면 4px부터 접고, 올리면 줄 자리가 보일 때 펼침
function setIsland(w) {
  w = w || document.querySelector("#grid > .storywrap");
  if (!w) return;
  const y = gridScrollPos(), last = w._y;
  w._y = y;
  const was = w.classList.contains("island");
  let on;
  if (y <= 4) on = false;
  else if (last === undefined) on = y >= w.offsetHeight;      // 처음 그릴 때
  else if (y > last) on = was || y > 4;                         // 내리는 중
  else if (y < last) on = was && y >= w.offsetHeight;           // 올리는 중
  else on = was;
  if (on === was) return;
  w.classList.toggle("island", on);
  if (!on) w.classList.remove("open");
}
// 섬 글: 길면 "외 n개"로
const wideIsland = window.matchMedia ? window.matchMedia("(min-width: 861px)") : { matches: true };
let islandCtx = null;
function islandText(names, w, it) {
  if (!names.length) return "전체 그룹";
  if (names.length === 1) return names[0];
  if (!wideIsland.matches) return names[0] + " 외 " + (names.length - 1) + "개";
  const avail = Math.max(160, Math.round(w.clientWidth * 0.5)) - 48;
  islandCtx = islandCtx || document.createElement("canvas").getContext("2d");
  const cs = getComputedStyle(it);
  islandCtx.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
  for (let k = names.length; k > 1; k--) {
    const t = names.slice(0, k).join(" · ") + (k < names.length ? " 외 " + (names.length - k) + "개" : "");
    if (islandCtx.measureText(t).width <= avail) return t;
  }
  return names[0] + " 외 " + (names.length - 1) + "개";
}
function paintIsland(bar) {
  const w = bar && bar.parentElement;
  if (!w || !w.classList.contains("storywrap") || !bar._island) return;
  if (!w.isConnected) { requestAnimationFrame(() => { if (bar.parentElement === w && w.isConnected) paintIsland(bar); }); return; }   // 화면에 붙은 뒤에 잼
  const isl = w.querySelector(".island"), it = isl.querySelector(".it");
  isl.style.maxWidth = wideIsland.matches ? Math.max(200, Math.round(w.clientWidth * 0.5)) + "px" : "";
  it.textContent = islandText(bar._island.names, w, it);
  isl.classList.toggle("new", bar._island.dot);
}
if (wideIsland.addEventListener) wideIsland.addEventListener("change", () => paintIsland($("storyBar")));
// 접혀 있는지
const canHover = window.matchMedia ? window.matchMedia("(hover: hover)") : { matches: true };
function islandFolded(w) { return !!w && w.classList.contains("island") && !w.classList.contains("open") && !(canHover.matches && w.matches(":hover")) && !w.querySelector(":focus-visible"); }
function wrapStory(bar) {
  const isl = el("div", { class: "island", "aria-hidden": "true" }, [el("i", { class: "idot" }), el("span", { class: "it" })]);
  const w = el("div", { class: "storywrap" }, [bar, isl]);
  // 섬 글 길이에 맞춰 폭
  if (window.ResizeObserver) {
    new ResizeObserver(() => { if (isl.offsetWidth) w.style.setProperty("--iw", isl.offsetWidth + "px"); }).observe(isl);
    let lastW = 0;
    new ResizeObserver(() => { if (w.clientWidth && w.clientWidth !== lastW) { lastW = w.clientWidth; paintIsland(bar.parentElement === w ? bar : w.querySelector("#storyBar")); } }).observe(w);
  }
  paintIsland(bar);
  setIsland(w);
  // 터치: 처음 누르면 펼치기만
  let swallow = false;
  w.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !w.classList.contains("island") || w.classList.contains("open")) return;
    w.classList.add("open"); islandTop = window.scrollY + ($("grid") ? $("grid").scrollTop : 0); swallow = true;
    e.preventDefault(); e.stopPropagation();
  }, true);
  w.addEventListener("click", (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
  return w;
}
// 스크롤할 때 접기/펴기
document.addEventListener("scroll", (e) => {
  const t = e.target;
  if (t !== document && !(t && t.id === "grid")) return;
  const w = document.querySelector("#grid > .storywrap");
  if (!w) return;
  setIsland(w);
  if (w.classList.contains("open") && Math.abs(window.scrollY + $("grid").scrollTop - islandTop) > 40) w.classList.remove("open");
}, true);
document.addEventListener("pointerdown", (e) => {
  const w = document.querySelector("#grid > .storywrap.open");
  if (w && !w.contains(e.target)) w.classList.remove("open");
}, true);

// 그룹 줄만 다시 그림 (바뀐 게 없으면 그대로)
function renderStories() {
  refreshSideUnread();
  const cur = document.getElementById("storyBar");
  if (!cur || !cur.isConnected) return;
  const d = storyData(new Set(Array.from(cur.children).map((x) => x.dataset.name).filter(Boolean)));
  if (!d) { cur.remove(); storySig = ""; return; }
  if (storySigOf(d) === storySig) return;
  storyScroll = cur.scrollLeft;
  const fa = document.activeElement, hadFocus = cur.contains(fa) ? (fa.classList.contains("smode-pick") ? "*pick" : fa.dataset.name || "") : null;
  const nb = storyBar(d);
  cur.replaceWith(nb);
  nb.scrollLeft = storyScroll;
  paintIsland(nb);
  if (hadFocus !== null) {
    const b = hadFocus === "*pick" ? nb.querySelector(".smode-pick") : hadFocus ? Array.from(nb.children).find((x) => x.dataset.name === hadFocus) : nb.querySelector(".smode-all");
    if (b) b.focus({ preventScroll: true });
  }
}

// 오른쪽 그룹 목록의 빨간 점만 갱신
function refreshSideUnread() {
  document.querySelectorAll("#sidePeople .pbar button").forEach((b) => {
    if (!b._ids) return;
    const unread = b._ids.some((id) => !seen.has(id));
    b.classList.toggle("new", unread);
    b.setAttribute("aria-label", b._label + " " + b._n + "건" + (unread ? ", 안 읽은 글 있음" : "") + (b._jump ? " · 눌러서 그 줄로 이동" : ""));
  });
}

// 확인 창 → true / false
function confirmBox({ title, text, ok, cls }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const done = (v) => { back.remove(); document.removeEventListener("keydown", onKey, true); if (prev && prev.focus && prev.isConnected) prev.focus({ preventScroll: true }); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(false); } };
    const x = el("button", { type: "button", class: "x", text: "×", "aria-label": "닫기" });
    const no = el("button", { type: "button", text: "취소" });
    const yes = el("button", { type: "button", class: "primary", text: ok });
    x.addEventListener("click", () => done(false)); no.addEventListener("click", () => done(false)); yes.addEventListener("click", () => done(true));
    const box = el("div", { class: "modal" }, [x, el("h2", { text: title }), el("p", { class: "hint", text }), el("div", { class: "foot" }, [no, yes])]);
    const back = el("div", { class: "modal-back " + (cls || ""), role: "dialog", "aria-modal": "true", "aria-label": title }, [box]);
    back.addEventListener("click", (e) => { if (e.target === back) done(false); });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(back);
    yes.focus();
  });
}

// 그룹 모두 읽음 (확인 후)
async function askReadAll(p) {
  if (document.querySelector(".modal-back.readall")) return;   // 길게 누르기·우클릭이 겹쳐도 한 번만
  const label = personLabel(p);
  const ids = items.filter((it) => groupHas(p, it) && inPeriod(it) && !seen.has(it.id)).map((it) => it.id);
  if (!ids.length) { toast("‘" + label + "’에는 읽지 않은 글이 없습니다."); return; }
  const ok = await confirmBox({ title: "모두 읽음으로 표시할까요?", text: "‘" + label + "’의 읽지 않은 글 " + ids.length + "개를 읽은 글로 표시합니다. 바로 뒤에 뜨는 알림에서 잠시 동안 되돌릴 수 있습니다.", ok: "모두 읽음", cls: "readall" });
  if (!ok) return;
  const done = markSeenMany(ids);
  if (!done.length) return;
  toast("‘" + label + "’의 글 " + done.length + "개를 읽음으로 표시했습니다.", "", {
    label: "되돌리기",
    fn: () => { unmarkSeen(done); toast("‘" + label + "’의 읽음 표시를 되돌렸습니다."); },
  });
}
