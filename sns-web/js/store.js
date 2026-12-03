/* ---------- 서버에서 글·추적 계정 읽기 ---------- */
// 상태는 call("get"), 본 글 기록만 /api/sync
async function sapi(action, extra, opts) {
  const used = sess;
  const r = await apiPost("/api/sync", Object.assign({ action, session: used }, extra || {}), null, opts);
  if (r.status === 401) throw sessionLost(used);
  let j;
  try { j = await r.json(); } catch (e) { throw new Error("서버 응답을 읽지 못했습니다."); }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  return j;
}

let prevRunning = false;
const removedIds = new Set(); // 방금 지운 계정 (서버가 옛 목록을 줘도 안 나타나게)
let lastDataSig = "", lastStatusSig = "", lastLoginSig = "";
let lastGetVer = "", serverItems = []; // 글 목록 버전 (같으면 서버가 목록을 안 보냄)
// 상태 읽기가 겹치지 않게 (읽는 중이면 끝난 뒤 한 번만 더)
let refreshP = null, refreshAgain = false;
function refresh() {
  if (refreshP) { refreshAgain = true; return refreshP; }
  refreshP = (async () => {
    try { do { refreshAgain = false; await refreshOnce(); } while (refreshAgain); }
    finally { refreshP = null; refreshAgain = false; }
  })();
  return refreshP;
}
async function refreshOnce() {
  const d = await call("get", { ver: lastGetVer });
  if (!d.same) { serverItems = Object.values(d.items || {}); lastGetVer = d.ver || ""; }
  settings = d.settings || {};
  if (Date.now() >= trackedHold) {
    const srv = Array.isArray(d.tracked) ? d.tracked : [];
    removedIds.forEach((id) => { if (!srv.some((t) => t.id === id)) removedIds.delete(id); });
    tracked = srv.filter((t) => !removedIds.has(t.id));
    groupList = Array.isArray(d.groups) ? d.groups : [];   // 그룹 (groups.py)
    migrateGroupKeys();
    if (tracked.length !== srv.length) call("set", { tracked, groups: groupList }).catch(() => {}); // 서버에 남은 지운 계정 다시 지움
  }
  items = serverItems;
  winDays = [7, 14, 30, 60].includes(d.windowDays) ? d.windowDays : 30;
  periodDays = winDays;
  checkStatus = d.status || {};
  loginState = d.loginState || {};
  nextAuto = Number(d.nextAuto) || 0;
  // 다른 곳에서 본 글 기록을 비웠으면 맞춤
  if (Number(d.seenReset) > seenReset) pullSeen();
  if (!connected) {
    setConn(true); lastDataSig = ""; lastStatusSig = ""; lastLoginSig = "";
    if (Date.now() - lastSeenPull > 60000) pullSeen();
    applyRoute();                                       // 주소대로 화면 열기 (bridge.js)
  }
  if (typeof cmBadges === "function") cmBadges(d.cm);   // 커뮤니티 배지
  // 수집이 끝나면 프로필 사진도 갱신
  { const nowRun = !!(checkStatus && checkStatus.running); if (prevRunning && !nowRun) setTimeout(() => refreshPics().catch(() => {}), 1500); prevRunning = nowRun; }
  // 처음 열 때 테스트 계정 로그인 상태가 오래됐으면 재확인 요청
  if (!loginAsked) {
    loginAsked = true;
    // 처음이거나 오래된 계정만 (로그아웃 확인된 것은 2시간에 한 번)
    const stale = ["x", "instagram", "x-search", "instagram-search"].filter((p) => !loginState[p] || Date.now() - (loginState[p].at || 0) > (loginState[p].loggedIn === false ? 120 : 30) * 60000);
    if (stale.length) call("checkLogin", { platforms: stale }).catch(() => {});
  }
  // 바뀐 부분만 다시 그림
  let mx = 0;
  for (const it of items) if (it.collectedAt > mx) mx = it.collectedAt;
  const dataSig = items.length + ":" + mx + ":" + lastGetVer + ":" + JSON.stringify([tracked, groupList, settings, winDays]);
  const statusSig = JSON.stringify(checkStatus);
  const loginSig = JSON.stringify([loginState, settings]);
  // 수집 중에는 목록을 다시 그리지 않음 (추적 계정 변경은 바로 반영)
  const updating = !!(checkStatus && checkStatus.running) && firstDrawn;
  const trackSig = JSON.stringify([tracked, groupList, settings, winDays]);
  if (dataSig !== lastDataSig && (!updating || trackSig !== lastTrackSig)) { lastDataSig = dataSig; lastTrackSig = trackSig; lastStatusSig = statusSig; firstDrawn = true; keepView(renderAll); }
  else if (statusSig !== lastStatusSig) { lastStatusSig = statusSig; renderTracked(); }
  if (loginSig !== lastLoginSig) { lastLoginSig = loginSig; renderLogin(); }
  renderWork();
  // 수집 중에도 그룹 줄 새 글 점은 갱신
  if (typeof renderStories === "function") renderStories();
  // 사진 없는 계정은 서버 사진 받기 (한 번만)
  if (tracked.some((t) => !picMap[t.id] && !avAsked.has(t.id))) fetchAvatars().catch(() => {});
}
let firstDrawn = false, lastTrackSig = "";
// 자동 수집은 서버가 30분마다
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  // 화면으로 돌아오면 바로 읽기
  if (connected) refresh().catch(() => {});
});

// 상태 다시 읽기: 수집 중 3초, 평소 30초, 끊김 10초 (화면을 안 볼 때는 쉼)
let pollGen = 0;
function startPolling() {
  const gen = ++pollGen;
  clearTimeout(polling);
  const tick = () => {
    if (gen !== pollGen) return;
    const busy = !!(checkStatus && checkStatus.running);
    polling = setTimeout(async () => {
      if (gen !== pollGen || !sess) return;
      if (document.visibilityState === "visible" || !connected) {
        try { await refresh(); } catch (e) { if (e && e.authLost) return; if (connected) setConn(false); }
      }
      tick();
    }, !connected ? 10000 : busy ? 3000 : 30000);
  };
  tick();
}
async function connect(fromForm) {
  const err = $("acctMsg");
  if (fromForm) err.hidden = true;
  try {
    await refresh();
    setConn(true);
  } catch (e) {
    if (e && e.authLost) return;
    setConn(false);
    if (fromForm) { err.textContent = e.message; err.hidden = false; }
  }
  if (sess) startPolling(); // 서버가 꺼져 있었으면 켜질 때까지 계속 확인
}


/* 다시 그려도 보던 자리 유지 */
function viewKey(sec, seen) {
  const h = sec.querySelector(".sec-head h3, .sec-head h4");
  const base = h ? h.textContent.trim() : "";
  seen[base] = (seen[base] || 0) + 1;
  return base + "#" + seen[base];
}
// top: 보이기 시작하는 위치
function firstVisibleCard(box, horizontal, top) {
  const rb = box.getBoundingClientRect();
  for (const c of box.children) {
    if (!c._item) continue;
    const r = c.getBoundingClientRect();
    if (horizontal ? r.right > rb.left + 1 : r.bottom > (top || 0) + 1) return { id: c._item.id, off: horizontal ? r.left - rb.left : r.top };
  }
  return null;
}
function keepView(draw) {
  const grid = document.getElementById("grid");
  const y = window.scrollY, gy = grid.scrollTop, rows = {}, cnt = {};
  const vtop = grid.scrollHeight > grid.clientHeight + 1 ? Math.max(0, grid.getBoundingClientRect().top) : 0;
  let vert = null, secAnchor = null;
  try {
    grid.querySelectorAll(".sec").forEach((sec) => {
      const key = viewKey(sec, cnt);
      // 화면에 걸친 첫 줄 기준
      if (!secAnchor) { const r = sec.getBoundingClientRect(); if (r.bottom > vtop + 1) secAnchor = { key, top: r.top }; }
      const row = sec.querySelector(".row-cards");
      if (row) rows[key] = { left: row.scrollLeft, a: firstVisibleCard(row, true) };
    });
    const cards = grid.matches(".cards") ? grid : grid.querySelector(".cards");
    if (cards) vert = firstVisibleCard(cards, false, vtop);
  } catch (e) { /* 위치를 못 읽으면 그냥 다시 그립니다 */ }
  draw();
  // 배치가 늦게 바뀌어도 한 번 더 맞춤
  const restore = (first) => {
    try {
      const cnt2 = {};
      grid.querySelectorAll(".sec").forEach((sec) => {
        const row = sec.querySelector(".row-cards"), st = row && rows[viewKey(sec, cnt2)];
        if (!row || !st) return;
        const c = st.a && Array.from(row.children).find((n) => n._item && n._item.id === st.a.id);
        row.scrollLeft = c ? Math.max(0, c.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft - st.a.off) : st.left;
      });
      if (first) { window.scrollTo(0, y); grid.scrollTop = gy; }
      const nudge = (dy) => { if (Math.abs(dy) < 1) return; if (grid.scrollHeight > grid.clientHeight + 1) grid.scrollTop += dy; else window.scrollBy(0, dy); };
      const cards = grid.matches(".cards") ? grid : grid.querySelector(".cards");
      const c = vert && cards && Array.from(cards.children).find((n) => n._item && n._item.id === vert.id);
      if (c) nudge(c.getBoundingClientRect().top - vert.off);
      else if (secAnchor) {
        const cnt3 = {};
        for (const sec of grid.querySelectorAll(".sec")) {
          if (viewKey(sec, cnt3) === secAnchor.key) { nudge(sec.getBoundingClientRect().top - secAnchor.top); break; }
        }
      }
    } catch (e) { /* 무시 */ }
  };
  restore(true);
  requestAnimationFrame(() => restore(false));
  setTimeout(() => restore(false), 150);
}

/* ---------- 본 글 기록 동기화 (합집합) ---------- */
const seenQueue = new Set();
let seenTimer = 0, lastSeenPull = 0;
function queueSeen(id) {
  if (!sess) return;
  seenQueue.add(id);
  clearTimeout(seenTimer);
  seenTimer = setTimeout(flushSeen, 8000);
}
// 보내는 중인 기록
let seenFlushP = null;
function flushSeen(opts) {
  const p = flushSeenNow(opts);
  seenFlushP = p;
  p.finally(() => { if (seenFlushP === p) seenFlushP = null; });
  return p;
}
async function flushSeenNow(opts) {
  if (!sess || !seenQueue.size) return;
  const add = Array.from(seenQueue).slice(0, 500);
  try {
    const j = await sapi("putSeen", { add, base: seenReset }, opts);
    add.forEach((id) => seenQueue.delete(id));
    // 서버가 기록을 비웠으면 이 기기 기록도 버림
    if (j.reset && applySeenReset(j.reset) && typeof renderList === "function") renderList();
  } catch (e) { /* 다음 기회에 다시 보냅니다 */ }
  if (seenQueue.size) { clearTimeout(seenTimer); seenTimer = setTimeout(flushSeen, 8000); }
}
async function pullSeen() {
  if (!sess) return;
  lastSeenPull = Date.now();
  try {
    const j = await sapi("getSeen");
    const ids = j.ids || [];
    const server = new Set(ids);
    // 비운 뒤 처음 맞추는 기기: 이 기기 기록 버림
    if (j.reset && applySeenReset(j.reset) && typeof renderList === "function") renderList();
    let added = false;
    for (const id of ids) if (!seen.has(id)) { seen.add(id); added = true; }
    if (added) {
      saveSeen();
      document.querySelectorAll("#grid .card").forEach((c) => { if (c._item && seen.has(c._item.id)) c.classList.add("seen"); });
      if (typeof renderStories === "function") renderStories();
    }
    // 이 기기에만 있던 기록은 올림
    Array.from(seen).slice(-2000).forEach((id) => { if (!server.has(id)) seenQueue.add(id); });
    if (seenQueue.size) { clearTimeout(seenTimer); seenTimer = setTimeout(flushSeen, 3000); }
  } catch (e) { /* 무시 */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && sess && Date.now() - lastSeenPull > 60000) pullSeen();
  // 화면을 떠날 때 남은 기록 보냄
  if (document.visibilityState === "hidden" && seenQueue.size) { clearTimeout(seenTimer); flushSeen({ keepalive: true }); }
});
