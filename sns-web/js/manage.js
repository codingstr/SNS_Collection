/* ---------- 추적 계정 관리 화면 ----------
   위: 그룹마다 카드 하나(공지 그룹이 맨 위). 그룹 이름을 누르면 그 그룹의 계정이 한꺼번에 골라지고(다시 누르면 풀림),
       계정 줄은 한 줄로 접혀 있고 오른쪽 버튼(+N)으로 펼칩니다. 한 계정이 여러 그룹에 들 수 있습니다(list.js의 groupsOf).
   아래: '전체 계정' — 그룹과 관계없이 모든 계정(많으면 스크롤). 마우스를 올리면 든 그룹을 말풍선으로 보여 줍니다.
       고르기는 위·아래가 같은 선택(selIds)이라 한쪽에서 고르면 다른 쪽도 골라져 보입니다.
   맨 아래 막대에서 고른 계정에: 가져올 기간 · 그룹에 넣기(넣어 둔 다른 그룹은 그대로)/그룹 해제 · 그룹 숨기기/보이기 · 제거.
   그룹 카드 오른쪽: ☆ 즐겨찾기, ✎ 이름 바꾸기, 눈 버튼 숨기기/보이기, 그룹 삭제(계정은 남음).
   그룹 안 계정 옆: 눈 버튼(그 계정만 숨기기, 유튜브는 종류별 숨김 창), ×(그 그룹에서 빼기).
   공지 그룹: 지울 수 없고 이름·계정을 바꿀 수 없음. 눈 버튼은 보기 방식(완전 숨김·새 공지가 있을 때만·상시)과 맨 위 표시를 정하는 창을 엽니다.
   (사람(그룹) 계산은 list.js의 peopleMap) */

const accName = (t) => (t.kind === "feed" ? FEED[t.platform] : t.handle ? "@" + t.handle : t.channelId || t.resolveUrl || "");
const daysText = (d) => ({ 7: "1주", 14: "2주", 30: "1개월", 60: "2개월" })[d] || "기본";
const ICONS = {
  rename: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  shown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  hidden: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M4 4l16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  // 일부만 숨김(유튜브 계정에서 일반 영상·쇼츠·게시물 중 일부를 끔, 공지 그룹을 '새 공지가 있을 때만'으로): 숨김의 사선 대신 가로줄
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
// 주어진 계정들이 모두 골라져 있으면 모두 풀고, 아니면 모두 고릅니다(그룹 이름 누르기 · 계정 하나 누르기)
function toggleIds(ids) {
  const allOn = ids.length > 0 && ids.every((id) => selIds.includes(id));
  selIds = allOn ? selIds.filter((id) => !ids.includes(id)) : selIds.concat(ids.filter((id) => !selIds.includes(id)));
  renderTracked();
}
// 고른 계정이 속한 그룹들(공지 그룹은 빼고: 공지는 숨김 설정 창으로만 바꿈)
function selectedPeople() {
  const set = new Set(selIds);
  return [...peopleMap().values()].filter((p) => !p.notice && [...p.ids].some((id) => set.has(id)));
}
const userAccs = () => tracked.filter((t) => t.kind !== "feed" && !isNotice(t));

// 즐겨찾기 버튼(☆/★). 즐겨찾기는 그룹(사람) 이름 단위입니다(list.js의 favs).
function favBtn(name, label) {
  const on = favs.has(name);
  return iconBtn(on ? "faved" : "fav", label + " 즐겨찾기 " + (on ? "해제" : "추가"), "f:" + name, () => { toggleFav(name); renderTracked(); });
}
// 계정의 눈 버튼: 유튜브는 종류별 숨김 창, 나머지는 그 계정만 숨기기/보이기
function eyeBtn(t, where) {
  const name = accName(t);
  if (t.platform === "youtube") {
    const part = !t.hidden && t.ytOff && t.ytOff.length;
    const lbl = name + " 유튜브 숨김 설정" + (t.hidden ? " (숨김)" : part ? " (" + t.ytOff.map((k) => YT_KIND_LABEL[k]).join("·") + " 숨김)" : "");
    return iconBtn(t.hidden ? "hidden" : part ? "part" : "shown", lbl, "ey" + where + ":" + t.id, () => ytHideBox(t));
  }
  return iconBtn(t.hidden ? "hidden" : "shown", name + (t.hidden ? " 다시 보이게 하기" : " 숨기기(이 계정만)"), "ea" + where + ":" + t.id, () => setAcctHidden(t, !t.hidden));
}
// 계정 하나. group: 그룹 카드 안이면 그 그룹 이름(옆에 눈·'그룹에서 빼기'), all: 아래 '전체 계정' 목록(옆에 눈·☆(그룹 없는 계정)·'추적 목록에서 제거')
function accChip(t, { group, all } = {}) {
  const on = selIds.includes(t.id), notice = isNotice(t);
  const b = el("button", {
    type: "button", class: "mg-acc" + (on ? " sel" : "") + (t.hidden ? " off" : ""), "aria-pressed": String(on),
    "aria-label": PLATFORM[t.platform] + " " + accName(t) + ", 가져올 기간 " + daysText(t.days) + (t.hidden ? ", 숨김" : ""),
  }, [el("span", { class: "mg-pi" }, [pIcon(t.platform)]), el("span", { class: "mg-an", text: accName(t) }), el("span", { class: "mg-ad", text: daysText(t.days) })]);
  b.dataset.k = (all ? "A:" : "a:" + (group || "") + ":") + t.id;
  b.addEventListener("click", () => toggleIds([t.id]));
  const name = accName(t), tools = [];
  if (!notice) {   // 공지 계정은 공지 그룹의 숨김 설정 창으로만 바꿉니다
    tools.push(eyeBtn(t, all ? "A" : group));
    if (group) tools.push(iconBtn("out", name + " 계정을 ‘" + group + "’ 그룹에서 빼기", "x:" + group + ":" + t.id, () => removeFromGroup(t, group)));
    else if (all) {
      if (!groupsOf(t).length) tools.push(favBtn(personKey(t), name));
      tools.push(iconBtn("out", name + " 계정을 추적 목록에서 제거", "d:" + t.id, () => askRemoveOne(t)));
    }
  }
  const wrap = el("span", { class: "mg-accwrap" + (t.hidden ? " off" : "") + (notice ? " notice" : "") }, [b, ...tools]);
  if (all) {
    // '전체 계정': 마우스를 올리면 든 그룹을 말풍선으로(계정 찾기의 설명 말풍선과 같은 모양)
    const gs = groupsOf(t);
    const tip = name + "\n" + (gs.length ? "그룹: " + gs.join(", ") : "그룹 없음");
    const show = () => resTip.show(wrap, tip), hide = () => { if (resTip.isFor(wrap)) resTip.hide(); };
    wrap.addEventListener("mouseenter", show); wrap.addEventListener("mouseleave", hide);
    b.addEventListener("focus", show); b.addEventListener("blur", hide);
  }
  return wrap;
}

// 계정 하나만 숨기기/보이기. 숨긴 계정은 홈에 안 나오고 서버도 모으지 않습니다.
async function setAcctHidden(t, hide) {
  if (isNotice(t)) return;
  const before = tracked;
  tracked = tracked.map((x) => { if (x.id !== t.id) return x; const c = { ...x }; if (hide) c.hidden = true; else delete c.hidden; return c; });
  renderTracked(); renderList();
  try {
    await saveTracked();
    if (hide) toast(accName(t) + " 계정을 숨겼습니다. 홈에 나오지 않고, 숨긴 동안은 글도 모으지 않습니다.");
    else { toast(accName(t) + " 계정을 다시 보이게 했습니다 · 숨긴 동안 못 모은 글을 모으는 중입니다."); await call("checkNow", { only: t.id }).catch(() => {}); }
  } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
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
// 유튜브 계정 숨김 설정 창: 일반 영상·쇼츠·게시물을 따로 켜고 끕니다.
// 끈 종류는 홈에 나오지 않고 서버도 그 탭을 모으지 않습니다(추적 계정의 ytOff). 셋 다 끄면 계정을 숨긴 것과 같습니다(hidden).
function ytHideBox(t) {
  const was = new Set(t.hidden ? ["video", "short", "post"] : t.ytOff || []);
  const KINDS = [["video", "일반 영상", "채널의 동영상 탭"], ["short", "쇼츠", "세로 짧은 영상"], ["post", "게시물", "커뮤니티 게시물(사진·글·투표)"]];
  const boxes = {};
  const rows = KINDS.map(([k, label, desc]) => {
    const cb = el("input", { type: "checkbox", role: "switch", "aria-label": label + " 보이기·수집" });
    cb.checked = !was.has(k); boxes[k] = cb;
    return el("label", { class: "yh-row" }, [el("span", { class: "yh-t" }, [el("b", { text: label }), el("small", { text: desc })]), cb]);
  });
  const note = el("p", { class: "hint yh-note" });
  const sync = () => {
    const n = KINDS.filter(([k]) => boxes[k].checked).length;
    note.textContent = n ? "켠 종류만 홈에 보이고 서버가 모읍니다. 끈 종류는 숨기고 모으지 않습니다." : "모두 끄면 이 계정을 숨긴 것과 같습니다(홈에 안 나오고 글도 모으지 않음).";
  };
  Object.values(boxes).forEach((cb) => cb.addEventListener("change", sync));
  sync();
  settingsBox("yt", accName(t) + " 숨김 설정", [el("p", { class: "hint", text: "유튜브 채널에서 볼 종류를 고르세요." }), el("div", { class: "yh-rows" }, rows), note], async () => {
    const off = KINDS.map(([k]) => k).filter((k) => !boxes[k].checked);
    const hide = off.length === KINDS.length;
    const cur = trackedOf(t.id);
    if (!cur) return;
    const now = new Set(cur.hidden ? KINDS.map(([k]) => k) : cur.ytOff || []);
    if (off.length === now.size && off.every((k) => now.has(k))) return;   // 바뀐 것 없음
    const turnedOn = [...now].filter((k) => !off.includes(k));
    const before = tracked;
    tracked = tracked.map((y) => {
      if (y.id !== t.id) return y;
      const c = { ...y };
      delete c.ytOff;
      if (hide) c.hidden = true; else { delete c.hidden; if (off.length) c.ytOff = off; }
      return c;
    });
    renderTracked(); renderList();
    try {
      await saveTracked();
      const name = accName(t);
      if (hide) toast(name + " 계정을 숨겼습니다. 홈에 나오지 않고, 숨긴 동안은 글도 모으지 않습니다.");
      else toast(name + ": " + (off.length ? off.map((k) => YT_KIND_LABEL[k]).join("·") + "은(는) 숨기고 모으지 않습니다." : "모든 종류를 보이고 모읍니다.") + (turnedOn.length ? " 다시 켠 종류를 모으는 중입니다." : ""));
      if (turnedOn.length && !hide) await call("checkNow", { only: t.id }).catch(() => {});
    } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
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
  settingsBox("nb", "공지 그룹 설정", [el("p", { class: "hint", text: "패치 노트 같은 운영 공지가 올라오는 그룹입니다. 지울 수는 없고, 보이는 방식만 정할 수 있습니다." }), el("div", { class: "yh-rows" }, radios), el("div", { class: "yh-rows" }, [topRow])], async () => {
    const r = radios.map((x) => x.querySelector("input")).find((x) => x.checked);
    const mode = r ? r.value : "off", ntop = top.checked;
    if (mode === cur.mode && ntop === cur.top) return;
    const before = tracked;
    tracked = tracked.map((t) => {
      if (!isNotice(t)) return t;
      const c = { ...t, nmode: mode };
      if (ntop) c.ntop = true; else delete c.ntop;
      if (mode === "off") c.hidden = true; else delete c.hidden;   // 완전 숨김일 때만 모으지 않음
      return c;
    });
    renderTracked(); renderList();
    try {
      await saveTracked();
      toast("공지 그룹: " + NOTICE_MODES.find((m) => m[0] === mode)[1] + (ntop ? " · 맨 위 표시" : ""));
      if (cur.mode === "off" && mode !== "off") for (const id of NOTICE_IDS) await call("checkNow", { only: id }).catch(() => {});
    } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
  });
}
// 계정 하나를 그룹 하나에서 뺍니다(추적은 계속. 다른 그룹에 든 계정이면 그 그룹에는 남음).
async function removeFromGroup(t, group) {
  if (isNotice(t)) return;
  const before = tracked;
  tracked = tracked.map((x) => (x.id === t.id ? withoutGroup(x, group) : x));
  renderTracked(); renderList();
  try { await saveTracked(); toast(accName(t) + " 계정을 ‘" + group + "’ 그룹에서 뺐습니다."); } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
}
// 그룹 삭제: 그룹만 없애고 계정은 그대로(다른 그룹에 든 계정은 그 그룹에, 아니면 그룹 없는 계정으로). 즐겨찾기·고른 그룹·사진 고른 것도 정리합니다.
async function deleteGroup(group) {
  if (group === NOTICE_GROUP) return;
  const n = tracked.filter((t) => groupsOf(t).includes(group)).length;
  const ok = await confirmBox({ title: "그룹을 삭제할까요?", text: "‘" + group + "’ 그룹이 없어지고, 그 안의 계정 " + n + "개는 추적 목록에 그대로 남습니다(다른 그룹에 든 계정은 그 그룹에 남음).", ok: "그룹 삭제", cls: "danger" });
  if (!ok) return;
  const before = tracked;
  tracked = tracked.map((t) => (groupsOf(t).includes(group) ? withoutGroup(t, group) : t));
  if (favs.has(group)) { favs.delete(group); saveFavs(); }
  storySel.delete(group);
  if (personFocus === group) { personFocus = ""; personPlat = ""; }
  if (picPick[group]) { delete picPick[group]; savePics(); }
  mgOpen.delete(group);
  selIds = [];
  renderTracked(); renderList();
  try { await saveTracked(); toast("‘" + group + "’ 그룹을 삭제했습니다. 계정은 그대로 남아 있습니다."); } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
}
// 계정 하나를 추적 목록에서 지웁니다(확인 창).
async function askRemoveOne(t) {
  if (isNotice(t)) return;
  const ok = await confirmBox({ title: "계정을 제거할까요?", text: PLATFORM[t.platform] + " " + accName(t) + " 계정을 추적 목록에서 지웁니다. 이 계정으로 모은 글도 함께 지워집니다.", ok: "제거", cls: "danger" });
  if (ok) await removeTrackedIds([t.id]);
}

// 펼쳐 둔 그룹 이름(다시 그려도 유지)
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
}
if (window.ResizeObserver) { const ro = new ResizeObserver(() => fitFolds()); const ml = $("mgList"); if (ml) ro.observe(ml); }

function groupCard(p) {
  const accs = personAccounts(p, true), ids = accs.map((t) => t.id), group = p.name, notice = p.notice;
  const nSel = ids.filter((id) => selIds.includes(id)).length, all = nSel === ids.length;
  const days = [...new Set(accs.map((t) => t.days || 0))];
  const nOff = p.hidden ? 0 : accs.filter((t) => t.hidden).length;   // 그룹은 보이는데 따로 숨긴 계정 수
  const nc = notice ? noticeConf() : null;
  const meta = notice ? "공지 · " + NOTICE_MODES.find((m) => m[0] === nc.mode)[1] + (nc.top ? " · 맨 위" : "") : "계정 " + ids.length + (nOff ? " · 숨김 " + nOff : "") + " · " + (days.length === 1 ? daysText(days[0]) : "기간 섞임");
  const sel = el("button", {
    type: "button", class: "mg-gsel", "aria-pressed": String(all),
    "aria-label": "‘" + group + "’ 그룹의 계정 " + ids.length + "개 " + (all ? "모두 풀기" : "모두 고르기"),
  }, [
    el("span", { class: "mg-check" + (all ? " on" : nSel ? " part" : ""), "aria-hidden": "true" }),
    picFace(accs.find((t) => picMap[t.id]) || accs[0], group, "pface"),
    el("span", { class: "mg-gtext" }, [el("span", { class: "mg-gname", text: group }), el("span", { class: "mg-gmeta", text: meta })]),
  ]);
  sel.dataset.k = "g:" + p.name;
  sel.addEventListener("click", () => toggleIds(ids));
  const head = el("div", { class: "mg-ghead" }, [sel]);
  if (notice) {
    // 공지 그룹: 이름 바꾸기·삭제 없음. 눈 버튼은 보기 방식 설정 창
    head.appendChild(favBtn(p.name, "‘" + group + "’"));
    head.appendChild(iconBtn(nc.mode === "off" ? "hidden" : nc.mode === "new" ? "part" : "shown", "공지 그룹 숨김 설정", "n:" + p.name, noticeBox));
  } else {
    if (p.hidden) head.appendChild(el("span", { class: "mg-badge", text: "숨김 · 수집 안 함" }));
    head.appendChild(favBtn(p.name, "‘" + group + "’"));
    head.appendChild(iconBtn("rename", "‘" + group + "’ 그룹 이름 바꾸기", "r:" + p.name, () => openRename(group)));
    head.appendChild(iconBtn(p.hidden ? "hidden" : "shown", "‘" + group + "’ 그룹 " + (p.hidden ? "다시 보이게 하기" : "숨기기"), "e:" + p.name, () => setPeopleHidden([p.name], !p.hidden)));
    head.appendChild(iconBtn("ungroup", "‘" + group + "’ 그룹 삭제(계정은 남음)", "u:" + p.name, () => deleteGroup(group)));
  }
  // 계정 줄: 한 줄로 접어 두고, 넘치면 오른쪽 버튼(+N)으로 펼칩니다
  const row = el("div", { class: "mg-accs" }, accs.map((t) => accChip(t, { group: notice ? "" : group })));
  const more = el("button", { type: "button", class: "mg-more", hidden: "" }, [el("span", { text: "" })]);
  more.insertAdjacentHTML("beforeend", ICONS.fold);
  more.dataset.k = "o:" + p.name;
  const fold = el("div", { class: "mg-fold" + (mgOpen.has(p.name) ? " open" : "") }, [row, more]);
  more.addEventListener("click", (e) => { e.stopPropagation(); fold.classList.toggle("open"); if (fold.classList.contains("open")) mgOpen.add(p.name); else mgOpen.delete(p.name); fitFolds(); });
  return el("section", { class: "mg-group" + (p.hidden ? " off" : "") + (nSel ? " has-sel" : "") + (notice ? " notice" : "") }, [head, fold]);
}

// 아래 '전체 계정': 그룹과 관계없이 모든 계정(공지 계정은 빼고: 공지 그룹 카드에서만). 계정이 많으면 이 칸만 스크롤
function allCard() {
  const accs = userAccs().sort((a, b) => PIC_ORDER.indexOf(a.platform) - PIC_ORDER.indexOf(b.platform) || accName(a).localeCompare(accName(b)));
  const ids = accs.map((t) => t.id);
  const nSel = ids.filter((id) => selIds.includes(id)).length, all = ids.length > 0 && nSel === ids.length;
  const sel = el("button", { type: "button", class: "mg-gsel", "aria-pressed": String(all), "aria-label": "전체 계정 " + ids.length + "개 " + (all ? "모두 풀기" : "모두 고르기") }, [
    el("span", { class: "mg-check" + (all ? " on" : nSel ? " part" : ""), "aria-hidden": "true" }),
    el("span", { class: "mg-gtext" }, [el("span", { class: "mg-gname", text: "전체 계정" }), el("span", { class: "mg-gmeta", text: "계정 " + userAccs().length + (nSel ? " · " + nSel + "개 선택" : "") + " · 마우스를 올리면 든 그룹" })]),
  ]);
  sel.dataset.k = "g:*all";
  sel.addEventListener("click", () => toggleIds(ids));
  // 처음에는 접혀 있고(계정이 하나도 안 보임), 오른쪽 버튼으로 펼칩니다. 펼친 상태는 이 화면을 다시 그려도 유지
  const fold = el("button", { type: "button", class: "mg-more mg-allfold", "aria-expanded": String(mgAllOpen), "aria-label": mgAllOpen ? "전체 계정 접기" : "전체 계정 펼치기" }, [el("span", { text: mgAllOpen ? "접기" : "펼치기" })]);
  fold.insertAdjacentHTML("beforeend", ICONS.fold);
  fold.dataset.k = "o:*all";
  fold.addEventListener("click", () => { mgAllOpen = !mgAllOpen; renderTracked(); });
  $("mgAll").classList.toggle("open", mgAllOpen);
  return [el("div", { class: "mg-ghead" }, [sel, fold]), ...(mgAllOpen ? [el("div", { class: "mg-accs mg-allaccs" }, accs.map((t) => accChip(t, { all: true })))] : [])];
}
let mgAllOpen = false;   // 아래 '전체 계정'을 펼쳤는지(처음에는 접힘)

function renderSelBar() {
  const info = $("selBar"), n = selIds.length;
  info.textContent = "";
  $("mgBar").classList.toggle("empty", !n);
  if (!n) info.appendChild(el("span", { class: "ph", text: "계정이나 그룹 이름을 눌러 고르세요 (여러 개 가능)" }));
  else {
    info.appendChild(el("b", { text: n + "개 계정 선택" }));
    info.appendChild(el("span", { class: "mg-selnames", text: selIds.map((id) => trackedOf(id)).filter(Boolean).map((t) => PLATFORM[t.platform] + " " + accName(t)).join(", ") }));
  }
  $("selClear").hidden = !n;
  $("selAll").hidden = !tracked.length || n === tracked.length;
  ["dApply", "selHide", "selRemove", "gClear", "dDays", "gName"].forEach((id) => { $(id).disabled = !n; });
  if (!n) { const sg = $("gName").parentElement.querySelector(".gsuggest"); if (sg) sg.hidden = true; } // 칸이 꺼지면 열려 있던 그룹 이름 추천 목록도 닫음(포커스가 있던 칸을 끄면 blur가 오지 않음)
  $("groupForm").querySelector("button[type=submit]").disabled = !n;
  // 기간 칸: 고른 계정의 기간이 모두 같으면 그 값을 보여 줍니다(다르면 그대로 둠)
  if (n && document.activeElement !== $("dDays")) {
    const ds = [...new Set(selIds.map((id) => (trackedOf(id) || {}).days || 0))];
    if (ds.length === 1) $("dDays").value = String(ds[0]);
  }
  // 그룹 숨기기/보이기: 고른 계정이 속한 그룹이 모두 숨김이면 '보이기'
  const ps = selectedPeople(), allHidden = ps.length > 0 && ps.every((p) => p.hidden);
  $("selHide").textContent = allHidden ? "그룹 보이기" : "그룹 숨기기";
  $("selHide").title = "고른 계정이 속한 그룹 전체를 " + (allHidden ? "다시 보이게 합니다(바로 글을 모읍니다)" : "숨깁니다(홈에 안 나오고 글도 모으지 않음)");
  // 그룹 이름 칸: 고른 계정이 모두 같은 그룹들에 들어 있으면 그 이름을 흐리게 보여 줌
  const gs = [...new Set(selIds.map((id) => groupsOf(trackedOf(id) || {}).join(", ")))];
  $("gName").placeholder = gs.length === 1 && gs[0] ? "지금: " + gs[0] + " · 넣을 그룹" : "넣을 그룹 이름";
}

function renderTracked() {
  selIds = selIds.filter((id) => tracked.some((t) => t.id === id));
  const list = $("mgList"), allBox = $("mgAll");
  if (!list) return;
  // 다시 그려도 보던 위치와 키보드 포커스를 유지합니다(수집 중에는 몇 초마다 다시 그려짐)
  const keep = list.scrollTop, keepAll = allBox ? allBox.scrollTop : 0, act = document.activeElement;
  const fk = act && (list.contains(act) || (allBox && allBox.contains(act))) ? act.dataset.k : "";
  if (typeof resTip !== "undefined") resTip.hide();
  const people = [...peopleMap().values()];
  const groups = people.filter((p) => p.group).sort((a, b) => b.notice - a.notice || personLabel(a).localeCompare(personLabel(b), "ko"));   // 공지 그룹이 맨 위
  const nHidden = people.filter((p) => p.hidden && !p.notice).length;
  const nGroups = groups.filter((p) => !p.notice).length;
  $("mgCount").textContent = "계정 " + userAccs().length + "/" + MAX_TRACKED + " · 그룹 " + nGroups + (nHidden ? " · 숨김 " + nHidden : "");
  list.textContent = "";
  groups.forEach((p) => list.appendChild(groupCard(p)));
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

// 그룹 숨기기/보이기(그룹의 모든 계정에 한꺼번에). 숨긴 그룹은 홈·그룹 줄에 안 나오고 서버도 수집하지 않습니다.
// 다시 보이게 하면 숨긴 동안 못 모은 글을 바로 모읍니다. 여러 그룹에 든 계정은 그 계정이 든 다른 그룹에서도 숨겨집니다.
// 공지 그룹은 숨김 설정 창으로만 바꿉니다.
async function setPeopleHidden(names, hide) {
  names = names.filter((n) => n !== NOTICE_GROUP);
  const set = new Set(names);
  const m = peopleMap();
  const labels = names.map((n) => (m.get(n) ? personLabel(m.get(n)) : n));
  const hit = (t) => t.kind !== "feed" && !isNotice(t) && keysOf(t).some((k) => set.has(k));
  const ids = tracked.filter((t) => hit(t) && !!t.hidden !== hide).map((t) => t.id);
  if (!ids.length) return;
  const before = tracked;
  if (hide) names.forEach((n) => storySel.delete(n)); // 숨긴 그룹은 고른 목록에서도 뺍니다(다시 보이게 했을 때 저절로 골라져 있지 않게)
  tracked = tracked.map((t) => {
    if (!hit(t)) return t;
    const c = { ...t };
    if (hide) c.hidden = true; else delete c.hidden;
    return c;
  });
  renderTracked(); renderList();
  const what = labels.length === 1 ? "‘" + labels[0] + "’ 그룹을" : "그룹 " + labels.length + "개를";
  try {
    await saveTracked();
    if (hide) toast(what + " 숨겼습니다. 홈에 나오지 않고, 숨긴 동안은 글도 모으지 않습니다.");
    else {
      toast(what + " 다시 보이게 했습니다 · 숨긴 동안 못 모은 글을 모으는 중입니다.");
      for (const id of ids) await call("checkNow", { only: id }).catch(() => {});
    }
  } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
}

// 고른 계정 전부에 적용합니다. skipNotice: 공지 계정은 건너뜀(그룹 바꾸기 등)
async function applyToSelected(change, skipNotice) {
  if (!selIds.length) { needPick(); return false; }
  const ids = new Set(selIds), before = tracked;
  tracked = tracked.map((t) => (ids.has(t.id) && !(skipNotice && isNotice(t)) ? change({ ...t }) : t));
  renderTracked(); renderList();
  try { await saveTracked(); return true; } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); return false; }
}

$("selAll").addEventListener("click", () => { selIds = tracked.map((t) => t.id); renderTracked(); });
$("selClear").addEventListener("click", () => { selIds = []; renderTracked(); });
$("dApply").addEventListener("click", async () => {
  const d = Number($("dDays").value), n = selIds.length;
  if (await applyToSelected((c) => { if (d) c.days = d; else delete c.days; return c; })) toast("고른 계정 " + n + "개의 가져올 기간을 " + (d ? daysText(d) + "(" + d + "일)" : "기본(" + winDays + "일)") + "로 정했습니다.");
});
// 그룹에 넣기: 고른 계정을 그 그룹에 넣습니다(이미 든 다른 그룹은 그대로 → 한 계정이 여러 그룹에)
$("groupForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const name = $("gName").value.trim().slice(0, 30);
  if (!selIds.length) { needPick(); return; }
  if (!name) { toast("넣을 그룹 이름을 적어 주세요. 그룹에서 빼려면 '그룹 해제'를 누르세요.", "error"); $("gName").focus(); return; }
  if (name === NOTICE_GROUP) { toast("‘" + NOTICE_GROUP + "’은 공지 계정 전용 그룹이라 쓸 수 없습니다.", "error"); return; }
  const pick = selIds.filter((id) => !NOTICE_IDS.has(id));
  if (!pick.length) { toast("공지 계정은 다른 그룹에 넣을 수 없습니다.", "error"); return; }
  // 숨김 상태 맞추기: 이미 있는 그룹에 넣으면 그 그룹을 따르고, 새 그룹이면 고른 계정이 모두 숨김일 때만 숨김
  const sel = new Set(pick);
  const others = tracked.filter((t) => groupsOf(t).includes(name) && !sel.has(t.id));
  const hide = others.length ? others.every((t) => t.hidden) : pick.every((id) => (trackedOf(id) || {}).hidden);
  if (await applyToSelected((c) => { const w = withGroup(c, name); if (hide) w.hidden = true; else delete w.hidden; return w; }, true)) {
    $("gName").value = "";
    toast("계정 " + pick.length + "개를 ‘" + name + "’ 그룹에 넣었습니다." + (hide ? " (숨긴 그룹이라 홈에 보이지 않고 글도 모으지 않습니다)" : ""));
  }
});
// 그룹 해제: 고른 계정을 모든 그룹에서 뺍니다(한 그룹에서만 빼려면 그룹 카드의 ×)
$("gClear").addEventListener("click", async () => {
  const n = selIds.filter((id) => !NOTICE_IDS.has(id) && groupsOf(trackedOf(id) || {}).length).length;
  if (!n) { toast("고른 계정 중 그룹에 든 계정이 없습니다.", "error"); return; }
  if (await applyToSelected((c) => withGroups(c, []), true)) toast("계정 " + n + "개를 모든 그룹에서 뺐습니다.");
});
$("selHide").addEventListener("click", () => {
  const ps = selectedPeople();
  if (!ps.length) { if (selIds.some((id) => NOTICE_IDS.has(id))) toast("공지 그룹은 그룹 카드의 눈 버튼(숨김 설정)으로 바꿉니다.", "error"); else needPick(); return; }
  setPeopleHidden(ps.map((p) => p.name), !ps.every((p) => p.hidden));
});

// 그룹 이름 바꾸기(✎): 그 그룹의 모든 계정 이름이 바뀝니다(즐겨찾기·위쪽 그룹 줄에서 고른 것도 따라감).
const gmClose = () => { $("gmModal").hidden = true; };
function openRename(group) {
  const sel = $("gmSel"), inp = $("gmName"), cnt = new Map();
  userAccs().forEach((t) => groupsOf(t).forEach((g) => cnt.set(g, (cnt.get(g) || 0) + 1)));
  if (!cnt.size) return;
  sel.textContent = "";
  cnt.forEach((n, name) => sel.appendChild(el("option", { value: name, text: name + " (" + n + "개 계정)" })));
  sel.value = cnt.has(group) ? group : sel.options[0].value;
  inp.value = sel.value; $("gmErr").hidden = true;
  $("gmModal").hidden = false; inp.focus(); inp.select();
}
{
  const sel = $("gmSel"), inp = $("gmName"), err = $("gmErr");
  const say = (m) => { err.textContent = m; err.hidden = !m; };
  sel.addEventListener("change", () => { inp.value = sel.value; say(""); inp.focus(); inp.select(); });
  $("gmX").addEventListener("click", gmClose); $("gmCancel").addEventListener("click", gmClose);
  $("gmModal").addEventListener("click", (e) => { if (e.target === $("gmModal")) gmClose(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("gmModal").hidden) gmClose(); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("gmOk").click(); } });
  $("gmOk").addEventListener("click", async () => {
    const old = sel.value, neu = inp.value.trim().slice(0, 30);
    if (!neu) { say("새 이름을 적어 주세요."); inp.focus(); return; }
    if (neu === old) { say("현재 이름과 같습니다."); return; }
    if (neu === NOTICE_GROUP) { say("‘" + NOTICE_GROUP + "’은 공지 계정 전용 그룹 이름입니다."); return; }
    if (tracked.some((t) => groupsOf(t).includes(neu))) { say("‘" + neu + "’ 그룹이 이미 있습니다. 합치려면 계정을 골라 '그룹에 넣기'를 쓰세요."); return; }
    const before = tracked;
    tracked = tracked.map((t) => (groupsOf(t).includes(old) ? withGroups(t, groupsOf(t).map((x) => (x === old ? neu : x))) : t));
    if (favs.has(old)) { favs.delete(old); favs.add(neu); saveFavs(); }
    if (personFocus === old) personFocus = neu;
    if (storySel.has(old)) { storySel.delete(old); storySel.add(neu); } // 위쪽 그룹 줄에서 고른 그룹도 따라감
    if (picPick[old]) { picPick[neu] = picPick[old]; delete picPick[old]; savePics(); } // 이름 옆 사진 고른 것도 따라감
    if (mgOpen.has(old)) { mgOpen.delete(old); mgOpen.add(neu); }
    gmClose(); renderTracked(); renderList();
    try { await saveTracked(); toast("‘" + old + "’ 그룹 이름을 ‘" + neu + "’(으)로 바꿨습니다."); } catch (e) { tracked = before; renderTracked(); renderList(); showErr(e); }
  });
}

// 제거: 고른 계정을 추적 목록에서 지웁니다(그 계정으로 모은 글도 함께). 확인 창에서 한 번 더 확인합니다. 공지 계정은 지울 수 없음
const closeRm = () => { $("rmModal").hidden = true; };
$("selRemove").addEventListener("click", () => {
  if (!selIds.length) { needPick(); return; }
  const ids = selIds.filter((id) => !NOTICE_IDS.has(id));
  if (!ids.length) { toast("공지 그룹 계정은 지울 수 없습니다.", "error"); return; }
  $("rmList").textContent = ids.map((id) => trackedOf(id)).filter(Boolean).map((t) => PLATFORM[t.platform] + " " + accName(t)).join(" · ") + (ids.length < selIds.length ? " (공지 계정은 빼고)" : "");
  $("rmModal").hidden = false;
  $("rmCancel").focus();
});
$("rmX").addEventListener("click", closeRm);
$("rmCancel").addEventListener("click", closeRm);
$("rmModal").addEventListener("click", (e) => { if (e.target === $("rmModal")) closeRm(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("rmModal").hidden) closeRm(); });
$("rmOk").addEventListener("click", async () => { closeRm(); await removeTrackedIds(selIds.filter((id) => !NOTICE_IDS.has(id))); });
