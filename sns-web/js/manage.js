/* ---------- 추적 계정 관리 화면 ----------
   위에서부터: 머리줄(사용 방법 · 모두 펼치기/접기) → 고른 계정 막대 → '전체 계정' → 그룹 카드들.
   그룹 카드: 그룹마다 하나(공지 그룹이 맨 앞), 맨 뒤에 '그룹 없는 계정' 카드(어느 그룹에도 들지 않은 계정).
       그룹 이름을 누르면 그 카드의 계정이 한꺼번에 골라지고(다시 누르면 풀림), 계정 줄은 한 줄로 접혀 있고 오른쪽 버튼(+N)으로 펼칩니다.
       한 계정이 여러 그룹에 들 수 있습니다(list.js의 그룹).
   '전체 계정': 그룹과 관계없이 모든 계정(많으면 스크롤). 왼쪽 동그라미는 모두 고르기, 나머지 머리줄은 펼치기/접기.
       마우스를 올리면 든 그룹을 말풍선으로 보여 줍니다. 계정마다 ☆로 그 계정 하나만 즐겨찾기(그룹 즐겨찾기와 따로).
   고르기는 계정 단위입니다(selKeys = 계정 ID). 어디서 고르든 그 계정이 보이는 모든 곳에 함께 표시됩니다.
   고른 계정 막대(머리줄 아래, 좁은 화면은 맨 아래): 가져올 기간 · 그룹에 넣기(넣어 둔 다른 그룹은 그대로) ·
       모든 그룹에서 빼기 · 숨기기/보이기(든 모든 그룹에서, 그룹이 없으면 그 계정) · 제거(추적 목록에서).
   숨김은 같은 계정이라도 그룹마다 따로라, 한 그룹에서만 숨기거나 빼는 것은 그룹 카드의 버튼으로 합니다:
       그룹 카드 오른쪽: ☆ 즐겨찾기, ✎ 이름 바꾸기, 눈 버튼 숨기기/보이기(그 그룹만), 그룹 삭제(계정은 남음).
       그룹 안 계정 옆: 눈 버튼(그 그룹에서만 숨기기, 유튜브는 종류별 숨김 창), ×(그 그룹에서 빼기).
       그룹 없는 계정 카드: 눈 버튼(카드의 계정 모두), 계정 옆 눈·☆·×(추적 목록에서 제거).
   공지 그룹: 지울 수 없고 이름·계정을 바꿀 수 없음. 눈 버튼은 보기 방식(완전 숨김·새 공지가 있을 때만·상시)과 맨 위 표시를 정하는 창을 엽니다.
   (사람(그룹) 계산은 list.js의 peopleMap) */

const accName = (t) => (t.kind === "feed" ? FEED[t.platform] : t.handle ? "@" + t.handle : t.channelId || t.resolveUrl || "");
const daysText = (d) => ({ 7: "1주", 14: "2주", 30: "1개월", 60: "2개월" })[d] || "기본";
const ICONS = {
  rename: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  shown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  hidden: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  // 일부만 숨김(유튜브 계정에서 일반 영상·쇼츠·게시물 중 일부를 끔, 몇 그룹에서만 숨김, 공지 그룹을 '새 공지가 있을 때만'으로): 숨김의 사선 대신 가로줄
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

/* ----- 고르기: 계정 단위(selKeys = 계정 ID). 어디서 고르든 그 계정이 보이는 모든 곳(그룹 카드·그룹 없는 계정·전체 계정)에 함께 표시 ----- */
const ALL_SCOPE = "*";   // 계정 줄의 자리: 그룹 ID(그 그룹 카드) / SOLO_SCOPE(그룹 없는 계정 카드) / ALL_SCOPE(전체 계정)
const SOLO_SCOPE = "";
const SOLO_CARD = "_solo";   // 그룹 없는 계정 카드의 펼치기 키(mgOpen)
const isSel = (id) => selKeys.includes(id);
// 주어진 계정들이 모두 골라져 있으면 모두 풀고, 아니면 모두 고릅니다(그룹 이름 누르기 · 계정 하나 누르기 · 전체 계정 동그라미)
function toggleIds(ids) {
  if (ids.length && ids.every(isSel)) selKeys = selKeys.filter((id) => !ids.includes(id));
  else selKeys = selKeys.concat(ids.filter((id) => !isSel(id)));
  renderTracked();
}
// 고른 계정의 '숨김을 정하는 자리'들: [{gid, id}] — 그 계정이 든 모든 그룹(그룹이 없으면 계정의 solo, gid "")
function selSpots() {
  return selKeys.filter((id) => !NOTICE_IDS.has(id)).flatMap((id) => {   // 공지 계정은 공지 그룹의 숨김 설정 창으로만
    const gs = grpsOf({ id }).filter((g) => g.id !== NOTICE_GID);
    return gs.length ? gs.map((g) => ({ gid: g.id, id })) : [{ gid: SOLO_SCOPE, id }];
  });
}

/* ----- 바꾸기: 그룹·계정 목록을 새 배열로 바꾸고 저장합니다(실패하면 되돌림) ----- */
// 숨김 값 고치기(그룹 멤버 또는 solo). hide: true/false, off: 유튜브에서 끈 종류(셋 다면 숨김과 같음)
function withFlags(m, hide, off) {
  const c = { ...m };
  delete c.hidden; delete c.ytOff;
  if (hide || (off && off.length >= 3)) c.hidden = true;
  else if (off && off.length) c.ytOff = off;
  return c;
}
const spotFlags = (gid, id) => (gid ? memOf(grpOf(gid), id) : (trackedOf(id) || {}).solo) || {};
// 그룹 목록을 nextG로 바꿀 때 계정의 solo를 맞춥니다: 마지막 그룹에서 빠진 계정은 그 그룹에서의 숨김 값 그대로 '그룹 없는 계정'이 되고,
// 처음 그룹에 든 계정은 solo를 지웁니다(그룹 안의 숨김 값을 씀).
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
// 바꾼 결과를 화면에 바로 반영하고 저장합니다. 성공하면 true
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
    for (const id of shown) await call("checkNow", { only: id }).catch(() => {});   // 숨긴 동안 못 모은 글을 바로 모음
    return true;
  } catch (e) { tracked = beforeT; groupList = beforeG; renderTracked(); renderList(); showErr(e); return false; }
}
// 숨김 값 바꾸기: spots의 자리마다 fn(지금 값) → 새 값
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

// 즐겨찾기 버튼(☆/★). 즐겨찾기는 그룹(사람) 키 단위입니다(그룹 ID 또는 그룹 없는 계정의 "매체 @계정", list.js의 favs).
function favBtn(key, label) {
  const on = favs.has(key);
  return iconBtn(on ? "faved" : "fav", label + " 즐겨찾기 " + (on ? "해제" : "추가"), "f:" + key, () => { toggleFav(key); renderTracked(); });
}
// 계정의 한 자리(그룹 gid / 그룹 없음 "")에서의 숨김 상태: "hidden" / "part"(유튜브 종류 일부) / "shown"
function spotState(gid, t) { const f = spotFlags(gid, t.id); return f.hidden ? "hidden" : f.ytOff && f.ytOff.length ? "part" : "shown"; }
// 전체 계정 목록에서의 상태: 든 모든 곳이 같으면 그 상태, 다르면 "part"(몇 곳에서만 숨김)
function allState(t) {
  const gs = grpsOf(t).filter((g) => g.id !== NOTICE_GID);
  const st = gs.length ? gs.map((g) => spotState(g.id, t)) : [spotState("", t)];
  return st.every((s) => s === st[0]) ? st[0] : "part";
}
// 계정의 눈 버튼. scope: 그룹 ID(그 그룹에서만) / ALL_SCOPE(전체 계정: 든 모든 곳, 그룹이 없으면 그 계정)
function eyeBtn(t, scope) {
  const name = accName(t), everywhere = scope === ALL_SCOPE;
  const st = everywhere ? allState(t) : spotState(scope, t);
  const g = everywhere ? null : grpOf(scope), where = g ? "‘" + g.name + "’ 그룹에서 " : grpsOf(t).length ? "모든 그룹에서 " : "";
  if (t.platform === "youtube") return iconBtn(st, name + " 유튜브 숨김 설정" + (g ? "(‘" + g.name + "’ 그룹)" : ""), "ey" + scope + ":" + t.id, () => ytHideBox(t, scope));
  return iconBtn(st === "part" ? "part" : st, name + (st === "hidden" ? " " + where + "다시 보이게 하기" : " " + where + "숨기기"), "ea" + scope + ":" + t.id,
    () => setSpotsHidden(spotsFor(t, scope), st !== "hidden", name + " 계정을 " + where + (st !== "hidden" ? "숨겼습니다." : "다시 보이게 했습니다.")));
}
// scope(그룹 ID / ALL_SCOPE)에 해당하는 숨김 자리들
function spotsFor(t, scope) {
  if (scope !== ALL_SCOPE) return [{ gid: scope, id: t.id }];
  const gs = grpsOf(t).filter((g) => g.id !== NOTICE_GID);
  return gs.length ? gs.map((g) => ({ gid: g.id, id: t.id })) : [{ gid: "", id: t.id }];
}
// 계정 하나. scope: 그룹 카드 안이면 그 그룹 ID(옆에 눈·'그룹에서 빼기'),
// SOLO_SCOPE면 그룹 없는 계정 카드, ALL_SCOPE면 '전체 계정' 목록(둘 다 옆에 눈·☆(계정 하나 즐겨찾기)·'추적 목록에서 제거')
function accChip(t, scope) {
  const all = scope === ALL_SCOPE, key = scope + "|" + t.id, on = isSel(t.id), notice = isNotice(t);
  const st = notice ? (noticeConf().mode === "off" ? "hidden" : "shown") : all ? allState(t) : spotState(scope, t);
  const off = st === "hidden", g = all ? null : grpOf(scope);
  // 공지 계정은 고를 수 없습니다(누를 수 없는 이름표. 바꾸는 것은 공지 그룹의 숨김 설정 창으로만)
  const b = el(notice ? "span" : "button", {
    ...(notice ? { role: "img" } : { type: "button", "aria-pressed": String(on) }), class: "mg-acc" + (on ? " sel" : "") + (off ? " off" : "") + (notice ? " nosel" : ""),
    "aria-label": PLATFORM[t.platform] + " " + accName(t) + (notice ? "" : ", 가져올 기간 " + daysText(t.days)) + (off ? ", 숨김" : st === "part" ? ", 일부 숨김" : ""),
  }, [el("span", { class: "mg-pi" }, [pIcon(t.platform)]), el("span", { class: "mg-an", text: accName(t) }), ...(notice ? [] : [el("span", { class: "mg-ad", text: daysText(t.days) })])]);   // 공지 계정의 기간(1개월 고정)은 보이지 않음
  b.dataset.k = "a:" + key;
  if (!notice) b.addEventListener("click", () => toggleIds([t.id]));
  const name = accName(t), tools = [];
  if (!notice) {   // 공지 계정은 공지 그룹의 숨김 설정 창으로만 바꿉니다
    tools.push(eyeBtn(t, scope));
    if (g) tools.push(iconBtn("out", name + " 계정을 ‘" + g.name + "’ 그룹에서 빼기", "x:" + key, () => removeFromGroup(t, g.id)));
    else {
      // 계정 하나 즐겨찾기: 그룹에 든 계정도 그룹 즐겨찾기와 따로(즐겨찾기 화면에 그 계정 하나짜리 줄로, list.js의 favAccPeople)
      tools.push(favBtn(personKey(t), name));
      tools.push(iconBtn("out", name + " 계정을 추적 목록에서 제거", "d:" + t.id, () => askRemoveOne(t)));
    }
  }
  const wrap = el("span", { class: "mg-accwrap" + (off ? " off" : "") + (notice ? " notice" : "") }, [b, ...tools]);
  if (all) {
    // '전체 계정': 마우스를 올리면 든 그룹(그룹마다 숨김이면 표시)을 말풍선으로(계정 찾기의 설명 말풍선과 같은 모양)
    const gs = grpsOf(t);
    const tip = name + "\n" + (gs.length ? "그룹: " + gs.map((x) => x.name + (spotState(x.id, t) === "hidden" ? "(숨김)" : spotState(x.id, t) === "part" ? "(일부 숨김)" : "")).join(", ") : "그룹 없음");
    const show = () => resTip.show(wrap, tip), hide = () => { if (resTip.isFor(wrap)) resTip.hide(); };
    wrap.addEventListener("mouseenter", show); wrap.addEventListener("mouseleave", hide);
    b.addEventListener("focus", show); b.addEventListener("blur", hide);
  }
  return wrap;
}

// 설정 창 공통(유튜브 숨김 설정·공지 그룹 설정): 확인·취소·Esc·바깥 누르기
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
// 유튜브 계정 숨김 설정 창: 일반 영상·쇼츠·게시물을 따로 켜고 끕니다. scope: 그룹 ID(그 그룹에서만) / ALL_SCOPE(든 모든 곳)
// 끈 종류는 그 그룹 줄에 나오지 않습니다. 서버는 보이는 모든 곳에서 끈 종류의 탭만 모으지 않습니다. 셋 다 끄면 숨긴 것과 같습니다.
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
    if (same) return;   // 바뀐 것 없음
    const [ng, nt] = flagsChange(spots, () => withFlags({}, false, off));
    const name = accName(t);
    commit(ng, nt, off.length >= 3 ? name + " 계정을 " + (where ? where + " " : "") + "숨겼습니다." : name + ": " + (off.length ? off.map((k) => YT_KIND_LABEL[k]).join("·") + "은(는) " + (where ? where + " " : "") + "숨깁니다." : "모든 종류를 " + (where ? where + " " : "") + "보입니다."));
  });
}
// 공지 그룹 설정 창: 보기 방식(완전 숨김 / 새 공지가 있을 때만 표시, 읽으면 숨김 / 상시 표시)과 홈 맨 위 표시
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
    // 완전 숨김일 때만 모으지 않음(멤버가 모두 숨김). 서버도 같은 규칙으로 다시 맞춥니다
    const nextG = groupList.map((g) => {
      if (g.id !== NOTICE_GID) return g;
      const c = { ...g, nmode: mode, members: g.members.map((m) => withFlags({ id: m.id }, mode === "off")) };
      if (ntop) c.ntop = true; else delete c.ntop;
      return c;
    });
    commit(nextG, null, "공지 그룹: " + NOTICE_MODES.find((m) => m[0] === mode)[1] + (ntop ? " · 맨 위 표시" : ""));
  });
}
// 계정 하나를 그룹 하나에서 뺍니다(추적은 계속. 다른 그룹에 든 계정이면 그 그룹에는 남음).
function removeFromGroup(t, gid) {
  if (isNotice(t) || gid === NOTICE_GID) return;
  const g = grpOf(gid);
  if (!g) return;
  commit(groupList.map((x) => (x.id === gid ? { ...x, members: x.members.filter((m) => m.id !== t.id) } : x)), null, accName(t) + " 계정을 ‘" + g.name + "’ 그룹에서 뺐습니다.");
}
// 즐겨찾기·위쪽 그룹 줄에서 고른 것 등 그룹 ID로 기억해 둔 것을 지웁니다(그룹이 없어질 때)
function forgetGroup(gid) {
  if (favs.has(gid)) { favs.delete(gid); saveFavs(); }
  storySel.delete(gid);
  if (personFocus === gid) { personFocus = ""; personPlat = ""; }
  mgOpen.delete(gid);
}
// 그룹 삭제: 그룹만 없애고 계정은 그대로(다른 그룹에 든 계정은 그 그룹에, 아니면 그룹 없는 계정으로)
async function deleteGroup(gid) {
  const g = grpOf(gid);
  if (!g || gid === NOTICE_GID) return;
  const ok = await confirmBox({ title: "그룹을 삭제할까요?", text: "‘" + g.name + "’ 그룹이 없어지고, 그 안의 계정 " + g.members.length + "개는 추적 목록에 그대로 남습니다(다른 그룹에 든 계정은 그 그룹에 남음).", ok: "그룹 삭제", cls: "danger" });
  if (!ok) return;
  forgetGroup(gid);
  commit(groupList.filter((x) => x.id !== gid), null, "‘" + g.name + "’ 그룹을 삭제했습니다. 계정은 그대로 남아 있습니다.");
}
// 계정 하나를 추적 목록에서 지웁니다(확인 창).
async function askRemoveOne(t) {
  if (isNotice(t)) return;
  const ok = await confirmBox({ title: "계정을 제거할까요?", text: PLATFORM[t.platform] + " " + accName(t) + " 계정을 추적 목록에서 지웁니다. 이 계정으로 모은 글도 함께 지워집니다.", ok: "제거", cls: "danger" });
  if (ok) await removeTrackedIds([t.id]);
}

// 펼쳐 둔 그룹(그룹 ID, 다시 그려도 유지)
const mgOpen = new Set();
// 접힌 계정 줄: 첫 줄만 보이고, 넘친 계정 수를 펼치기 버튼에 씁니다(그린 뒤·폭이 바뀔 때 다시 셈)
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
  // 위쪽 '모두 펼치기/모두 접기': 넘친 계정이 있는 그룹이 있을 때만. 그런 그룹이 모두 펼쳐져 있으면 '모두 접기'
  const folds = [...document.querySelectorAll("#mgList .mg-fold")].filter((w) => { const b = w.querySelector(".mg-more"); return b && !b.hidden; });
  const fa = $("mgFoldAll"), allOpen = folds.length > 0 && folds.every((w) => w.classList.contains("open"));
  fa.hidden = !folds.length;
  fa.dataset.open = allOpen ? "1" : "";
  fa.querySelector("span").textContent = allOpen ? "모두 접기" : "모두 펼치기";
  fa.setAttribute("aria-expanded", String(allOpen));
  stackCards();
}
// 그룹 카드를 블록처럼 쌓기(벽돌 쌓기): 그리드 줄을 1px로 두고 카드마다 자기 높이만큼 줄을 차지하게 합니다(bento.css #mgList).
// 그러면 다음 카드가 가장 먼저 비는 칸 바로 아래에 붙어, 한 카드를 펼쳐도 같은 줄의 옆 칸 아래에 빈 여백이 생기지 않습니다(순서는 왼쪽→오른쪽 그대로).
const MG_GAP = 12;   // 카드 위아래 사이(가로 사이는 CSS의 column-gap과 같게)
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

// 카드의 계정 줄: 한 줄로 접어 두고, 넘치면 오른쪽 버튼(+N)으로 펼칩니다. key: 펼친 상태를 기억하는 키(그룹 ID / SOLO_CARD)
function foldRow(key, chips) {
  const row = el("div", { class: "mg-accs" }, chips);
  const more = el("button", { type: "button", class: "mg-more", hidden: "" }, [el("span", { text: "" })]);
  more.insertAdjacentHTML("beforeend", ICONS.fold);
  more.dataset.k = "o:" + key;
  const fold = el("div", { class: "mg-fold" + (mgOpen.has(key) ? " open" : "") }, [row, more]);
  more.addEventListener("click", (e) => { e.stopPropagation(); fold.classList.toggle("open"); if (fold.classList.contains("open")) mgOpen.add(key); else mgOpen.delete(key); fitFolds(); });
  return fold;
}
// 카드 머리의 고르기 버튼(동그라미·사진·이름·설명). 누르면 그 카드의 계정을 모두 고르거나 풂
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
  const nOff = p.hidden ? 0 : accs.filter((t) => spotState(gid, t) === "hidden").length;   // 그룹은 보이는데 그 그룹에서 숨긴 계정 수
  const nc = notice ? noticeConf() : null;
  const meta = notice ? "공지 · " + NOTICE_MODES.find((m) => m[0] === nc.mode)[1] + (nc.top ? " · 맨 위" : "")
    : (p.hidden ? "숨김 · " : "") + "계정 " + accs.length + (nOff ? " · 숨김 " + nOff : "");   // 가져올 기간은 계정마다라 카드에 요약하지 않음(계정 옆에 표시)
  const face = picFace(facePick(accs), name, "pface");
  let sel, nSel = 0;
  if (notice) {
    // 공지 그룹은 고를 수 없어 동그라미 자리를 비워 두고(다른 카드와 사진·이름 줄을 맞춤), 눌러도 아무 일 없음
    sel = el("div", { class: "mg-gsel nosel" }, [el("span", { class: "mg-check none", "aria-hidden": "true" }), face,
      el("span", { class: "mg-gtext" }, [el("span", { class: "mg-gname", text: name }), el("span", { class: "mg-gmeta", text: meta })])]);
    sel.dataset.k = "g:" + gid;
  } else [sel, nSel] = selHead(accs.map((t) => t.id), name, face, meta, "g:" + gid, "‘" + name + "’ 그룹의 계정");
  const head = el("div", { class: "mg-ghead" }, [sel]);
  head.appendChild(favBtn(gid, "‘" + name + "’"));
  if (notice) {
    // 공지 그룹: 이름 바꾸기·삭제 없음. 눈 버튼은 보기 방식 설정 창
    head.appendChild(iconBtn(nc.mode === "off" ? "hidden" : nc.mode === "new" ? "part" : "shown", "공지 그룹 숨김 설정", "n:" + gid, noticeBox));
  } else {
    head.appendChild(iconBtn("rename", "‘" + name + "’ 그룹 이름 바꾸기", "r:" + gid, () => openRename(gid)));
    head.appendChild(iconBtn(p.hidden ? "hidden" : nOff ? "part" : "shown", "‘" + name + "’ 그룹 " + (p.hidden ? "다시 보이게 하기" : "숨기기"), "e:" + gid, () => setGroupsHidden([gid], !p.hidden)));
    head.appendChild(iconBtn("ungroup", "‘" + name + "’ 그룹 삭제(계정은 남음)", "u:" + gid, () => deleteGroup(gid)));
  }
  return el("section", { class: "mg-group" + (p.hidden ? " off" : "") + (nSel ? " has-sel" : "") + (notice ? " notice" : "") }, [head, foldRow(gid, accs.map((t) => accChip(t, gid)))]);
}

// 그룹 없는 계정: 어느 그룹에도 들지 않은 계정을 그룹 카드처럼 한 카드에 모읍니다(그룹 목록 맨 뒤, 없으면 카드도 없음).
// 이름 바꾸기·즐겨찾기·삭제는 없고, 눈 버튼은 이 카드의 계정을 모두 숨기거나 다시 보이게 합니다.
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

// 아래 '전체 계정': 그룹과 관계없이 모든 계정(공지 계정은 빼고: 공지 그룹 카드에서만). 계정이 많으면 이 칸만 스크롤
// '전체 계정' 머리줄의 찾기 칸: 아래 계정 칩을 이름·@아이디·매체·든 그룹 이름으로 거릅니다(접혀 있어도 보이고, 입력하면 펼침).
// 다시 그려도 같은 입력 칸을 다시 붙여 쓰므로 입력한 글자가 남습니다. 입력 중에는 칩 칸만 새로 그려 커서가 빠지지 않게 합니다.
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
    if (mgAllQ.trim() && !mgAllOpen) { mgAllOpen = true; renderTracked(); inp.focus(); return; }   // 접혀 있으면 펼침(이때 한 번만 전체를 다시 그림)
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
  // 고르기는 왼쪽 동그라미만, 나머지 머리줄(이름·설명·빈 곳)을 누르면 펼치거나 접습니다. 처음에는 접혀 있고, 펼친 상태는 다시 그려도 유지
  const sel = el("button", { type: "button", class: "mg-allsel", "aria-pressed": String(all), "aria-label": "전체 계정 " + ids.length + "개 " + (all ? "모두 풀기" : "모두 고르기"), title: all ? "모두 풀기" : "모두 고르기" }, [
    el("span", { class: "mg-check" + (all ? " on" : nSel ? " part" : ""), "aria-hidden": "true" }),
  ]);
  sel.dataset.k = "g:*all";
  sel.addEventListener("click", () => toggleIds(ids));
  // 머리줄: [동그라미] [이름·설명 | 찾기 칸 | 빈 곳·접기 표시]. 찾기 칸 양옆은 둘 다 펼치기/접기 버튼(같이 밝아짐, bento.css)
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
let mgAllOpen = false;   // 아래 '전체 계정'을 펼쳤는지(처음에는 접힘)

const keyLabel = (id) => { const t = trackedOf(id); return t ? PLATFORM[t.platform] + " " + accName(t) : ""; };
function renderSelBar() {
  const info = $("selBar"), n = selKeys.length;
  info.textContent = "";
  $("mgBar").classList.toggle("empty", !n);
  if (n) {   // 아무것도 안 골랐을 때는 비워 둠(이 줄은 CSS가 숨김)
    info.appendChild(el("b", { text: n + "개 선택" }));
    info.appendChild(el("span", { class: "mg-selnames", text: selKeys.map(keyLabel).filter(Boolean).join(", ") }));
  }
  $("selClear").hidden = !n;
  ["dApply", "selHide", "selRemove", "gClear", "dDays", "gName"].forEach((id) => { $(id).disabled = !n; });
  if (!n) { const sg = $("gName").parentElement.querySelector(".gsuggest"); if (sg) sg.hidden = true; } // 칸이 꺼지면 열려 있던 그룹 이름 추천 목록도 닫음(포커스가 있던 칸을 끄면 blur가 오지 않음)
  $("groupForm").querySelector("button[type=submit]").disabled = !n;
  // 기간 칸: 고른 계정의 기간이 모두 같으면 그 값을 보여 줍니다(다르면 그대로 둠)
  if (n && document.activeElement !== $("dDays")) {
    const ds = [...new Set(selKeys.filter((id) => !NOTICE_IDS.has(id)).map((id) => (trackedOf(id) || {}).days || 0))];
    if (ds.length === 1) $("dDays").value = String(ds[0]);
  }
  // 숨기기/보이기: 고른 계정이 든 모든 자리(그룹이 없으면 그 계정)가 모두 숨김이면 '보이기'
  const spots = selSpots(), allHidden = spots.length > 0 && spots.every((s) => spotFlags(s.gid, s.id).hidden);
  $("selHide").textContent = allHidden ? "다시 보이기" : "숨기기";
  $("selHide").title = (allHidden ? "다시 보이게 합니다(바로 글을 모읍니다). " : "숨깁니다(홈에 안 나옴). ") + "든 모든 그룹에서. 한 그룹에서만 숨기려면 그룹 카드의 눈 버튼을 쓰세요";
  $("gClear").title = "고른 계정을 든 모든 그룹에서 뺍니다(추적은 계속). 한 그룹에서만 빼려면 그룹 카드의 계정 옆 ×를 쓰세요";
  // 그룹 이름 칸: 고른 계정이 모두 같은 그룹들에 들어 있으면 그 이름을 흐리게 보여 줌
  const gs = [...new Set(selKeys.map((id) => groupsOf({ id }).filter((x) => x !== NOTICE_GROUP).join(", ")))];
  $("gName").placeholder = gs.length === 1 && gs[0] ? "지금: " + gs[0] + " · 넣을 그룹" : "넣을 그룹 이름";
}

function renderTracked() {
  const live = new Set(tracked.map((t) => t.id));
  selKeys = selKeys.filter((id) => live.has(id) && !NOTICE_IDS.has(id));   // 공지 계정은 고를 수 없음
  const list = $("mgList"), allBox = $("mgAll");
  if (!list) return;
  // 다시 그려도 보던 위치와 키보드 포커스를 유지합니다(수집 중에는 몇 초마다 다시 그려짐)
  const keep = list.scrollTop, keepAll = allBox ? allBox.scrollTop : 0, act = document.activeElement;
  const fk = act && (list.contains(act) || (allBox && allBox.contains(act))) ? act.dataset.k : "";
  if (typeof resTip !== "undefined") resTip.hide();
  const people = [...peopleMap().values()];
  const groups = people.filter((p) => p.gid).sort((a, b) => b.notice - a.notice || a.group.localeCompare(b.group, "ko"));   // 공지 그룹이 맨 위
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

// 그룹 숨기기/보이기(그 그룹 안의 모든 계정). 숨긴 그룹은 홈·그룹 줄에 안 나옵니다. 다른 그룹에는 영향이 없습니다.
// 서버는 어느 곳에서도 보이지 않는 계정만 모으지 않고, 다시 보이게 된 계정은 숨긴 동안 못 모은 글을 바로 모읍니다.
function setGroupsHidden(gids, hide) {
  const gs = gids.map(grpOf).filter((g) => g && g.id !== NOTICE_GID);
  if (!gs.length) return;
  if (hide) gs.forEach((g) => storySel.delete(g.id)); // 숨긴 그룹은 고른 목록에서도 뺍니다(다시 보이게 했을 때 저절로 골라져 있지 않게)
  const what = gs.length === 1 ? "‘" + gs[0].name + "’ 그룹을" : "그룹 " + gs.length + "개를";
  return setSpotsHidden(gs.flatMap((g) => g.members.map((m) => ({ gid: g.id, id: m.id }))), hide,
    what + (hide ? " 숨겼습니다. 홈에 나오지 않습니다(다른 그룹에도 든 계정은 그 그룹에서 그대로 보임)." : " 다시 보이게 했습니다."));
}

// 사용 방법: 머리줄 아래로 겹쳐 뜨므로 바깥을 누르거나 Esc로 닫습니다
document.addEventListener("click", (e) => { const h = $("mgHelp"); if (h.open && !h.contains(e.target)) h.open = false; });
document.addEventListener("keydown", (e) => { const h = $("mgHelp"); if (e.key === "Escape" && h.open) { h.open = false; h.querySelector("summary").focus(); } });
$("selClear").addEventListener("click", () => { selKeys = []; renderTracked(); });
$("dApply").addEventListener("click", () => {
  if (!selKeys.length) { needPick(); return; }
  const d = Number($("dDays").value), ids = new Set(selKeys.filter((id) => !NOTICE_IDS.has(id)));   // 공지 계정의 기간은 1개월 고정
  if (!ids.size) { toast("공지 계정의 가져올 기간은 바꿀 수 없습니다.", "error"); return; }
  commit(null, tracked.map((t) => { if (!ids.has(t.id)) return t; const c = { ...t }; if (d) c.days = d; else delete c.days; return c; }),
    "고른 계정 " + ids.size + "개의 가져올 기간을 " + (d ? daysText(d) + "(" + d + "일)" : "기본(" + winDays + "일)") + "로 정했습니다. 든 모든 그룹에서 같습니다.");
});
// 그룹에 넣기: 고른 계정을 그 그룹에 넣습니다(이미 든 다른 그룹은 그대로 → 한 계정이 여러 그룹에)
$("groupForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const name = $("gName").value.trim().slice(0, 30);
  if (!selKeys.length) { needPick(); return; }
  if (!name) { toast("넣을 그룹 이름을 적어 주세요. 그룹에서 빼려면 '모든 그룹에서 빼기'를 누르세요.", "error"); $("gName").focus(); return; }
  if (name === NOTICE_GROUP) { toast("‘" + NOTICE_GROUP + "’은 공지 계정 전용 그룹이라 쓸 수 없습니다.", "error"); return; }
  const pick = selKeys.filter((id) => !NOTICE_IDS.has(id));
  if (!pick.length) { toast("공지 계정은 다른 그룹에 넣을 수 없습니다.", "error"); return; }
  // 숨김 상태: 이미 있는 그룹이면 그 그룹을 따르고(숨긴 그룹이면 그 그룹 안에서는 숨김), 새 그룹이면 고른 계정이 모두 어디에서도 안 보일 때만 숨김
  peopleMap();
  const g0 = grpByName(name);
  const hide = g0 && g0.members.length ? g0.members.every((m) => m.hidden) : pick.every((id) => _hiddenVias.has(id));
  const add = (g) => { const have = new Set(g.members.map((m) => m.id)); return { ...g, members: [...g.members, ...pick.filter((id) => !have.has(id)).map((id) => ({ id, ...(hide ? { hidden: true } : {}) }))] }; };
  const nextG = g0 ? groupList.map((g) => (g === g0 ? add(g) : g)) : [...groupList, add({ id: newGid(), name, members: [] })];
  if (await commit(nextG, null, "계정 " + pick.length + "개를 ‘" + name + "’ 그룹에 넣었습니다." + (hide ? " (숨긴 그룹이라 그 그룹 줄에는 보이지 않습니다)" : ""))) $("gName").value = "";
});
// 모든 그룹에서 빼기: 고른 계정을 든 모든 그룹에서 뺍니다(추적은 계속, '그룹 없는 계정'이 됨). 한 그룹에서만 빼려면 그룹 카드의 ×
$("gClear").addEventListener("click", () => {
  const ids = new Set(selKeys.filter((id) => !NOTICE_IDS.has(id) && grpsOf({ id }).some((g) => g.id !== NOTICE_GID)));
  if (!ids.size) { toast("고른 계정 중 그룹에 든 계정이 없습니다.", "error"); return; }
  const gs = groupList.filter((g) => g.id !== NOTICE_GID && g.members.some((m) => ids.has(m.id)));
  commit(groupList.map((g) => (g.id !== NOTICE_GID && g.members.some((m) => ids.has(m.id)) ? { ...g, members: g.members.filter((m) => !ids.has(m.id)) } : g)), null,
    "계정 " + ids.size + "개를 " + (gs.length === 1 ? "‘" + gs[0].name + "’ 그룹" : "그룹 " + gs.length + "개") + "에서 뺐습니다.");
});
// 숨기기/다시 보이기: 고른 계정을 든 모든 그룹에서(그룹이 없으면 그 계정을). 한 그룹에서만 숨기려면 그룹 카드의 눈 버튼
$("selHide").addEventListener("click", () => {
  const spots = selSpots();
  if (!spots.length) { if (selKeys.length) toast("공지 그룹은 그룹 카드의 눈 버튼(숨김 설정)으로 바꿉니다.", "error"); else needPick(); return; }
  const hide = !spots.every((s) => spotFlags(s.gid, s.id).hidden);
  const n = new Set(spots.map((s) => s.id)).size;
  setSpotsHidden(spots, hide, "계정 " + n + "개를 " + (hide ? "숨겼습니다." : "다시 보이게 했습니다."));
});

// 그룹 이름 바꾸기(✎): 그룹 ID는 그대로라 즐겨찾기·위쪽 그룹 줄에서 고른 것·커뮤니티 기록이 그대로 이어집니다.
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

// 제거: 고른 계정을 추적 목록에서 지웁니다(그 계정으로 모은 글도 함께). 확인 창에서 한 번 더 확인합니다. 공지 계정은 지울 수 없음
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
