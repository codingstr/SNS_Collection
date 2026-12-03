/* ---------- 추적 계정 관리 화면 ----------
머리줄 → 고른 계정 막대 → 전체 계정 → 그룹 카드(공지 그룹 맨 앞, '그룹 없는 계정' 맨 뒤).
고르기는 계정 단위(selKeys), 숨김은 그룹마다 따로. */

const accName = (t) => (t.kind === "feed" ? FEED[t.platform] : t.handle ? "@" + t.handle : t.channelId || t.resolveUrl || "");
const daysText = (d) => ({ 7: "1주", 14: "2주", 30: "1개월", 60: "2개월" })[d] || "기본";
const ICONS = {
  rename: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  shown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  hidden: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  // 일부만 숨김: 사선 대신 가로줄
  part: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M3 12h18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  fav: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  faved: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  ungroup: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  fold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
function iconBtn(kind, label, key, fn) {
  const b = el("button", { type: "button", class: "mg-ib mg-ib-" + kind, "aria-label": label, title: label });
  b.innerHTML = ICONS[kind];
  b.dataset.k = key;
  b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
  return b;
}

function needPick() {
  const b = $("mgBar");
  b.classList.add("need"); setTimeout(() => b.classList.remove("need"), 900);
  toast("먼저 계정을 고르세요. 계정이나 그룹 이름을 누르면 골라집니다.", "error");
}

/* ----- 고르기 (계정 ID 단위) ----- */
const ALL_SCOPE = "*";
const SOLO_SCOPE = "";
const SOLO_CARD = "_solo";
const isSel = (id) => selKeys.includes(id);
// 모두 골라져 있으면 풀고, 아니면 모두 고름
function toggleIds(ids) {
  if (ids.length && ids.every(isSel)) selKeys = selKeys.filter((id) => !ids.includes(id));
  else selKeys = selKeys.concat(ids.filter((id) => !isSel(id)));
  renderTracked();
}
// 고른 계정의 숨김 자리들 [{gid, id}]
function selSpots() {
  return selKeys.filter((id) => !NOTICE_IDS.has(id)).flatMap((id) => {   // 공지 계정 제외
    const gs = grpsOf({ id }).filter((g) => g.id !== NOTICE_GID);
    return gs.length ? gs.map((g) => ({ gid: g.id, id })) : [{ gid: SOLO_SCOPE, id }];
  });
}

/* ----- 바꾸기: 새 배열로 바꾸고 저장(실패하면 되돌림) ----- */
// 숨김 값 만들기. off: 유튜브에서 끈 종류
function withFlags(m, hide, off) {
  const c = { ...m };
  delete c.hidden; delete c.ytOff;
  if (hide || (off && off.length >= 3)) c.hidden = true;
  else if (off && off.length) c.ytOff = off;
  return c;
}
const spotFlags = (gid, id) => (gid ? memOf(grpOf(gid), id) : (trackedOf(id) || {}).solo) || {};
// 그룹이 바뀔 때 계정의 solo 맞추기
function soloFix(nextG, baseT) {
  const before = new Map(), after = new Set();
  groupList.forEach((g) => { if (g.id !== NOTICE_GID) g.members.forEach((m) => { if (!before.has(m.id)) before.set(m.id, m); }); });
  nextG.forEach((g) => g.members.forEach((m) => after.add(m.id)));
  return baseT.map((t) => {
    if (isNotice(t)) return t;
    if (after.has(t.id)) { if (!t.solo) return t; const c = { ...t }; delete c.solo; return c; }
    const m = before.get(t.id);
    if (!m) return t;
    const c = { ...t }, f = withFlags({}, m.hidden, m.ytOff);
    if (f.hidden || f.ytOff) c.solo = f; else delete c.solo;
    return c;
  });
}
// 화면에 바로 반영하고 저장
async function commit(nextG, nextT, okMsg) {
  const beforeT = tracked, beforeG = groupList;
  if (nextG) { nextG = nextG.filter((g) => g.id === NOTICE_GID || g.members.length); nextT = soloFix(nextG, nextT || tracked); }
  const hidBefore = new Set((peopleMap(), _hiddenVias));
  if (nextT) tracked = nextT;
  if (nextG) groupList = nextG;
  renderTracked(); renderList();
  try {
    await saveTracked();
    peopleMap();
    const shown = [...hidBefore].filter((id) => !_hiddenVias.has(id) && tracked.some((t) => t.id === id));
    if (okMsg) toast(typeof okMsg === "function" ? okMsg(shown) : okMsg + (shown.length ? " · 다시 보이게 된 계정의 글을 모으는 중입니다." : ""));
    for (const id of shown) await call("checkNow", { only: id }).catch(() => {});   // 숨긴 동안 못 모은 글 바로 모음
    return true;
  } catch (e) { tracked = beforeT; groupList = beforeG; renderTracked(); renderList(); showErr(e); return false; }
}
// spots 자리마다 숨김 값 바꾸기
function flagsChange(spots, fn) {
  const byG = new Map();
  spots.forEach((s) => { if (!byG.has(s.gid)) byG.set(s.gid, new Set()); byG.get(s.gid).add(s.id); });
  const nextG = groupList.map((g) => (byG.has(g.id) ? { ...g, members: g.members.map((m) => (byG.get(g.id).has(m.id) ? { id: m.id, ...fn(m) } : m)) } : g));
  const solo = byG.get("") || new Set();
  const nextT = tracked.map((t) => (solo.has(t.id) ? (() => { const c = { ...t }, f = fn(t.solo || {}); if (f.hidden || f.ytOff) c.solo = f; else delete c.solo; return c; })() : t));
  return [nextG, nextT];
}
async function setSpotsHidden(spots, hide, msg) {
  if (!spots.length) return false;
  const [g, t] = flagsChange(spots, () => withFlags({}, hide));
  return commit(g, t, msg);
}

// 즐겨찾기 버튼 (그룹 키 단위)
function favBtn(key, label) {
  const on = favs.has(key);
  return iconBtn(on ? "faved" : "fav", label + " 즐겨찾기 " + (on ? "해제" : "추가"), "f:" + key, () => { toggleFav(key); renderTracked(); });
}
// hidden / part / shown
function spotState(gid, t) { const f = spotFlags(gid, t.id); return f.hidden ? "hidden" : f.ytOff && f.ytOff.length ? "part" : "shown"; }
// 전체 계정에서의 상태 (다르면 part)
function allState(t) {
  const gs = grpsOf(t).filter((g) => g.id !== NOTICE_GID);
  const st = gs.length ? gs.map((g) => spotState(g.id, t)) : [spotState("", t)];
  return st.every((s) => s === st[0]) ? st[0] : "part";
}
// 계정 눈 버튼
function eyeBtn(t, scope) {
  const name = accName(t), everywhere = scope === ALL_SCOPE;
  const st = everywhere ? allState(t) : spotState(scope, t);
  const g = everywhere ? null : grpOf(scope), where = g ? "‘" + g.name + "’ 그룹에서 " : grpsOf(t).length ? "모든 그룹에서 " : "";
  if (t.platform === "youtube") return iconBtn(st, name + " 유튜브 숨김 설정" + (g ? "(‘" + g.name + "’ 그룹)" : ""), "ey" + scope + ":" + t.id, () => ytHideBox(t, scope));
  return iconBtn(st === "part" ? "part" : st, name + (st === "hidden" ? " " + where + "다시 보이게 하기" : " " + where + "숨기기"), "ea" + scope + ":" + t.id,
    () => setSpotsHidden(spotsFor(t, scope), st !== "hidden", name + " 계정을 " + where + (st !== "hidden" ? "숨겼습니다." : "다시 보이게 했습니다.")));
}
function spotsFor(t, scope) {
  if (scope !== ALL_SCOPE) return [{ gid: scope, id: t.id }];
  const gs = grpsOf(t).filter((g) => g.id !== NOTICE_GID);
  return gs.length ? gs.map((g) => ({ gid: g.id, id: t.id })) : [{ gid: "", id: t.id }];
}
// 계정 칩. scope: 그룹 ID / SOLO_SCOPE / ALL_SCOPE
function accChip(t, scope) {
  const all = scope === ALL_SCOPE, key = scope + "|" + t.id, on = isSel(t.id), notice = isNotice(t);
  const st = notice ? (noticeConf().mode === "off" ? "hidden" : "shown") : all ? allState(t) : spotState(scope, t);
  const off = st === "hidden", g = all ? null : grpOf(scope);
  // 공지 계정은 고를 수 없음
  const b = el(notice ? "span" : "button", {
    ...(notice ? { role: "img" } : { type: "button", "aria-pressed": String(on) }), class: "mg-acc" + (on ? " sel" : "") + (off ? " off" : "") + (notice ? " nosel" : ""),
    "aria-label": PLATFORM[t.platform] + " " + accName(t) + (notice ? "" : ", 가져올 기간 " + daysText(t.days)) + (off ? ", 숨김" : st === "part" ? ", 일부 숨김" : ""),
  }, [el("span", { class: "mg-pi" }, [pIcon(t.platform)]), el("span", { class: "mg-an", text: accName(t) }), ...(notice ? [] : [el("span", { class: "mg-ad", text: daysText(t.days) })])]);
  b.dataset.k = "a:" + key;
  if (!notice) b.addEventListener("click", () => toggleIds([t.id]));
  const name = accName(t), tools = [];
  if (!notice) {
    tools.push(eyeBtn(t, scope));
    if (g) tools.push(iconBtn("out", name + " 계정을 ‘" + g.name + "’ 그룹에서 빼기", "x:" + key, () => removeFromGroup(t, g.id)));
    else {
      // 계정 하나 즐겨찾기
      tools.push(favBtn(personKey(t), name));
      tools.push(iconBtn("out", name + " 계정을 추적 목록에서 제거", "d:" + t.id, () => askRemoveOne(t)));
    }
  }
  const wrap = el("span", { class: "mg-accwrap" + (off ? " off" : "") + (notice ? " notice" : "") }, [b, ...tools]);
  if (all) {
    // 전체 계정: 든 그룹을 말풍선으로
    const gs = grpsOf(t);
    const tip = name + "\n" + (gs.length ? "그룹: " + gs.map((x) => x.name + (spotState(x.id, t) === "hidden" ? "(숨김)" : spotState(x.id, t) === "part" ? "(일부 숨김)" : "")).join(", ") : "그룹 없음");
    const show = () => resTip.show(wrap, tip), hide = () => { if (resTip.isFor(wrap)) resTip.hide(); };
    wrap.addEventListener("mouseenter", show); wrap.addEventListener("mouseleave", hide);
    b.addEventListener("focus", show); b.addEventListener("blur", hide);
  }
  return wrap;
}

// 설정 창 공통 (확인·취소·Esc·바깥 누르기)
function settingsBox(cls, title, body, onSave, okText) {
  if (document.querySelector(".modal-back." + cls)) return;
  const prev = document.activeElement;
  const x = el("button", { type: "button", class: "x", text: "×", "aria-label": "닫기" });
  const no = el("button", { type: "button", text: "취소" });
  const ok = el("button", { type: "button", class: "primary", text: okText || "저장" });
  const box = el("div", { class: "modal" }, [x, el("h2", { text: title }), ...body, el("div", { class: "foot" }, [no, ok])]);
  const back = el("div", { class: "modal-back ythide " + cls, role: "dialog", "aria-modal": "true", "aria-label": title }, [box]);
  const close = () => { back.remove(); document.removeEventListener("keydown", onKey, true); if (prev && prev.isConnected && prev.focus) prev.focus({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  x.addEventListener("click", close); no.addEventListener("click", close);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  ok.addEventListener("click", () => { close(); onSave(); });
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  ok.focus();
}
// 유튜브 계정 숨김 설정: 영상·쇼츠·게시물 따로
function ytHideBox(t, scope) {
  const spots = spotsFor(t, scope);
  const f0 = spotFlags(spots[0].gid, t.id);
  const was = new Set(f0.hidden ? ["video", "short", "post"] : f0.ytOff || []);
  const KINDS = [["video", "일반 영상", "채널의 동영상 탭"], ["short", "쇼츠", "세로 짧은 영상"], ["post", "게시물", "커뮤니티 게시물(사진·글·투표)"]];
  const boxes = {};
  const rows = KINDS.map(([k, label, desc]) => {
    const cb = el("input", { type: "checkbox", role: "switch", "aria-label": label + " 보이기" });
    cb.checked = !was.has(k); boxes[k] = cb;
    return el("label", { class: "yh-row" }, [el("span", { class: "yh-t" }, [el("b", { text: label }), el("small", { text: desc })]), cb]);
  });
  const g = scope !== ALL_SCOPE ? grpOf(scope) : null, many = spots.length > 1;
  const where = g ? "‘" + g.name + "’ 그룹에서" : many ? "이 계정이 든 모든 그룹(" + spots.length + "곳)에서" : "";
  const note = el("p", { class: "hint yh-note" });
  const sync = () => {
    const n = KINDS.filter(([k]) => boxes[k].checked).length;
    note.textContent = n ? "켠 종류만 " + (where ? where + " " : "홈에 ") + "보입니다. 다른 그룹에서도 끈 종류는 서버가 모으지 않습니다." : "모두 끄면 " + (where ? where + " " : "") + "이 계정을 숨긴 것과 같습니다.";
  };
  Object.values(boxes).forEach((cb) => cb.addEventListener("change", sync));
  sync();
  const intro = g ? "‘" + g.name + "’ 그룹에서 볼 종류를 고르세요. 다른 그룹에는 영향이 없습니다." : many ? "이 계정이 든 모든 그룹에 똑같이 적용합니다. 그룹마다 다르게 하려면 그룹 카드의 눈 버튼을 쓰세요." : "유튜브 채널에서 볼 종류를 고르세요.";
  settingsBox("yt", accName(t) + " 숨김 설정", [el("p", { class: "hint", text: intro }), el("div", { class: "yh-rows" }, rows), note], () => {
    const off = KINDS.map(([k]) => k).filter((k) => !boxes[k].checked);
    const same = spots.every((s) => { const f = spotFlags(s.gid, t.id), now = f.hidden ? ["video", "short", "post"] : f.ytOff || []; return now.length === off.length && off.every((k) => now.includes(k)); });
    if (same) return;
    const [ng, nt] = flagsChange(spots, () => withFlags({}, false, off));
    const name = accName(t);
    commit(ng, nt, off.length >= 3 ? name + " 계정을 " + (where ? where + " " : "") + "숨겼습니다." : name + ": " + (off.length ? off.map((k) => YT_KIND_LABEL[k]).join("·") + "은(는) " + (where ? where + " " : "") + "숨깁니다." : "모든 종류를 " + (where ? where + " " : "") + "보입니다."));
  });
}
// 공지 그룹 설정 창
const NOTICE_MODES = [["off", "완전 숨김", "홈에 나오지 않고 공지를 모으지도 않습니다."], ["new", "새 공지가 있을 때만 표시", "안 읽은 공지가 있을 때만 홈에 나오고, 다 읽으면 다시 숨겨집니다."], ["always", "상시 표시", "다른 그룹처럼 늘 홈에 나옵니다."]];
function noticeBox() {
  const cur = noticeConf();
  const radios = NOTICE_MODES.map(([k, label, desc]) => {
    const r = el("input", { type: "radio", name: "nmode", value: k, "aria-label": label });
    r.checked = cur.mode === k;
    return el("label", { class: "yh-row" }, [el("span", { class: "yh-t" }, [el("b", { text: label }), el("small", { text: desc })]), r]);
  });
  const top = el("input", { type: "checkbox", role: "switch", "aria-label": "홈 맨 위에 표시" });
  top.checked = cur.top;
  const topRow = el("label", { class: "yh-row" }, [el("span", { class: "yh-t" }, [el("b", { text: "최상단 표시" }), el("small", { text: "홈·위쪽 그룹 줄에서 공지 그룹을 맨 앞에 둡니다." })]), top]);
  settingsBox("nb", "공지 그룹 설정", [el("p", { class: "hint", text: "패치 노트 같은 운영 공지가 올라오는 그룹입니다. 지울 수는 없고, 보이는 방식만 정할 수 있습니다." }), el("div", { class: "yh-rows" }, radios), el("div", { class: "yh-rows" }, [topRow])], () => {
    const r = radios.map((x) => x.querySelector("input")).find((x) => x.checked);
    const mode = r ? r.value : "off", ntop = top.checked;
    if (mode === cur.mode && ntop === cur.top) return;
    // 완전 숨김일 때만 수집 안 함
    const nextG = groupList.map((g) => {
      if (g.id !== NOTICE_GID) return g;
      const c = { ...g, nmode: mode, members: g.members.map((m) => withFlags({ id: m.id }, mode === "off")) };
      if (ntop) c.ntop = true; else delete c.ntop;
      return c;
    });
    commit(nextG, null, "공지 그룹: " + NOTICE_MODES.find((m) => m[0] === mode)[1] + (ntop ? " · 맨 위 표시" : ""));
  });
}
// 그룹 하나에서 빼기 (추적은 계속)
function removeFromGroup(t, gid) {
  if (isNotice(t) || gid === NOTICE_GID) return;
  const g = grpOf(gid);
  if (!g) return;
  commit(groupList.map((x) => (x.id === gid ? { ...x, members: x.members.filter((m) => m.id !== t.id) } : x)), null, accName(t) + " 계정을 ‘" + g.name + "’ 그룹에서 뺐습니다.");
}
// 그룹 ID로 기억해 둔 것 지우기
function forgetGroup(gid) {
  if (favs.has(gid)) { favs.delete(gid); saveFavs(); }
  storySel.delete(gid);
  if (personFocus === gid) { personFocus = ""; personPlat = ""; }
  mgOpen.delete(gid);
}
// 그룹 삭제 (계정은 남김)
async function deleteGroup(gid) {
  const g = grpOf(gid);
  if (!g || gid === NOTICE_GID) return;
  const ok = await confirmBox({ title: "그룹을 삭제할까요?", text: "‘" + g.name + "’ 그룹이 없어지고, 그 안의 계정 " + g.members.length + "개는 추적 목록에 그대로 남습니다(다른 그룹에 든 계정은 그 그룹에 남음).", ok: "그룹 삭제", cls: "danger" });
  if (!ok) return;
  forgetGroup(gid);
  commit(groupList.filter((x) => x.id !== gid), null, "‘" + g.name + "’ 그룹을 삭제했습니다. 계정은 그대로 남아 있습니다.");
}
// 추적 목록에서 제거
async function askRemoveOne(t) {
  if (isNotice(t)) return;
  const ok = await confirmBox({ title: "계정을 제거할까요?", text: PLATFORM[t.platform] + " " + accName(t) + " 계정을 추적 목록에서 지웁니다. 이 계정으로 모은 글도 함께 지워집니다.", ok: "제거", cls: "danger" });
  if (ok) await removeTrackedIds([t.id]);
}

const mgOpen = new Set();
// 접힌 계정 줄의 넘친 수 세기
function fitFolds() {
  document.querySelectorAll("#mgList .mg-fold").forEach((wrap) => {
    const row = wrap.querySelector(".mg-accs"), btn = wrap.querySelector(".mg-more");
    if (!row || !btn) return;
    const kids = [...row.children];
    if (!kids.length) return;
    const open = wrap.classList.contains("open");
    row.style.maxHeight = "";
    const top0 = kids[0].offsetTop, h = kids[0].offsetHeight;
    const over = kids.filter((k) => k.offsetTop > top0 + 2).length;
    if (!open) row.style.maxHeight = h + "px";
    btn.hidden = !over;
    btn.querySelector("span").textContent = open ? "접기" : "+" + over;
    btn.setAttribute("aria-label", open ? "계정 줄 접기" : "계정 " + over + "개 더 보기(펼치기)");
  });
  // 모두 펼치기/접기 버튼
  const folds = [...document.querySelectorAll("#mgList .mg-fold")].filter((w) => { const b = w.querySelector(".mg-more"); return b && !b.hidden; });
  const fa = $("mgFoldAll"), allOpen = folds.length > 0 && folds.every((w) => w.classList.contains("open"));
  fa.hidden = !folds.length;
  fa.dataset.open = allOpen ? "1" : "";
  fa.querySelector("span").textContent = allOpen ? "모두 접기" : "모두 펼치기";
  fa.setAttribute("aria-expanded", String(allOpen));
  stackCards();
}
// 그룹 카드 벽돌 쌓기 (bento.css #mgList)
const MG_GAP = 12;
function stackCards() {
  const list = $("mgList");
  if (!list || list.offsetParent === null) return;
  [...list.children].forEach((c) => {
    const span = "span " + Math.max(1, Math.ceil(c.getBoundingClientRect().height + MG_GAP));
    if (c.style.gridRowEnd !== span) c.style.gridRowEnd = span;
  });
}
$("mgFoldAll").addEventListener("click", () => {
  const open = !$("mgFoldAll").dataset.open;
  document.querySelectorAll("#mgList .mg-fold").forEach((w) => {
    const b = w.querySelector(".mg-more"), gid = b && b.dataset.k.slice(2);
    if (!gid || b.hidden) return;
    w.classList.toggle("open", open);
    if (open) mgOpen.add(gid); else mgOpen.delete(gid);
  });
  fitFolds();
});
if (window.ResizeObserver) { const ro = new ResizeObserver(() => fitFolds()); const ml = $("mgList"); if (ml) ro.observe(ml); }

// 한 줄로 접고 +N으로 펼침
function foldRow(key, chips) {
  const row = el("div", { class: "mg-accs" }, chips);
  const more = el("button", { type: "button", class: "mg-more", hidden: "" }, [el("span", { text: "" })]);
  more.insertAdjacentHTML("beforeend", ICONS.fold);
  more.dataset.k = "o:" + key;
  const fold = el("div", { class: "mg-fold" + (mgOpen.has(key) ? " open" : "") }, [row, more]);
  more.addEventListener("click", (e) => { e.stopPropagation(); fold.classList.toggle("open"); if (fold.classList.contains("open")) mgOpen.add(key); else mgOpen.delete(key); fitFolds(); });
  return fold;
}
// 카드 머리: 누르면 카드 계정 모두 고르기/풀기
function selHead(ids, name, face, meta, key, label) {
  const nSel = ids.filter(isSel).length, all = ids.length > 0 && nSel === ids.length;
  const sel = el("button", { type: "button", class: "mg-gsel", "aria-pressed": String(all), "aria-label": label + " " + ids.length + "개 " + (all ? "모두 풀기" : "모두 고르기") }, [
    el("span", { class: "mg-check" + (all ? " on" : nSel ? " part" : ""), "aria-hidden": "true" }),
    face,
    el("span", { class: "mg-gtext" }, [el("span", { class: "mg-gname", text: name }), el("span", { class: "mg-gmeta", text: meta })]),
  ]);
  sel.dataset.k = key;
  sel.addEventListener("click", () => toggleIds(ids));
  return [sel, nSel];
}

function groupCard(p) {
  const accs = personAccounts(p, true), gid = p.gid, name = p.group, notice = p.notice;
  const nOff = p.hidden ? 0 : accs.filter((t) => spotState(gid, t) === "hidden").length;
  const nc = notice ? noticeConf() : null;
  const meta = notice ? "공지 · " + NOTICE_MODES.find((m) => m[0] === nc.mode)[1] + (nc.top ? " · 맨 위" : "")
    : (p.hidden ? "숨김 · " : "") + "계정 " + accs.length + (nOff ? " · 숨김 " + nOff : "");
  const face = picFace(facePick(accs), name, "pface");
  let sel, nSel = 0;
  if (notice) {
    // 공지 그룹: 동그라미 자리만 비움
    sel = el("div", { class: "mg-gsel nosel" }, [el("span", { class: "mg-check none", "aria-hidden": "true" }), face,
      el("span", { class: "mg-gtext" }, [el("span", { class: "mg-gname", text: name }), el("span", { class: "mg-gmeta", text: meta })])]);
    sel.dataset.k = "g:" + gid;
  } else [sel, nSel] = selHead(accs.map((t) => t.id), name, face, meta, "g:" + gid, "‘" + name + "’ 그룹의 계정");
  const head = el("div", { class: "mg-ghead" }, [sel]);
  head.appendChild(favBtn(gid, "‘" + name + "’"));
  if (notice) {
    // 공지 그룹은 이름 바꾸기·삭제 없음
    head.appendChild(iconBtn(nc.mode === "off" ? "hidden" : nc.mode === "new" ? "part" : "shown", "공지 그룹 숨김 설정", "n:" + gid, noticeBox));
  } else {
    head.appendChild(iconBtn("rename", "‘" + name + "’ 그룹 이름 바꾸기", "r:" + gid, () => openRename(gid)));
    head.appendChild(iconBtn(p.hidden ? "hidden" : nOff ? "part" : "shown", "‘" + name + "’ 그룹 " + (p.hidden ? "다시 보이게 하기" : "숨기기"), "e:" + gid, () => setGroupsHidden([gid], !p.hidden)));
    head.appendChild(iconBtn("ungroup", "‘" + name + "’ 그룹 삭제(계정은 남음)", "u:" + gid, () => deleteGroup(gid)));
  }
  return el("section", { class: "mg-group" + (p.hidden ? " off" : "") + (nSel ? " has-sel" : "") + (notice ? " notice" : "") }, [head, foldRow(gid, accs.map((t) => accChip(t, gid)))]);
}

// 그룹 없는 계정 카드
const byPlatName = (a, b) => PIC_ORDER.indexOf(a.platform) - PIC_ORDER.indexOf(b.platform) || accName(a).localeCompare(accName(b));
function soloCard() {
  const accs = userAccs().filter((t) => !grpsOf(t).length).sort(byPlatName);
  if (!accs.length) return null;
  const nOff = accs.filter((t) => spotState(SOLO_SCOPE, t) === "hidden").length, allOff = nOff === accs.length;
  const meta = "계정 " + accs.length + (nOff ? " · 숨김 " + nOff : "");
  const [sel, nSel] = selHead(accs.map((t) => t.id), "그룹 없는 계정", el("span", { class: "pface ph mg-soloface", "aria-hidden": "true", text: "·" }), meta, "g:" + SOLO_CARD, "그룹 없는 계정");
  const head = el("div", { class: "mg-ghead" }, [sel,
    iconBtn(allOff ? "hidden" : nOff ? "part" : "shown", "그룹 없는 계정 " + (allOff ? "모두 다시 보이게 하기" : "모두 숨기기"), "e:" + SOLO_CARD,
      () => setSpotsHidden(accs.map((t) => ({ gid: SOLO_SCOPE, id: t.id })), !allOff, "그룹 없는 계정 " + accs.length + "개를 " + (allOff ? "다시 보이게 했습니다." : "숨겼습니다.")))]);
  return el("section", { class: "mg-group mg-solo" + (allOff ? " off" : "") + (nSel ? " has-sel" : "") }, [head, foldRow(SOLO_CARD, accs.map((t) => accChip(t, SOLO_SCOPE)))]);
}

// 전체 계정 (공지 계정 제외)
// 전체 계정 찾기 칸. 입력 중엔 칩만 다시 그림
let mgAllQ = "", mgAllFind = null, mgAllBox = null;
const mgNorm = (s) => String(s || "").toLowerCase().replace(/[\s@]/g, "");
const mgAllHit = (t, q) => !q || [accName(t), t.handle, t.channelId, PLATFORM[t.platform], ...groupsOf(t)].some((v) => mgNorm(v).includes(q));
function mgAllChips(accs) {
  const q = mgNorm(mgAllQ), hit = accs.filter((t) => mgAllHit(t, q));
  return hit.length ? hit.map((t) => accChip(t, ALL_SCOPE)) : [el("p", { class: "mg-allnone", text: "‘" + mgAllQ.trim() + "’에 맞는 계정이 없습니다." })];
}
function mgAllFindEl() {
  if (mgAllFind) return mgAllFind;
  const inp = el("input", { type: "search", class: "mg-allfind", placeholder: "계정 찾기", "aria-label": "전체 계정에서 계정 찾기", autocomplete: "off" });
  inp.addEventListener("input", () => {
    mgAllQ = inp.value;
    const accs = userAccs().sort(byPlatName);
    if (mgAllQ.trim() && !mgAllOpen) { mgAllOpen = true; renderTracked(); inp.focus(); return; }   // 접혀 있으면 펼침
    if (mgAllBox) { mgAllBox.textContent = ""; mgAllChips(accs).forEach((x) => mgAllBox.appendChild(x)); }
  });
  inp.addEventListener("keydown", (e) => { if (e.key === "Escape" && inp.value) { e.stopPropagation(); inp.value = ""; inp.dispatchEvent(new Event("input")); } });
  mgAllFind = inp;
  return inp;
}
function allCard() {
  const accs = userAccs().sort(byPlatName);
  const ids = accs.map((t) => t.id);
  const nSel = ids.filter(isSel).length, all = ids.length > 0 && nSel === ids.length;
  const sel = el("button", { type: "button", class: "mg-allsel", "aria-pressed": String(all), "aria-label": "전체 계정 " + ids.length + "개 " + (all ? "모두 풀기" : "모두 고르기"), title: all ? "모두 풀기" : "모두 고르기" }, [
    el("span", { class: "mg-check" + (all ? " on" : nSel ? " part" : ""), "aria-hidden": "true" }),
  ]);
  sel.dataset.k = "g:*all";
  sel.addEventListener("click", () => toggleIds(ids));
  const label = "전체 계정 " + (mgAllOpen ? "접기" : "펼치기");
  const fold = el("button", { type: "button", class: "mg-gsel mg-allfold", "aria-expanded": String(mgAllOpen), "aria-label": label }, [
    el("span", { class: "mg-gtext" }, [el("span", { class: "mg-gname", text: "전체 계정" }), el("span", { class: "mg-gmeta", text: "계정 " + accs.length + (nSel ? " · " + nSel + "개 선택" : "") + " · 여기서 숨기면 든 모든 그룹에서 숨김" })]),
  ]);
  const foldEnd = el("button", { type: "button", class: "mg-gsel mg-allfold mg-allend", "aria-expanded": String(mgAllOpen), "aria-label": label, tabindex: "-1" }, [el("span", { class: "mg-foldic", "aria-hidden": "true" })]);
  foldEnd.firstChild.innerHTML = ICONS.fold;
  fold.dataset.k = "o:*all";
  [fold, foldEnd].forEach((b) => b.addEventListener("click", () => { mgAllOpen = !mgAllOpen; renderTracked(); }));
  $("mgAll").classList.toggle("open", mgAllOpen);
  const find = mgAllFindEl();
  if (find.value !== mgAllQ) find.value = mgAllQ;
  mgAllBox = mgAllOpen ? el("div", { class: "mg-accs mg-allaccs" }, mgAllChips(accs)) : null;
  return [el("div", { class: "mg-ghead" }, [sel, fold, find, foldEnd]), ...(mgAllBox ? [mgAllBox] : [])];
}
let mgAllOpen = false;

const keyLabel = (id) => { const t = trackedOf(id); return t ? PLATFORM[t.platform] + " " + accName(t) : ""; };
function renderSelBar() {
  const info = $("selBar"), n = selKeys.length;
  info.textContent = "";
  $("mgBar").classList.toggle("empty", !n);
  if (n) {
    info.appendChild(el("b", { text: n + "개 선택" }));
    info.appendChild(el("span", { class: "mg-selnames", text: selKeys.map(keyLabel).filter(Boolean).join(", ") }));
  }
  $("selClear").hidden = !n;
  ["dApply", "selHide", "selRemove", "gClear", "dDays", "gName"].forEach((id) => { $(id).disabled = !n; });
  if (!n) { const sg = $("gName").parentElement.querySelector(".gsuggest"); if (sg) sg.hidden = true; } // 추천 목록도 닫음
  $("groupForm").querySelector("button[type=submit]").disabled = !n;
  // 기간이 모두 같으면 표시
  if (n && document.activeElement !== $("dDays")) {
    const ds = [...new Set(selKeys.filter((id) => !NOTICE_IDS.has(id)).map((id) => (trackedOf(id) || {}).days || 0))];
    if (ds.length === 1) $("dDays").value = String(ds[0]);
  }
  // 모두 숨김이면 '보이기'
  const spots = selSpots(), allHidden = spots.length > 0 && spots.every((s) => spotFlags(s.gid, s.id).hidden);
  $("selHide").textContent = allHidden ? "다시 보이기" : "숨기기";
  $("selHide").title = (allHidden ? "다시 보이게 합니다(바로 글을 모읍니다). " : "숨깁니다(홈에 안 나옴). ") + "든 모든 그룹에서. 한 그룹에서만 숨기려면 그룹 카드의 눈 버튼을 쓰세요";
  $("gClear").title = "고른 계정을 든 모든 그룹에서 뺍니다(추적은 계속). 한 그룹에서만 빼려면 그룹 카드의 계정 옆 ×를 쓰세요";
  // 모두 같은 그룹이면 그 이름을 흐리게
  const gs = [...new Set(selKeys.map((id) => groupsOf({ id }).filter((x) => x !== NOTICE_GROUP).join(", ")))];
  $("gName").placeholder = gs.length === 1 && gs[0] ? "지금: " + gs[0] + " · 넣을 그룹" : "넣을 그룹 이름";
}

function renderTracked() {
  const live = new Set(tracked.map((t) => t.id));
  selKeys = selKeys.filter((id) => live.has(id) && !NOTICE_IDS.has(id));   // 공지 계정 제외
  const list = $("mgList"), allBox = $("mgAll");
  if (!list) return;
  // 스크롤 위치·포커스 유지
  const keep = list.scrollTop, keepAll = allBox ? allBox.scrollTop : 0, act = document.activeElement;
  const fk = act && (list.contains(act) || (allBox && allBox.contains(act))) ? act.dataset.k : "";
  if (typeof resTip !== "undefined") resTip.hide();
  const people = [...peopleMap().values()];
  const groups = people.filter((p) => p.gid).sort((a, b) => b.notice - a.notice || a.group.localeCompare(b.group, "ko"));   // 공지 그룹 맨 위
  const nHidden = groups.filter((p) => p.hidden && !p.notice).length;
  const nGroups = groups.filter((p) => !p.notice).length;
  $("mgCount").textContent = "계정 " + userAccs().length + "/" + MAX_TRACKED + " · 그룹 " + nGroups + (nHidden ? " · 숨김 " + nHidden : "");
  list.textContent = "";
  groups.forEach((p) => list.appendChild(groupCard(p)));
  const solo = soloCard();
  if (solo) list.appendChild(solo);
  if (!userAccs().length) list.appendChild(el("p", { class: "mg-empty", text: "추적 중인 계정이 없습니다. 위쪽 '계정 찾기'에서 이름·@아이디·프로필 주소로 찾아 추가하세요." }));
  if (allBox) { allBox.textContent = ""; allCard().forEach((x) => allBox.appendChild(x)); allBox.scrollTop = keepAll; }
  list.scrollTop = keep;
  if (fk) { const b = Array.from(document.querySelectorAll("#mgList [data-k], #mgAll [data-k]")).find((x) => x.dataset.k === fk); if (b) b.focus({ preventScroll: true }); }
  fitFolds();
  renderSelBar();
  periodDays = winDays;
  $("dDays").options[0].textContent = "기본 (" + winDays + "일)";
  paintCheckNow();
}

// 그룹 숨기기/보이기
function setGroupsHidden(gids, hide) {
  const gs = gids.map(grpOf).filter((g) => g && g.id !== NOTICE_GID);
  if (!gs.length) return;
  if (hide) gs.forEach((g) => storySel.delete(g.id));
  const what = gs.length === 1 ? "‘" + gs[0].name + "’ 그룹을" : "그룹 " + gs.length + "개를";
  return setSpotsHidden(gs.flatMap((g) => g.members.map((m) => ({ gid: g.id, id: m.id }))), hide,
    what + (hide ? " 숨겼습니다. 홈에 나오지 않습니다(다른 그룹에도 든 계정은 그 그룹에서 그대로 보임)." : " 다시 보이게 했습니다."));
}

// 사용 방법 (바깥·Esc로 닫음)
document.addEventListener("click", (e) => { const h = $("mgHelp"); if (h.open && !h.contains(e.target)) h.open = false; });
document.addEventListener("keydown", (e) => { const h = $("mgHelp"); if (e.key === "Escape" && h.open) { h.open = false; h.querySelector("summary").focus(); } });
$("selClear").addEventListener("click", () => { selKeys = []; renderTracked(); });
$("dApply").addEventListener("click", () => {
  if (!selKeys.length) { needPick(); return; }
  const d = Number($("dDays").value), ids = new Set(selKeys.filter((id) => !NOTICE_IDS.has(id)));   // 공지 계정은 1개월 고정
  if (!ids.size) { toast("공지 계정의 가져올 기간은 바꿀 수 없습니다.", "error"); return; }
  commit(null, tracked.map((t) => { if (!ids.has(t.id)) return t; const c = { ...t }; if (d) c.days = d; else delete c.days; return c; }),
    "고른 계정 " + ids.size + "개의 가져올 기간을 " + (d ? daysText(d) + "(" + d + "일)" : "기본(" + winDays + "일)") + "로 정했습니다. 든 모든 그룹에서 같습니다.");
});
// 그룹에 넣기 (다른 그룹은 그대로)
$("groupForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const name = $("gName").value.trim().slice(0, 30);
  if (!selKeys.length) { needPick(); return; }
  if (!name) { toast("넣을 그룹 이름을 적어 주세요. 그룹에서 빼려면 '모든 그룹에서 빼기'를 누르세요.", "error"); $("gName").focus(); return; }
  if (name === NOTICE_GROUP) { toast("‘" + NOTICE_GROUP + "’은 공지 계정 전용 그룹이라 쓸 수 없습니다.", "error"); return; }
  const pick = selKeys.filter((id) => !NOTICE_IDS.has(id));
  if (!pick.length) { toast("공지 계정은 다른 그룹에 넣을 수 없습니다.", "error"); return; }
  // 기존 그룹이면 그 숨김을 따름
  peopleMap();
  const g0 = grpByName(name);
  const hide = g0 && g0.members.length ? g0.members.every((m) => m.hidden) : pick.every((id) => _hiddenVias.has(id));
  const add = (g) => { const have = new Set(g.members.map((m) => m.id)); return { ...g, members: [...g.members, ...pick.filter((id) => !have.has(id)).map((id) => ({ id, ...(hide ? { hidden: true } : {}) }))] }; };
  const nextG = g0 ? groupList.map((g) => (g === g0 ? add(g) : g)) : [...groupList, add({ id: newGid(), name, members: [] })];
  if (await commit(nextG, null, "계정 " + pick.length + "개를 ‘" + name + "’ 그룹에 넣었습니다." + (hide ? " (숨긴 그룹이라 그 그룹 줄에는 보이지 않습니다)" : ""))) $("gName").value = "";
});
// 모든 그룹에서 빼기
$("gClear").addEventListener("click", () => {
  const ids = new Set(selKeys.filter((id) => !NOTICE_IDS.has(id) && grpsOf({ id }).some((g) => g.id !== NOTICE_GID)));
  if (!ids.size) { toast("고른 계정 중 그룹에 든 계정이 없습니다.", "error"); return; }
  const gs = groupList.filter((g) => g.id !== NOTICE_GID && g.members.some((m) => ids.has(m.id)));
  commit(groupList.map((g) => (g.id !== NOTICE_GID && g.members.some((m) => ids.has(m.id)) ? { ...g, members: g.members.filter((m) => !ids.has(m.id)) } : g)), null,
    "계정 " + ids.size + "개를 " + (gs.length === 1 ? "‘" + gs[0].name + "’ 그룹" : "그룹 " + gs.length + "개") + "에서 뺐습니다.");
});
// 숨기기/다시 보이기
$("selHide").addEventListener("click", () => {
  const spots = selSpots();
  if (!spots.length) { if (selKeys.length) toast("공지 그룹은 그룹 카드의 눈 버튼(숨김 설정)으로 바꿉니다.", "error"); else needPick(); return; }
  const hide = !spots.every((s) => spotFlags(s.gid, s.id).hidden);
  const n = new Set(spots.map((s) => s.id)).size;
  setSpotsHidden(spots, hide, "계정 " + n + "개를 " + (hide ? "숨겼습니다." : "다시 보이게 했습니다."));
});

// 그룹 이름 바꾸기 (ID는 그대로)
const gmClose = () => { $("gmModal").hidden = true; };
function openRename(gid) {
  const sel = $("gmSel"), inp = $("gmName");
  const gs = userGroups();
  if (!gs.length) return;
  sel.textContent = "";
  gs.forEach((g) => sel.appendChild(el("option", { value: g.id, text: g.name + " (" + g.members.length + "개 계정)" })));
  sel.value = grpOf(gid) ? gid : gs[0].id;
  inp.value = (grpOf(sel.value) || {}).name || ""; $("gmErr").hidden = true;
  $("gmModal").hidden = false; inp.focus(); inp.select();
}
{
  const sel = $("gmSel"), inp = $("gmName"), err = $("gmErr");
  const say = (m) => { err.textContent = m; err.hidden = !m; };
  sel.addEventListener("change", () => { inp.value = (grpOf(sel.value) || {}).name || ""; say(""); inp.focus(); inp.select(); });
  $("gmX").addEventListener("click", gmClose); $("gmCancel").addEventListener("click", gmClose);
  $("gmModal").addEventListener("click", (e) => { if (e.target === $("gmModal")) gmClose(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("gmModal").hidden) gmClose(); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("gmOk").click(); } });
  $("gmOk").addEventListener("click", () => {
    const g = grpOf(sel.value), neu = inp.value.trim().slice(0, 30);
    if (!g) { gmClose(); return; }
    if (!neu) { say("새 이름을 적어 주세요."); inp.focus(); return; }
    if (neu === g.name) { say("현재 이름과 같습니다."); return; }
    if (neu === NOTICE_GROUP) { say("‘" + NOTICE_GROUP + "’은 공지 계정 전용 그룹 이름입니다."); return; }
    if (grpByName(neu)) { say("‘" + neu + "’ 그룹이 이미 있습니다. 합치려면 계정을 골라 '그룹에 넣기'를 쓰세요."); return; }
    gmClose();
    commit(groupList.map((x) => (x.id === g.id ? { ...x, name: neu } : x)), null, "‘" + g.name + "’ 그룹 이름을 ‘" + neu + "’(으)로 바꿨습니다.");
  });
}

// 제거 (확인 창, 공지 계정 제외)
const closeRm = () => { $("rmModal").hidden = true; };
const rmIds = () => selKeys.filter((id) => !NOTICE_IDS.has(id));
$("selRemove").addEventListener("click", () => {
  if (!selKeys.length) { needPick(); return; }
  const ids = rmIds();
  if (!ids.length) { toast("공지 그룹 계정은 지울 수 없습니다.", "error"); return; }
  $("rmList").textContent = ids.map((id) => trackedOf(id)).filter(Boolean).map((t) => PLATFORM[t.platform] + " " + accName(t)).join(" · ") + (ids.length < selKeys.length ? " (공지 계정은 빼고)" : "") + " — 든 모든 그룹에서 빠집니다.";
  $("rmModal").hidden = false;
  $("rmCancel").focus();
});
$("rmX").addEventListener("click", closeRm);
$("rmCancel").addEventListener("click", closeRm);
$("rmModal").addEventListener("click", (e) => { if (e.target === $("rmModal")) closeRm(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("rmModal").hidden) closeRm(); });
$("rmOk").addEventListener("click", async () => { closeRm(); await removeTrackedIds(rmIds()); });
