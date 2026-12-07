/* 카드 줄 위 휠은 좌우로, 스크롤바 칸 위 휠은 세로로 */
const wheelAnim = new WeakMap();
// 부드러운 세로 스크롤
const vAnim = { el: null, target: 0, raf: 0 };
function vScroll(el, d) {
  if (vAnim.el !== el || !vAnim.raf) { vAnim.el = el; vAnim.target = el.scrollTop; }
  vAnim.target = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, vAnim.target + d));
  if (vAnim.raf) return;
  const step = () => {
    const diff = vAnim.target - el.scrollTop;
    if (Math.abs(diff) < 0.5) { el.scrollTop = vAnim.target; vAnim.raf = 0; return; }
    el.scrollTop += Math.sign(diff) * Math.max(1, Math.abs(diff) * 0.09);
    vAnim.raf = requestAnimationFrame(step);
  };
  vAnim.raf = requestAnimationFrame(step);
}
// 휠 한 칸 = 막대 같은 거리
function barWheel(el, dy) {
  const vb = document.getElementById("vbar"), room = vb.clientHeight - 12 - Math.min(120, vb.clientHeight - 12), max = el.scrollHeight - el.clientHeight;
  const SLOW = 0.5; // 속도 배율
  const raw = (room > 0 ? dy * max / room : dy) * SLOW, cap = el.clientHeight * 0.6 * SLOW; // 한 번에 최대 화면 60%
  vScroll(el, Math.max(-cap, Math.min(cap, raw)));
}
// 휠 방향 고정용
const WHEEL_LATCH_MS = 350;
const wheelLock = { to: null, at: 0 };
document.addEventListener("wheel", (ev) => {
  if (ev.ctrlKey || window.innerWidth < 861 || !ev.target.closest) return;
  const dy = ev.deltaMode === 1 ? ev.deltaY * 40 : ev.deltaY;
  // 스크롤바 칸 위: 세로
  if (ev.target.closest("#vbar")) {
    const el = ["setPanel", "trackPanel", "adminPanel", "grid", "empty"].map((i) => document.getElementById(i)).find((e) => e && !e.hidden && e.offsetParent !== null);
    if (el) {
      ev.preventDefault();
      barWheel(el, dy);
    }
    return;
  }
  // 글 영역: 세로 막고, 카드 줄은 좌우
  if (!ev.target.closest("#grid")) return;
  ev.preventDefault();
  const horiz = Math.abs(ev.deltaX) > Math.abs(ev.deltaY);
  const dx = ev.deltaMode === 1 ? ev.deltaX * 40 : ev.deltaX;
  // 휠이 멈출 때까지 처음 잡은 대상만 움직임
  const now = Date.now(), fresh = now - wheelLock.at > WHEEL_LATCH_MS;
  wheelLock.at = now;
  // 잡던 줄이 사라지면 남은 관성 이벤트는 버림
  if (!fresh && wheelLock.to && wheelLock.to !== "v" && wheelLock.to !== "gone" && !wheelLock.to.isConnected) {
    const st = wheelAnim.get(wheelLock.to);
    if (st) { clearTimeout(st.settle); if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; } }
    wheelLock.to = "gone";
  }
  if (wheelLock.to === "gone" && !fresh) return;
  if (fresh || !wheelLock.to || wheelLock.to === "gone") {
    let r = ev.target.closest(".row-cards, .storybar");
    if (r && r.scrollWidth <= r.clientWidth + 1) r = null;
    if (r && r.classList.contains("storybar") && typeof islandFolded === "function" && islandFolded(r.parentElement)) r = null;   // 접힌 섬 위는 세로로
    wheelLock.to = r || "v";
  }
  if (wheelLock.to === "v") {
    // 세로 동작 중 가로 성분 무시
    if (!horiz) { const g = document.getElementById("grid"); if (g && g.scrollHeight > g.clientHeight) barWheel(g, dy); }
    return;
  }
  if (horiz) {
    // 트랙패드 가로: 1:1로 따라가고 멈추면 스냅
    const r = wheelLock.to, mx = r.scrollWidth - r.clientWidth;
    if (mx <= 0 || (dx < 0 && r.scrollLeft <= 0) || (dx > 0 && r.scrollLeft >= mx - 1)) return;
    const st = wheelAnim.get(r) || { target: 0, raf: 0 };
    wheelAnim.set(r, st);
    if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    r.classList.add("wheeling"); // 스냅이 끼어들지 않게
    r.scrollLeft = Math.max(0, Math.min(mx, r.scrollLeft + dx));
    clearTimeout(st.settle);
    st.settle = setTimeout(() => { st.target = snapPos(r, r.scrollLeft); wheelRun(r, st); }, 160);
    return;
  }
  // 세로 휠로 줄 넘기기 (그룹 줄은 3개씩)
  const row = wheelLock.to;
  const max = row.scrollWidth - row.clientWidth;
  if (max <= 0) return;
  let st = wheelAnim.get(row);
  const cur = st && st.raf ? st.target : row.scrollLeft;
  if ((cur <= 0 && dy < 0) || (cur >= max - 1 && dy > 0)) return;
  if (!st) { st = { target: row.scrollLeft, raf: 0 }; wheelAnim.set(row, st); }
  if (!st.raf) st.target = row.scrollLeft;
  const kids = Array.from(row.children).filter((c) => c.offsetWidth);
  const unit = kids.length > 1 ? kids[1].offsetLeft - kids[0].offsetLeft : kids[0] ? kids[0].offsetWidth + 4 : 240; // 실제 카드 간격
  const step = row.classList.contains("storybar") ? 3 : 1;
  if (st.last && now - st.last < 60) { return; } // 트랙패드 연속 이벤트 묶기
  st.last = now;
  const base = st.raf ? st.target : snapPos(row, row.scrollLeft);
  st.target = Math.max(0, Math.min(max, snapPos(row, base + (dy > 0 ? unit : -unit) * step)));
  wheelRun(row, st);
}, { passive: false });

// 가장 가까운 카드 위치
function snapPos(row, t) {
  const kids = Array.from(row.children).filter((c) => c.offsetWidth);
  if (!kids.length) return t;
  const base = kids[0].offsetLeft;
  let best = 0, d = Infinity;
  kids.forEach((c) => { const p = c.offsetLeft - base; const dd = Math.abs(p - t); if (dd < d) { d = dd; best = p; } });
  return best;
}
function wheelRun(row, st) {
  row.classList.add("wheeling");
  if (st.raf) return;
  const step = () => {
    const diff = st.target - row.scrollLeft;
    if (Math.abs(diff) < 1) { row.scrollLeft = st.target; st.raf = 0; row.classList.remove("wheeling"); return; }
    row.scrollLeft += Math.sign(diff) * Math.max(1, Math.abs(diff) * 0.08);
    st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}

/* 이어보기 */
function pickResume(cards, dir) {
  const idx = [];
  cards.forEach((c, i) => { if (seen.has(c._item.id)) idx.push(i); });
  if (dir === "new") {
    // 최신글 방향
    if (!idx.length) return cards[cards.length - 1] || null;
    return idx[0] > 0 ? cards[idx[0] - 1] : null;
  }
  // 이전글 방향
  return cards.find((c) => !seen.has(c._item.id)) || null;
}
function flash(c) { c.classList.add("flash"); setTimeout(() => c.classList.remove("flash"), 1800); }
const RESUME_LABEL = { new: "‹", old: "›" };
const RESUME_NONE = { new: "더 새로운 글 없음", old: "안 본 글 없음" };
const RESUME_TITLE = { new: "최신글 이어보기: 가장 최근에 확인한 글보다 더 새로운 안 본 글로 이동", old: "이전글 이어보기: 안 본 글 중 가장 최신 글로 이동" };
let noticeTimer = 0;
function showNotice(text) {
  let n = $("notice");
  if (!n) { n = el("div", { id: "notice", role: "status" }); document.body.appendChild(n); }
  n.textContent = text; n.classList.add("show");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => n.classList.remove("show"), 1600);
}
// ‹ 이어보기 ›
function resumeGroup(cls, run) {
  return el("span", { class: "resumegrp" }, [resumeBtn("new", { class: cls, "aria-label": "최신글 이어보기" }, run), el("span", { class: "rl", text: "이어보기" }), resumeBtn("old", { class: cls, "aria-label": "이전글 이어보기" }, run)]);
}
function resumeBtn(dir, extra, run) {
  const b = el("button", Object.assign({ type: "button", text: RESUME_LABEL[dir], title: RESUME_TITLE[dir] }, extra));
  b.addEventListener("click", () => { if (!run(dir)) showNotice(RESUME_NONE[dir]); });
  return b;
}
// 찾은 글로 이동해서 열기
function openResume(target) {
  flash(target);
  setViewCtx(target, target._item);
  openItem(target._item);
}
const SHOW_RESUME = false; // 이어보기 버튼 숨김
function addResumeButtons() {
  if (!SHOW_RESUME) { const f0 = $("resumeFab"); if (f0) f0.remove(); return; }
  document.querySelectorAll("#grid .sec").forEach((sec) => {
    const head = sec.querySelector(".sec-head"), row = sec.querySelector(".row-cards");
    if (!head || !row || head.querySelector(".resume") || head.querySelector(".namelink")) return;
    const run = (dir) => {
      const target = pickResume(Array.from(row.children).filter((n) => n._item), dir);
      if (!target) return false;
      row.scrollTo({ left: Math.max(0, target.offsetLeft - row.offsetLeft - 8), behavior: "smooth" });
      openResume(target);
      return true;
    };
    head.appendChild(resumeGroup("resume", run));
  });
  // 세로 격자 화면은 떠 있는 버튼으로
  const grid = document.querySelector("#grid.cards, #grid .cards");
  let fab = $("resumeFab");
  if (grid && Array.from(grid.children).some((n) => n._item)) {
    if (!fab) {
      fab = el("div", { id: "resumeFab" });
      const run = (dir) => {
        const g2 = document.querySelector("#grid.cards, #grid .cards");
        const target = g2 && pickResume(Array.from(g2.children).filter((n) => n._item), dir);
        if (!target) return false;
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        openResume(target);
        return true;
      };
      fab.appendChild(resumeGroup("primary", run));
      document.body.appendChild(fab);
    }
  } else if (fab) fab.remove();
}
if (SHOW_RESUME) new MutationObserver(() => addResumeButtons()).observe($("grid"), { childList: true, subtree: true });
else addResumeButtons();

renderAll();

/* ---------- 화이트/다크 모드 ----------
snsThemeMode: light / dark / 없음(기기 설정). 우클릭·길게 누르면 기기 설정 따르기 */
(function () {
  const root = document.documentElement, btn = $("themeBtn"), sw = $("themeSwitch");
  const KEY = "snsThemeMode";
  const mq = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  try { localStorage.removeItem("snsTheme"); } catch (e) {}   // 예전 저장값 정리
  const getMode = () => { try { const m = localStorage.getItem(KEY); return m === "light" || m === "dark" ? m : ""; } catch (e) { return ""; } };
  const apply = () => {
    const mode = getMode(), dark = mode ? mode === "dark" : !!(mq && mq.matches);
    if (dark) root.setAttribute("data-theme", "dark"); else root.removeAttribute("data-theme");
    if (mode) root.removeAttribute("data-theme-auto"); else root.setAttribute("data-theme-auto", "");
    btn.textContent = dark ? "☀ 화이트 모드로 전환" : "☾ 다크 모드로 전환";
    sw.setAttribute("aria-checked", String(dark));
    sw.setAttribute("aria-label", (dark ? "다크 모드" : "화이트 모드") + (mode ? "" : " · 기기 설정을 따르는 중") + " (누르면 전환, 우클릭하면 기기 설정 따르기)");
  };
  const setMode = (m) => { try { if (m) localStorage.setItem(KEY, m); else localStorage.removeItem(KEY); } catch (e) {} apply(); };
  const toggle = () => setMode(root.getAttribute("data-theme") === "dark" ? "light" : "dark");
  const follow = () => {
    if (!getMode()) { toast("이미 기기 설정을 따르고 있습니다."); return; }
    setMode("");
    toast("기기 설정(" + (root.getAttribute("data-theme") === "dark" ? "다크" : "화이트") + ")을 따릅니다.");
  };
  apply();
  btn.addEventListener("click", toggle);
  // 길게 누른 뒤의 클릭 무시
  sw.addEventListener("click", () => { if (sw._longPressed) { sw._longPressed = false; return; } toggle(); });
  sw.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!sw._longPressed) follow(); });
  if (typeof onLongPress === "function") onLongPress(sw, follow);
  // 기기 설정이 바뀌면 바로 맞춤
  if (mq) {
    const on = () => { if (!getMode() && (root.getAttribute("data-theme") === "dark") !== mq.matches) apply(); };
    if (mq.addEventListener) mq.addEventListener("change", on); else if (mq.addListener) mq.addListener(on);
    window.addEventListener("focus", on);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) on(); });
  }
})();

/* ---------- 검색할 매체 설정 ---------- */
(function () {
  const ALL = ["youtube", "x", "instagram"], btn = $("sScope"), menu = $("sMenu"), icons = $("sScopeIcons");
  const allIcon = () => { const w = document.createElement("span"); w.className = "allico"; w.innerHTML = LOGO_SVG; return w; };
  const save = () => { try { localStorage.setItem("snsSearchPlats", JSON.stringify(searchPlats)); } catch (e) {} };
  const render = () => {
    icons.textContent = "";
    if (searchPlats.length === ALL.length) icons.appendChild(el("span", { class: "si" }, [allIcon()]));
    else ALL.filter((p) => searchPlats.includes(p)).forEach((p) => icons.appendChild(el("span", { class: "si" }, [pIcon(p)])));
    btn.title = "검색할 매체: " + (searchPlats.length === ALL.length ? "전체" : searchPlats.map((p) => PLATFORM[p]).join(", "));
    menu.textContent = "";
    const isAll = searchPlats.length === ALL.length;
    const opts = [["all", "전체"], ...ALL.map((p) => [p, PLATFORM[p]])];
    opts.forEach(([k, label]) => {
      const on = k === "all" ? isAll : !isAll && searchPlats[0] === k;
      const glyph = k === "all" ? el("span", { class: "si lg" }, [allIcon()]) : el("span", { class: "si lg" }, [pIcon(k)]);
      const b = el("button", { type: "button", class: "sopt" + (on ? " on" : ""), role: "menuitemradio", "aria-checked": String(on), "aria-label": label, title: label }, [glyph]);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        searchPlats = k === "all" ? ALL.slice() : [k];
        save(); render(); renderList(); if (window.searchDrop) searchDrop(false); setOpen(false);
      });
      menu.appendChild(b);
    });
  };
  function setOpen(o) { menu.hidden = !o; btn.setAttribute("aria-expanded", String(o)); }
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(menu.hidden); });
  document.addEventListener("click", (e) => { if (!e.target.closest(".sbox")) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); });
  render();
})();

/* ---------- 위쪽 검색창: 글 검색 ----------
홈·즐겨찾기는 목록 거르기, 나머지 화면은 결과 상자 */
(function () {
  const q = $("q"), box = $("sResults");
  // 좁은 화면: 결과 상자 바깥 스크롤 막대
  const rail = document.createElement("div"), thumb = document.createElement("i");
  rail.className = "sr-rail"; rail.hidden = true; rail.appendChild(thumb); box.parentNode.appendChild(rail);
  const PAD = 6, THUMB = 120;
  const railSync = () => {
    const over = !box.hidden && box.scrollHeight > box.clientHeight + 1;
    rail.hidden = !over;
    if (!over) return;
    rail.style.top = box.offsetTop + "px"; rail.style.height = box.offsetHeight + "px";
    const h = rail.clientHeight, th = Math.min(THUMB, h - PAD * 2);
    const room = Math.max(1, h - PAD * 2 - th), max = Math.max(1, box.scrollHeight - box.clientHeight);
    thumb.style.height = th + "px"; thumb.style.top = Math.round(PAD + room * (box.scrollTop / max)) + "px";
  };
  box.addEventListener("scroll", railSync, { passive: true });
  // 막대 위 휠도 결과 스크롤
  rail.addEventListener("wheel", (e) => { const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientHeight : 1; box.scrollTop += e.deltaY * k; e.preventDefault(); }, { passive: false });
  window.addEventListener("resize", railSync);
  if (window.ResizeObserver) new ResizeObserver(railSync).observe(box);
  new MutationObserver(railSync).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  thumb.addEventListener("pointerdown", (ev) => {
    ev.preventDefault(); thumb.setPointerCapture(ev.pointerId);
    const y0 = ev.clientY, top0 = box.scrollTop;
    const h = rail.clientHeight, th = thumb.offsetHeight, room = Math.max(1, h - PAD * 2 - th), max = Math.max(1, box.scrollHeight - box.clientHeight);
    const mv = (e) => { box.scrollTop = top0 + (e.clientY - y0) * (max / room); };
    const up = () => { thumb.removeEventListener("pointermove", mv); thumb.removeEventListener("pointerup", up); thumb.removeEventListener("pointercancel", up); };
    thumb.addEventListener("pointermove", mv); thumb.addEventListener("pointerup", up); thumb.addEventListener("pointercancel", up);
  });
  rail.addEventListener("pointerdown", (ev) => { // 빈 곳 누르면 그 위치로
    if (ev.target !== rail) return;
    const r = rail.getBoundingClientRect(), frac = (ev.clientY - r.top - PAD) / Math.max(1, r.height - PAD * 2);
    box.scrollTop = frac * (box.scrollHeight - box.clientHeight);
  });
  // 결과 상자가 열리면 뒤를 어둡게
  const sbox = q.closest(".sbox"), dim = el("div", { class: "sr-dim", hidden: "" });
  document.body.appendChild(dim);
  const shade = (on) => { dim.hidden = !on; sbox.classList.toggle("sr-open", on); };
  const close = () => { box.hidden = true; box.textContent = ""; shade(false); };
  // 결과 상자 그리기
  const drop = (keep) => {
    const s = q.value.trim();
    if (!searchAcctOnly() || !s) { close(); return; }
    const res = searchPosts(s), st = typeof keep === "number" ? keep : keep ? box.scrollTop : 0;
    box.textContent = ""; box.hidden = false; shade(true);
    const x = el("button", { type: "button", class: "x", text: "×", "aria-label": "닫기" });
    x.addEventListener("click", close);
    box.appendChild(el("div", { class: "sr-head" }, [el("b", { text: "“" + s + "” 글 검색 · " + res.length + "건" }), x]));
    if (!res.length) box.appendChild(el("p", { class: "hint", text: "맞는 글이 없습니다. 검색창 왼쪽 동그라미에서 찾을 매체를 바꿔 볼 수 있습니다." }));
    else { box.appendChild(searchDropBody(s, res, drop, box)); sizeSections(box); }
    box.scrollTop = st; requestAnimationFrame(() => { if (!box.hidden) box.scrollTop = st; });
  };
  // 조건이 바뀌면 다시 그림
  window.searchDrop = (keep) => { if (!box.hidden) drop(keep); };
  box.addEventListener("click", (e) => { if (e.target.closest && e.target.closest(".pcomm")) setTimeout(close); });
  const refresh = () => (searchAcctOnly() ? drop() : renderList());
  let qt = 0;   // 입력이 멈추면 한 번만
  q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(refresh, 180); });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); clearTimeout(qt); refresh(); } });
  // Esc로 닫은 뒤 다시 누르면 열기
  const reopen = () => { if (searchAcctOnly() && box.hidden && q.value.trim()) drop(); };
  q.addEventListener("focus", reopen); q.addEventListener("click", reopen);
  // 화면이 바뀌면 검색어 비움
  let other = false;
  window.setSearchMode = (on) => {
    if (on === other) return;
    other = on;
    q.placeholder = on ? "모은 글 검색 (제목·내용·작성자·매체·그룹)" : "글 검색 (제목·내용·작성자·매체·그룹)";
    q.setAttribute("aria-label", on ? "모은 글 검색, 결과는 검색창 아래에" : "글 검색");
    close();
    if (q.value) { q.value = ""; renderList(); }
  };
  // 바깥 누르면 닫기
  document.addEventListener("click", (e) => {
    if (box.hidden) return;
    if (!e.composedPath().some((n) => n.classList && (n.classList.contains("sbox") || n.classList.contains("modal-back") || n.id === "viewer" || n.id === "toasts"))) close();
  });
  // Esc: 열린 것 → 결과 상자 → 검색어 순으로 (capture)
  const OPEN = ".modal-back:not([hidden]), .modemenu, #sMenu:not([hidden]), #tour:not([hidden]), .gsuggest:not([hidden]), .cm-lb";
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    const a = document.activeElement, inQ = a === q;
    if (!inQ && a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    if (!$("viewer").hidden || !$("setPanel").hidden || document.querySelector(OPEN)) return;
    if (!box.hidden) { e.preventDefault(); close(); return; }
    if (q.value) { e.preventDefault(); q.value = ""; renderList(); }
    if (inQ) q.blur();
  }, true);
})();

/* ---------- 계정 찾기 대화 상자 ----------
찾는 중에 닫으면 검색 취소 */
(function () {
  const back = $("afModal"), q = $("afQ"), go = $("afGo"), box = $("afResults"), plats = $("afPlats");
  const ALL = ["youtube", "x", "instagram"];
  const allIcon = () => { const w = document.createElement("span"); w.className = "allico"; w.innerHTML = LOGO_SVG; return w; };
  // 찾을 매체 (글 검색과 따로 기억)
  const paintPlats = () => {
    plats.textContent = "";
    const isAll = acctPlats.length === ALL.length;
    [["all", "전체"], ...ALL.map((p) => [p, PLATFORM[p]])].forEach(([k, label]) => {
      const on = k === "all" ? isAll : !isAll && acctPlats[0] === k;
      const b = el("button", { type: "button", class: "af-plat" + (on ? " on" : ""), role: "radio", "aria-checked": String(on) },
        [el("span", { class: "si" }, [k === "all" ? allIcon() : pIcon(k)]), el("span", { text: label })]);
      b.addEventListener("click", () => {
        acctPlats = k === "all" ? ALL.slice() : [k];
        try { localStorage.setItem("snsAcctPlats", JSON.stringify(acctPlats)); } catch (e) {}
        paintPlats(); q.focus();
      });
      plats.appendChild(b);
    });
  };
  // 진행 중인 검색 {seq, sid, ctl}
  let cur = null, searchSeq = 0;
  const newSid = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join(""); };
  const cancelCur = (leaving) => {
    if (!cur) return;
    const c = cur; cur = null;
    c.ctl.abort();
    call("cancelSearch", { sid: c.sid }, 0, leaving ? { keepalive: true } : undefined).catch(() => {});
  };
  const open = () => { paintPlats(); back.hidden = false; q.focus(); q.select(); };
  const close = () => { cancelCur(); back.hidden = true; box.hidden = true; box.textContent = ""; };
  // 페이지를 떠나면 서버 검색도 멈춤
  let leftMidSearch = false;
  window.addEventListener("pagehide", () => { if (cur) { leftMidSearch = true; cancelCur(true); } });
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted || !leftMidSearch) return;
    leftMidSearch = false;
    box.querySelectorAll(".sr-wait").forEach((n) => {
      n.classList.remove("sr-wait"); n.textContent = "";
      n.appendChild(el("p", { class: "hint", text: "페이지를 떠나 있는 동안 검색이 중단되었습니다. 다시 찾으려면 Enter를 누르세요." }));
    });
  });
  const section = (p) => {
    const sec = el("div", { class: "sr-sec" });
    sec.appendChild(el("div", { class: "sr-plat" }, [el("span", { class: "si" }, [pIcon(p)]), el("span", { text: PLATFORM[p] })]));
    const body = el("div", { class: "sr-body" });
    sec.appendChild(body); box.appendChild(sec);
    return body;
  };
  const run = async () => {
    const name = q.value.trim();
    if (!name) return;
    cancelCur();
    const my = { seq: ++searchSeq, sid: newSid(), ctl: new AbortController() };
    const live = () => cur === my; // 늦게 온 결과 버림용
    box.hidden = false; box.textContent = "";
    if (!connected) { box.appendChild(el("p", { class: "hint", text: "로그인해야 계정을 찾을 수 있습니다." })); return; }
    // 프로필 주소는 바로 추가
    if (/^https?:\/\//i.test(name) || SITE_START.test(name)) {
      const r = parseAccount("youtube", name);
      if (r.error) { box.appendChild(el("p", { class: "hint", text: r.error })); return; }
      fillResults(section(r.account.platform), r.account.platform, [{ acc: r.account, desc: "프로필 주소로 바로 추가" }]);
      return;
    }
    cur = my;
    // 매체별로 동시에 요청
    const one = async (p) => {
      const body = section(p);
      // @아이디는 '바로 추가'를 맨 위에
      const direct = name.startsWith("@") ? parseAccount(p, name) : null;
      if (direct && direct.account) fillResults(body, p, [{ acc: direct.account, desc: "검색 없이 바로 추가" }]);
      const res = el("div", { class: "sr-wait" });
      res.appendChild(el("p", { class: "hint", text: "서버에서 " + PLATFORM[p] + " 계정을 찾는 중… (10~30초)" }));
      body.appendChild(res);
      try {
        let list = await call("searchAccount", { platform: p, q: name, sid: my.sid }, LONG_WAIT, { signal: my.ctl.signal });
        if (!live()) return;
        if (direct && direct.account) list = list.filter((r) => p + ":" + (r.handle || r.channelId).toLowerCase() !== direct.account.id);
        res.classList.remove("sr-wait"); res.textContent = "";
        if (direct && direct.account && !list.length) return;
        fillResults(res, p, list);
      } catch (e) {
        if (!live()) return;
        res.classList.remove("sr-wait"); res.textContent = "";
        res.appendChild(el("p", { class: "hint", text: "검색하지 못했습니다: " + ((e && e.message) || "오류") }));
      }
    };
    try {
      await Promise.all(["instagram", "x", "youtube"].filter((p) => acctPlats.includes(p)).map(one));
    } finally { if (cur === my) cur = null; }
  };
  $("sGo").hidden = false;
  $("sGo").addEventListener("click", open);
  $("afX").addEventListener("click", close);
  go.addEventListener("click", run);
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); run(); } });
  back.addEventListener("click", (e) => { if (e.target === back && !cur) close(); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing || back.hidden) return;
    if ([...document.querySelectorAll(".modal-back:not([hidden])")].some((m) => m !== back)) return;
    e.preventDefault(); close();
  });
})();

/* ---------- 상단 메뉴 버튼 ---------- */
$("navHome").addEventListener("click", () => { enterListPage("home"); syncRoute(true); });
$("brand").addEventListener("click", () => $("navHome").click());
$("navFav").addEventListener("click", () => { enterListPage("fav"); syncRoute(true); });
$("navManage").addEventListener("click", () => { goPage("manage"); window.scrollTo(0, 0); });
$("navAdmin").addEventListener("click", () => { goPage("admin"); window.scrollTo(0, 0); });

/* ---------- 설정 화면 ---------- */
(function () {
  $("connAcct").addEventListener("click", () => setModal($("setPanel").hidden));
  function setModal(open) {
    $("setPanel").hidden = !open; $("setBack").hidden = !open;
    document.body.classList.toggle("setOpen", open); $("connAcct").classList.toggle("on", open);
  }
  $("setBack").addEventListener("click", () => setModal(false));
  $("setClose").addEventListener("click", () => setModal(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("setPanel").hidden) setModal(false); });
  ["navHome", "navFav", "navCommunity", "navManage", "navAdmin", "navHelp"].forEach((i) => $(i).addEventListener("click", () => setModal(false)));
})();

// 글 영역 세로 스크롤바 (#vbar)
(() => {
  const bar = document.getElementById("vbar");
  if (!bar) return;
  document.body.appendChild(bar);
  const thumb = bar.firstElementChild;
  let drag = null;
  const THUMB = 120;
  const PAD = 6;
  const VBAR_W = 14; // bento.css #vbar width와 같게
  const VBAR_INSET_Y = 12;
  const target = () => ["setPanel", "trackPanel", "adminPanel", "communityPanel", "grid", "empty"].map((i) => document.getElementById(i)).find((e) => e && !e.hidden && e.offsetParent !== null);
  function update() {
    const el = target();
    if (!el || window.innerWidth < 861) { bar.hidden = true; return; }
    bar.classList.toggle("idle", el.scrollHeight <= el.clientHeight + 1);
    const r = el.getBoundingClientRect();
    // 읽기 먼저, 쓰기는 나중에 (강제 레이아웃 방지)
    const bh = Math.max(40, r.height - 2 * VBAR_INSET_Y);
    const th = Math.min(THUMB, bh - 2 * PAD);
    const room = bh - 2 * PAD - th;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const st = el.scrollTop;
    bar.hidden = false;
    bar.classList.add("inpanel");
    bar.style.left = r.right - VBAR_W + "px";
    bar.style.top = r.top + VBAR_INSET_Y + "px";
    bar.style.height = bh + "px";
    thumb.style.height = th + "px";
    thumb.style.transform = `translateY(${max > 0 ? PAD + room * st / max : PAD}px)`;
  }
  const scrollTo = (y) => { const el = target(); if (!el) return; const th = thumb.offsetHeight, room = bar.clientHeight - 2 * PAD - th, max = el.scrollHeight - el.clientHeight; el.scrollTop = room > 0 ? Math.max(0, Math.min(1, (y - PAD) / room)) * max : 0; };
  thumb.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); thumb.setPointerCapture(e.pointerId); drag = e.clientY - thumb.getBoundingClientRect().top; bar.classList.add("drag"); });
  thumb.addEventListener("pointermove", (e) => { if (drag !== null) scrollTo(e.clientY - bar.getBoundingClientRect().top - drag); });
  const end = () => { drag = null; bar.classList.remove("drag"); };
  thumb.addEventListener("pointerup", end); thumb.addEventListener("pointercancel", end);
  // 스크롤할 때만 보임
  let hideT = 0;
  const showBar = () => { bar.classList.add("on"); clearTimeout(hideT); hideT = setTimeout(() => { if (!bar.matches(":hover") && drag === null) bar.classList.remove("on"); else showBar(); }, 900); };
  bar.addEventListener("pointerleave", () => { if (bar.classList.contains("on")) showBar(); });
  bar.addEventListener("pointerdown", (e) => { if (e.target === bar) scrollTo(e.clientY - bar.getBoundingClientRect().top - thumb.offsetHeight / 2); });
  let upRaf = 0;
  const updateSoon = () => { if (!upRaf) upRaf = requestAnimationFrame(() => { upRaf = 0; update(); }); };
  ["grid", "setPanel", "trackPanel", "adminPanel", "communityPanel"].forEach((i) => { const e = document.getElementById(i); if (e) e.addEventListener("scroll", () => { updateSoon(); showBar(); }, { passive: true }); });
  window.addEventListener("resize", updateSoon);
  window.addEventListener("scroll", updateSoon, { passive: true });
  new MutationObserver(updateSoon).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "class"] });
  setInterval(update, 800);
  update();
})();

/* ---------- 오른쪽 그룹 목록 스크롤바 (#sbar) ---------- */
(() => {
  const sp = document.getElementById("sidePeople");
  if (!sp) return;
  const bar = el("div", { id: "sbar", "aria-hidden": "true" }, [el("i")]);
  const thumb = bar.firstChild;
  document.body.appendChild(bar);
  const INSET_Y = 6, BOTTOM = 14, W = 14, MIN = 36;
  let drag = null, over = false, hideT = 0, raf = 0;
  const list = () => sp.querySelector(":scope > .pbar");
  const geom = () => {
    const sc = list();
    const ok = !!sc && window.innerWidth >= 861 && !sp.hidden && sp.offsetParent !== null && sc.scrollHeight > sc.clientHeight + 1;
    sp.classList.toggle("hasbar", ok);
    if (!ok) { bar.classList.remove("on"); bar.hidden = true; return null; }
    bar.hidden = false;
    const r = sc.getBoundingClientRect(), pr = sp.getBoundingClientRect();
    const top = r.top + INSET_Y, bh = Math.max(40, Math.min(r.bottom, pr.bottom - BOTTOM) - top);
    const th = Math.max(MIN, Math.round(bh * sc.clientHeight / sc.scrollHeight)), room = bh - th, max = sc.scrollHeight - sc.clientHeight;
    bar.style.left = pr.right - W + "px"; bar.style.top = top + "px"; bar.style.height = bh + "px";
    thumb.style.height = th + "px";
    thumb.style.transform = "translateY(" + (max > 0 ? room * sc.scrollTop / max : 0) + "px)";
    return { sc, room, max };
  };
  const update = () => { raf = 0; geom(); };
  const soon = () => { if (!raf) raf = requestAnimationFrame(update); };
  const hideLater = () => { clearTimeout(hideT); hideT = setTimeout(() => { if (!over && !drag) bar.classList.remove("on"); }, 900); };
  document.addEventListener("scroll", (e) => {
    if (e.target === list()) { if (geom()) { bar.classList.add("on"); hideLater(); } }
    else soon();
  }, true);
  bar.addEventListener("pointerenter", () => { over = true; clearTimeout(hideT); });
  bar.addEventListener("pointerleave", () => { over = false; hideLater(); });
  bar.addEventListener("wheel", (e) => { const sc = list(); if (!sc) return; e.preventDefault(); sc.scrollTop += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY; }, { passive: false });
  thumb.addEventListener("pointerdown", (e) => {
    const sc = list(); if (!sc) return;
    e.preventDefault(); e.stopPropagation();
    try { thumb.setPointerCapture(e.pointerId); } catch (er) { /* 무시 */ }
    drag = { y: e.clientY, top: sc.scrollTop }; bar.classList.add("drag");
  });
  thumb.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const g = geom();
    if (g && g.room > 0) g.sc.scrollTop = drag.top + (e.clientY - drag.y) * g.max / g.room;
  });
  const end = () => { if (!drag) return; drag = null; bar.classList.remove("drag"); hideLater(); };
  thumb.addEventListener("pointerup", end); thumb.addEventListener("pointercancel", end); thumb.addEventListener("lostpointercapture", end);
  bar.addEventListener("pointerdown", (e) => {
    if (e.target !== bar) return;
    const g = geom(); if (!g || g.room <= 0) return;
    const y = e.clientY - bar.getBoundingClientRect().top - thumb.offsetHeight / 2;
    g.sc.scrollTo({ top: Math.max(0, Math.min(1, y / g.room)) * g.max, behavior: "smooth" });
  });
  window.addEventListener("resize", soon);
  new MutationObserver(soon).observe(sp, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  setInterval(soon, 1000);
  soon();
})();

// 왼쪽으로 넘겨졌으면 왼쪽 끝 흐림
(function () {
  const mark = (el) => { if (el && el.classList && el.classList.contains("row-cards")) el.classList.toggle("sl", el.scrollLeft > 2); };
  document.addEventListener("scroll", (e) => mark(e.target), true);
})();

/* title 툴팁 없애기 (aria-label로 옮김) */
(() => {
  const strip = (n) => {
    if (!n || n.nodeType !== 1) return;
    const fix = (e) => { const t = e.getAttribute("title"); if (t === null) return; if (t && !e.hasAttribute("aria-label") && !e.textContent.trim()) e.setAttribute("aria-label", t); e.removeAttribute("title"); };
    fix(n);
    n.querySelectorAll && n.querySelectorAll("[title]").forEach(fix);
  };
  strip(document.body);
  new MutationObserver((ms) => ms.forEach((m) => {
    if (m.type === "attributes") strip(m.target);
    else m.addedNodes.forEach(strip);
  })).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title"] });
})();

/* ---------- 오른쪽 열 높이 나누기 (넓은 화면) ----------
그룹 목록 칸과 현재 작업 카드가 남는 높이를 나눔 → --sp-h */
(() => {
  const lay = document.querySelector(".layout"), sp = $("sidePeople"), wc = $("workCard"), main = document.querySelector(".layout main");
  if (!lay || !sp || !wc || !main) return;
  const low = window.matchMedia("(max-height:640px)");
  let raf = 0;
  // 그룹 목록 내용 높이
  const listNeed = () => {
    const cs = getComputedStyle(sp), gap = parseFloat(cs.rowGap) || 0;
    let h = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const kids = [...sp.children].filter((k) => k.offsetParent !== null);
    kids.forEach((k, i) => {
      if (i) h += gap;
      if (k.classList.contains("pbar") && k.children.length) {
        const a = k.firstElementChild.getBoundingClientRect(), b = k.lastElementChild.getBoundingClientRect();
        const pc = getComputedStyle(k);
        h += b.bottom - a.top + (parseFloat(pc.paddingTop) || 0) + (parseFloat(pc.paddingBottom) || 0);
      } else h += k.offsetHeight;
    });
    return h;
  };
  const fit = () => {
    raf = 0;
    const on = window.innerWidth >= 861 && !low.matches && !main.hidden && !wc.hidden && wc.offsetParent !== null;
    if (!on) { lay.style.removeProperty("--sp-h"); return; }
    const lc = getComputedStyle(lay), gap = parseFloat(lc.rowGap) || 0;
    const fixed = $("newFilter").offsetHeight + $("tabs").offsetHeight + 3 * gap;
    const avail = lay.clientHeight - (parseFloat(lc.paddingTop) || 0) - (parseFloat(lc.paddingBottom) || 0) - fixed;
    const ws = getComputedStyle(wc), mt = parseFloat(ws.marginTop) || 0;
    const wMin = (parseFloat(ws.minHeight) || 0) + mt, wMax = (parseFloat(ws.maxHeight) || Infinity) + mt;
    const minList = lay.clientHeight * 0.3;
    let list = Math.min(Math.max(sp.hidden ? 0 : listNeed(), minList), avail - wMin);
    const card = Math.min(wMax, avail - list);
    list = Math.max(0, Math.floor(avail - card));
    const v = list + "px";
    if (lay.style.getPropertyValue("--sp-h") !== v) lay.style.setProperty("--sp-h", v);
  };
  const q = () => { if (!raf) raf = requestAnimationFrame(fit); setTimeout(() => { if (raf) { cancelAnimationFrame(raf); fit(); } }, 200); };
  window.addEventListener("resize", q);
  low.addEventListener && low.addEventListener("change", q);
  if (window.ResizeObserver) new ResizeObserver(q).observe(lay);
  new MutationObserver(q).observe(sp, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(q).observe(main, { attributes: true, attributeFilter: ["hidden"] });
  q();
})();

/* ---------- 낮은 창: 최소 높이 ----------
왼쪽 레일·오른쪽 열이 다 안 들어가면 html.vfloor로 페이지 스크롤 */
(() => {
  const root = document.documentElement, lay = document.querySelector(".layout"), nav = document.querySelector(".navbtns");
  const ts = $("themeSwitch"), sp = $("sidePeople"), wc = $("workCard");
  if (!lay || !nav || !ts) return;
  const GAP = 12;
  let raf = 0, cur = 0;
  const shown = (e) => !!e && !e.hidden && e.getClientRects().length > 0 && e.getBoundingClientRect().height > 0;
  const top = (e) => e.getBoundingClientRect().top + window.scrollY, bottom = (e) => e.getBoundingClientRect().bottom + window.scrollY;
  const need = () => {
    const H = cur || window.innerHeight;
    let n = 0;
    const btns = [...nav.children].filter(shown);
    if (btns.length && shown(ts)) n = Math.max(n, bottom(btns[btns.length - 1]) + GAP + (H - top(ts)));
    const spOn = !!sp && sp.getClientRects().length > 0 && sp.getBoundingClientRect().height > 0;
    if (spOn && sp.hidden && shown(wc)) {
      const gap = parseFloat(getComputedStyle(lay).rowGap) || 0, ws = getComputedStyle(wc);
      n = Math.max(n, top(sp) + sp.offsetHeight + gap + (parseFloat(ws.minHeight) || 0) + (parseFloat(ws.marginTop) || 0) + (H - bottom(lay)));
    } else if (spOn && shown(wc) && sp.closest(".layout") === lay) {
      const cs = getComputedStyle(sp), first = sp.querySelector(".pbar > button");
      let list = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      const head = sp.querySelector(":scope > .pb-head");
      if (head && shown(head)) list += head.offsetHeight + (parseFloat(cs.rowGap) || 0);
      if (first) { const pc = getComputedStyle(first.parentElement); list += first.offsetHeight + (parseFloat(pc.paddingTop) || 0) + (parseFloat(pc.paddingBottom) || 0); }
      const ws = getComputedStyle(wc), gap = parseFloat(getComputedStyle(lay).rowGap) || 0;
      const card = (parseFloat(ws.minHeight) || 0) + (parseFloat(ws.marginTop) || 0);
      n = Math.max(n, top(sp) + list + gap + card + (H - bottom(lay)));
    }
    return Math.ceil(n);
  };
  const fit = () => {
    raf = 0;
    const was = cur;
    const n = window.innerWidth >= 861 ? need() : 0;
    cur = n > window.innerHeight ? n : 0;
    if (cur) { root.classList.add("vfloor"); root.style.setProperty("--vh", cur + "px"); }
    else { root.classList.remove("vfloor"); root.style.removeProperty("--vh"); }
    if (!!was !== !!cur || (was && cur && Math.abs(was - cur) > 1)) window.dispatchEvent(new Event("resize"));
  };
  const q = () => { if (!raf) raf = requestAnimationFrame(fit); setTimeout(() => { if (raf) { cancelAnimationFrame(raf); fit(); } }, 200); };
  window.addEventListener("resize", () => { if (!raf) q(); });
  new MutationObserver(q).observe(nav, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  if (sp) new MutationObserver(q).observe(sp, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(q).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  q();
})();

// 상단 버튼 줄을 현재 작업 카드 위에 붙임 (넓은 화면)
(() => {
  const tb = document.querySelector("header .toolbar"), wc = document.getElementById("workCard"), lay = document.querySelector(".layout");
  if (!tb || !wc || !lay) return;
  let raf = 0;
  const originOf = () => {
    if (getComputedStyle(tb).position === "fixed") return { top: 0, left: 0 };
    const op = tb.offsetParent;
    if (op && op !== document.body && op !== document.documentElement) { const r = op.getBoundingClientRect(); return { top: r.top, left: r.left }; }
    return { top: -window.scrollY, left: -window.scrollX };
  };
  const place = () => {
    raf = 0;
    // 관리 화면에서는 숨김
    const tp = window.innerWidth >= 861 ? document.querySelector("#trackPanel:not([hidden]), #adminPanel:not([hidden])") : null;
    const inPanel = !!(tp && tp.offsetParent !== null);
    tb.classList.toggle("inpanel", inPanel);
    if (inPanel) { tb.style.removeProperty("top"); tb.style.removeProperty("left"); tb.style.removeProperty("right"); return; }
    tb.style.removeProperty("left"); tb.style.removeProperty("right");
    const on = window.innerWidth >= 861 && !wc.hidden && wc.offsetParent !== null;
    if (!on) { tb.style.removeProperty("top"); return; }
    tb.style.setProperty("top", Math.round(wc.getBoundingClientRect().top - originOf().top - tb.offsetHeight) + "px", "important");
  };
  // 다음 프레임에 한 번 (탭이 가려져 있으면 타이머로)
  const q = () => {
    if (raf) return;
    raf = requestAnimationFrame(place);
    setTimeout(() => { if (raf) { cancelAnimationFrame(raf); place(); } }, 200);
  };
  window.addEventListener("resize", q);
  if (window.ResizeObserver) { const ro = new ResizeObserver(q); ro.observe(wc); ro.observe(lay); ro.observe(tb); ["trackPanel", "adminPanel"].forEach((i) => { const tp = document.getElementById(i); if (tp) ro.observe(tp); }); }
  new MutationObserver(q).observe(document.body, { attributes: true, subtree: true, attributeFilter: ["hidden"] });
  q();
})();


// 처음 안내(투어). 가입 후 첫 화면에서 한 번 자동으로
(() => {
  const root = document.getElementById("tour"), btn = document.getElementById("navHelp");
  if (!root || !btn) return;
  const hole = root.querySelector(".tour-hole"), tip = root.querySelector(".tour-tip");
  const $q = (s) => root.querySelector(s);
  const STEPS = [
    { t: "SNS 모아보기에 오신 걸 환영합니다", d: "유튜브·X·인스타그램의 새로운 글을 이곳에서 모두 볼 수 있습니다." },
    { sel: [".sbox"], t: "검색창", d: "글 제목·내용·작성자·매체·그룹 이름으로 모아 둔 글을 검색합니다. 홈·즐겨찾기에서는 검색 결과를 바로 보여주고, 다른 화면에서는 검색창 아래에 결과를 띄워 줍니다(Esc로 닫고, 한 번 더 누르면 검색어를 지웁니다). 왼쪽의 원 모양 아이콘을 클릭해 검색할 매체(유튜브·X·인스타)를 고를 수 있습니다." },
    { sel: ["#sGo"], t: "계정 찾기", d: "누르면 계정 찾기 창이 열립니다. 이름·@아이디·프로필 주소를 적고 Enter를 누르면 선택한 매체에서 계정을 찾아 추적 목록에 추가할 수 있습니다." },
    { sel: ["#empty:not([hidden])", "#grid:not([hidden])"], t: "글이 모이는 곳", d: "추적 중인 계정의 새 글이 이곳에 모입니다. 카드를 클릭하여 게시물을 바로 열어 볼 수 있습니다." },
    { sel: ["#storyBar"], t: "그룹 선택하기", d: "동일 인물의 유튜브·X·인스타 계정을 하나의 그룹으로 만들 수 있습니다. 그룹 아이콘을 눌러 보고 싶은 그룹을 여러 개 선택할 수 있습니다.\n맨 앞의 원 모양 아이콘을 클릭하면 선택을 해제하여 전체를 보고, 그 아래 이름을 클릭하면 보기 기준(사람별·유튜브·X·인스타)을 변경합니다. 읽지 않은 글이 있는 그룹은 빨간 점으로 표시됩니다. 해당 그룹을 더블클릭하면 읽지 않은 글을 오래된 것부터 차례로 열고, 우클릭(모바일은 길게 누르기)하면 해당 그룹의 글을 모두 읽음으로 표시합니다(바로 되돌릴 수 있습니다)." },
    { sel: ["#sidePeople:not([hidden])"], t: "그룹 목록", d: "현재 보이는 그룹과 게시물의 수입니다(매체 탭에서는 해당 매체의 게시물 개수만 표시합니다). 클릭하면 해당 그룹이 있는 줄로 바로 갑니다." },
    { sel: ["#tabs"], t: "매체별 보기", d: "각 매체별 게시물만 모아 볼 수 있습니다. 숫자는 게시물 수입니다." },
    { sel: ["#workCard", "header .toolbar"], t: "수집 켜기·최신화", d: "매체 아이콘을 누르면 해당 매체의 수집을 켜고 끕니다(회색으로 보인다면 서버 계정 로그인이 필요하므로 관리자에게 문의하십시오). 수집 도중에 '지금 최신화' 버튼을 더블클릭하면 수집을 중지합니다." },
    { sel: ["#brand"], t: "로고", d: "어느 화면에 있든 로고를 클릭해 홈 화면으로 돌아갈 수 있습니다." },
    { sel: ["#navHome"], t: "홈", d: "추적 중인 모든 계정의 글을 한꺼번에 보는 기본 화면입니다." },
    { sel: ["#navFav"], t: "즐겨찾기", d: "☆를 눌러 둔 그룹의 글만 모아서 봅니다." },
    { sel: ["#navCommunity"], t: "커뮤니티", d: "모든 사용자가 함께 쓰는 게시판입니다. 그룹마다 커뮤니티가 있고, 글에 계정을 태그하면 그 계정을 추적하는 사용자들의 그룹 커뮤니티에도 함께 보입니다. 홈의 그룹 이름 옆 말풍선 버튼으로도 이동할 수 있습니다." },
    { sel: ["#navManage"], t: "추적 계정 관리", d: "추적 중인 계정을 선택해 가져올 기간·그룹을 정하거나, 숨기거나 제거하는 화면입니다. 그룹 이름을 클릭하면 그 그룹의 계정을 한꺼번에 선택합니다. 숨긴 그룹은 홈에 보이지 않고 글도 모으지 않습니다. 계정 추가는 위쪽의 계정 찾기에서 할 수 있습니다." },
    { sel: ["#themeSwitch"], pad: 6, t: "화이트/다크 모드", d: "처음에는 기기 설정을 따릅니다. 클릭하여 밝은 화면(해)과 어두운 화면(달)을 고정하고, 우클릭(모바일·태블릿은 길게 누르기)하면 기기 설정(테두리만 있는 원 안에 해/달)을 따릅니다." },
    { sel: ["#connAcct"], t: "계정 메뉴", d: "계정 관리(비밀번호 변경·계정 삭제), 사용 설명 다시 보기(지금 보고 계신 이 안내), 수집한 글 모두 삭제, 로그아웃이 가능합니다." },
  ];
  const NEW_KEY = "snsTourNew";
  let list = [], idx = 0;
  const vis = (e) => { if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== "hidden" ? r : null; };
  const rectOf = (st) => {
    if (!st.sel) return null;
    const rs = st.sel.map((s) => vis(document.querySelector(s))).filter(Boolean);
    if (!rs.length) return undefined; // 대상이 안 보이면 건너뜀
    const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top)), r2 = Math.max(...rs.map((r) => r.right)), b = Math.max(...rs.map((r) => r.bottom));
    return { left: l, top: t, right: r2, bottom: b, width: r2 - l, height: b - t };
  };
  const radiusPx = (st, r) => { const e = st.sel.map((s) => document.querySelector(s)).find((x) => vis(x)); if (!e) return 0; const v = getComputedStyle(e).borderTopLeftRadius; return v.endsWith("%") ? Math.min(r.width, r.height) * parseFloat(v) / 100 : parseFloat(v) || 0; };
  function show() {
    const st = list[idx], r = rectOf(st), PAD = st.pad || 0, M = 12;
    const vw = window.innerWidth, vh = window.innerHeight;
    // 보이는 단계만 번호 셈
    const live = list.filter((s) => s === st || rectOf(s) !== undefined), pos = live.indexOf(st), last = pos === live.length - 1;
    $q(".tour-step").textContent = pos + 1 + " / " + live.length;
    $q(".tour-title").textContent = st.t; $q(".tour-text").textContent = st.d;
    $q("#tourPrev").disabled = pos === 0;
    $q("#tourNext").textContent = last ? "완료" : "다음";
    $q("#tourSkip").hidden = last;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    if (!r) {
      hole.classList.add("none"); hole.style.clipPath = "none"; tip.dataset.side = "";
      tip.style.left = Math.max(M, (vw - tw) / 2) + "px"; tip.style.top = Math.max(M, (vh - th) / 2) + "px"; return;
    }
    hole.classList.remove("none");
    const rad = radiusPx(st, r) + PAD, x0 = r.left - PAD, y0 = r.top - PAD, w0 = r.width + 2 * PAD, h0 = r.height + 2 * PAD;
    const k = Math.min(rad, w0 / 2, h0 / 2), x1 = x0 + w0, y1 = y0 + h0;
    hole.style.clipPath = `path(evenodd, "M0 0H${vw}V${vh}H0Z M${x0 + k} ${y0}H${x1 - k}A${k} ${k} 0 0 1 ${x1} ${y0 + k}V${y1 - k}A${k} ${k} 0 0 1 ${x1 - k} ${y1}H${x0 + k}A${k} ${k} 0 0 1 ${x0} ${y1 - k}V${y0 + k}A${k} ${k} 0 0 1 ${x0 + k} ${y0}Z")`;
    // 말풍선 위치: 오른쪽 → 왼쪽 → 아래 → 위
    const gap = 16, cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const opts = [
      ["right", r.right + PAD + gap, cy - th / 2, vw - (r.right + PAD + gap) >= tw + M],
      ["left", r.left - PAD - gap - tw, cy - th / 2, r.left - PAD - gap - tw >= M],
      ["bottom", cx - tw / 2, r.bottom + PAD + gap, vh - (r.bottom + PAD + gap) >= th + M],
      ["top", cx - tw / 2, r.top - PAD - gap - th, r.top - PAD - gap - th >= M],
    ];
    let pick = opts.find((o) => o[3]);
    if (!pick) pick = ["bottom", cx - tw / 2, vh - th - M, true];
    const x = Math.min(vw - tw - M, Math.max(M, pick[1])), y = Math.min(vh - th - M, Math.max(M, pick[2]));
    tip.dataset.side = pick[0];
    tip.style.left = x + "px"; tip.style.top = y + "px";
    tip.style.setProperty("--ax", Math.min(tw - 20, Math.max(20, cx - x)) + "px");
    tip.style.setProperty("--ay", Math.min(th - 20, Math.max(20, cy - y)) + "px");
  }
  const step = (d) => {
    let n = idx + d;
    while (n >= 0 && n < list.length && rectOf(list[n]) === undefined) n += d;
    if (n < 0) return;
    if (n >= list.length) return close();
    idx = n; show();
  };
  function open() {
    list = STEPS.filter((s) => rectOf(s) !== undefined);
    idx = 0; root.hidden = false; show(); $q("#tourNext").focus();
  }
  function close() { root.hidden = true; }
  btn.addEventListener("click", open);
  $q("#tourNext").addEventListener("click", () => step(1));
  $q("#tourPrev").addEventListener("click", () => step(-1));
  $q("#tourSkip").addEventListener("click", close);
  root.addEventListener("click", (e) => { if (e.target === root || e.target === hole) { } });
  document.addEventListener("keydown", (e) => {
    if (root.hidden) return;
    if (e.key === "Escape") close(); else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); step(1); } else if (e.key === "ArrowLeft") step(-1);
  });
  window.addEventListener("resize", () => { if (!root.hidden) show(); });
  // 가입 직후 한 번만 자동으로
  let fresh = false;
  try { const n = localStorage.getItem(NEW_KEY); fresh = !!n && n === localStorage.getItem("snsUid"); } catch (e) {}
  const au = document.getElementById("acctUser");
  const maybe = () => {
    if (!fresh || !au || au.hidden) return;
    fresh = false;
    try { localStorage.removeItem(NEW_KEY); } catch (e) {}
    setTimeout(open, 700);
  };
  if (au) { new MutationObserver(maybe).observe(au, { attributes: true, attributeFilter: ["hidden"] }); setTimeout(maybe, 600); }
})();

/* ---------- 단축키 '/': 검색창으로 ---------- */
(() => {
  const typing = (n) => !!n && (n.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName || ""));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return;
    if (typing(e.target) || typing(document.activeElement)) return;
    const q = $("q"), au = $("acctUser");
    if (!q || !au || au.hidden) return;
    if (document.querySelector(".modal-back:not([hidden])") || !$("setPanel").hidden || !$("tour").hidden) return;
    e.preventDefault();
    if (!$("viewer").hidden) closeViewer();
    q.focus();
    q.select();
  });
})();

/* ---------- 가로 스크롤바 (#hbar): 그룹 줄·카드 줄 ---------- */
(() => {
  const SEL = ".row-cards, .storybar";
  const bar = el("div", { id: "hbar", "aria-hidden": "true" }, [el("i")]);
  const thumb = bar.firstChild;
  document.body.appendChild(bar);
  let cur = null, want = false, overRow = false, overBar = false, drag = null, hideT = 0, goneT = 0;
  const scrollable = (r) => r && r.isConnected && r.offsetParent !== null && r.scrollWidth > r.clientWidth + 1;
  const place = (reveal) => {
    if (!scrollable(cur)) { bar.classList.remove("on"); return; }
    const wrap = cur.closest(".storywrap") || (cur.closest("#grid") && cur.closest("#grid").querySelector(":scope > .storywrap"));
    const folded = typeof islandFolded === "function" && islandFolded(wrap);
    if (folded && cur.classList.contains("storybar")) { bar.classList.remove("on"); return; }
    const rc = cur.getBoundingClientRect();
    // 그룹 줄은 안쪽 아래, 카드 줄은 줄 바로 아래
    const inside = cur.classList.contains("storybar");
    const left = rc.left + (inside ? 14 : 0), width = rc.width - (inside ? 28 : 0);
    const top = inside ? rc.bottom - 11 : rc.bottom - 1;
    // 글 영역 밖으로 나가면 숨김
    if (!inside) {
      const g = cur.closest("#grid"), gr = g ? g.getBoundingClientRect() : null;
      const sb = wrap && wrap.offsetParent !== null ? wrap.getBoundingClientRect() : null;
      const clipTop = Math.max(gr ? gr.top : 0, sb ? (folded ? sb.top + 42 : sb.bottom) : 0);
      if (top < clipTop || (gr && top + 10 > gr.bottom)) { bar.classList.remove("on"); return; }
    }
    bar.style.left = left + "px"; bar.style.width = width + "px";
    bar.style.top = top + "px";
    const tw = Math.max(36, width * cur.clientWidth / cur.scrollWidth);
    const mx = cur.scrollWidth - cur.clientWidth;
    thumb.style.width = tw + "px";
    thumb.style.transform = "translateX(" + ((width - tw) * (mx > 0 ? cur.scrollLeft / mx : 0)) + "px)";
    if (reveal) bar.classList.add("on");
  };
  const update = () => place(want);
  // 숨기는 동안에도 대상 줄을 따라감
  const hideLater = (ms) => {
    clearTimeout(hideT);
    hideT = setTimeout(() => {
      if (overRow || overBar || drag) return;
      want = false; bar.classList.remove("on");
      clearTimeout(goneT); goneT = setTimeout(() => { if (!bar.classList.contains("on")) cur = null; }, 300);
    }, ms);
  };
  const show = (r) => { if (!scrollable(r)) return; cur = r; want = true; clearTimeout(hideT); clearTimeout(goneT); place(true); };
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const r = e.target.closest ? e.target.closest(SEL) : null;
    if (e.target.closest && e.target.closest("#hbar")) return;
    if (r) { overRow = true; show(r); } else if (overRow) { overRow = false; hideLater(700); }
  });
  document.addEventListener("pointerout", (e) => {
    if (e.pointerType === "touch" || !cur) return;
    const to = e.relatedTarget;
    if (!to || !(cur.contains(to) || bar.contains(to))) { overRow = false; hideLater(700); }
  });
  document.addEventListener("scroll", (e) => {
    const t = e.target;
    if (t && t.matches && t.matches(SEL)) { show(t); if (!overRow && !overBar) hideLater(900); }
    else if (cur) update();
  }, true);
  window.addEventListener("resize", () => { if (cur) update(); });
  bar.addEventListener("pointerenter", () => { overBar = true; clearTimeout(hideT); });
  bar.addEventListener("pointerleave", () => { overBar = false; hideLater(700); });
  // 손잡이 끌기
  thumb.addEventListener("pointerdown", (e) => {
    if (!cur) return;
    e.preventDefault(); e.stopPropagation();
    drag = { x: e.clientX, left: cur.scrollLeft, r: cur };
    bar.classList.add("drag");
    try { thumb.setPointerCapture(e.pointerId); } catch (er) { /* 무시 */ }
  });
  thumb.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const r = drag.r, w = bar.clientWidth, tw = thumb.offsetWidth;
    const mx = r.scrollWidth - r.clientWidth;
    if (w - tw > 0) r.scrollLeft = drag.left + (e.clientX - drag.x) * mx / (w - tw);
  });
  const endDrag = () => { if (!drag) return; drag = null; bar.classList.remove("drag"); if (!overBar && !overRow) hideLater(700); };
  thumb.addEventListener("pointerup", endDrag);
  thumb.addEventListener("pointercancel", endDrag);
  thumb.addEventListener("lostpointercapture", endDrag);
  // 바탕 누르면 한 화면씩
  bar.addEventListener("pointerdown", (e) => {
    if (e.target !== bar || !cur) return;
    e.preventDefault();
    const tr = thumb.getBoundingClientRect();
    cur.scrollBy({ left: (e.clientX < tr.left ? -1 : 1) * cur.clientWidth * 0.9, behavior: "smooth" });
  });
  // 막대 위 휠은 옆으로
  bar.addEventListener("wheel", (e) => {
    if (!cur) return;
    e.preventDefault(); e.stopPropagation();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    cur.scrollBy({ left: (e.deltaMode === 1 ? d * 40 : d) * 2, behavior: "auto" });
  }, { passive: false });
})();

/* 왼쪽 메뉴 말풍선: 마우스를 올리면 메뉴 이름(data-tip)을 버튼 오른쪽에 */
(() => {
  const tip = document.createElement("div");
  tip.className = "railtip"; tip.hidden = true; tip.setAttribute("aria-hidden", "true");
  document.body.append(tip);
  const hide = () => { tip.hidden = true; };
  const show = (b) => {
    tip.textContent = b.dataset.tip; tip.hidden = false;
    const r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    let x = r.right + 12, y = r.top + (r.height - h) / 2;
    // 오른쪽에 자리가 없으면(좁은 화면의 가로 메뉴) 아래, 아래도 없으면 위
    if (x + w > innerWidth - 8) {
      x = Math.max(8, Math.min(r.left + (r.width - w) / 2, innerWidth - w - 8));
      y = r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8;
    }
    tip.style.left = Math.round(x) + "px"; tip.style.top = Math.round(y) + "px";
  };
  document.querySelectorAll("header [data-tip]").forEach((b) => {
    b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") show(b); });   // 터치는 안 띄움
    b.addEventListener("pointerleave", hide);
    b.addEventListener("focus", () => { if (b.matches(":focus-visible")) show(b); });   // 키보드로 옮겨 왔을 때
    b.addEventListener("blur", hide);
    b.addEventListener("click", hide);
  });
  addEventListener("resize", hide);
})();
