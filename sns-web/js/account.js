/* ---------- 계정 (/api/auth) ---------- */
let sess = "";
// 계정 버튼: 아이디 첫 글자
function setAvatarWho(uid) { $("avLetter").textContent = (uid || "?").slice(0, 1).toUpperCase(); $("menuWho").textContent = uid; $("connAcct").title = uid; }
try { sess = localStorage.getItem("snsSess") || ""; } catch (e) {}
async function api(action, body) {
  const r = await apiPost("/api/auth", Object.assign({ action, session: sess }, body || {}));
  let j;
  // JSON이 아닌 응답은 서버 꺼짐으로
  try { j = await r.json(); } catch (e) { const er = new Error("서버에 연결할 수 없습니다."); er.offline = true; throw er; }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  return j;
}
function acctSay(t, isErr) { const m = $("acctMsg"); m.textContent = t || ""; m.hidden = !t; m.className = isErr ? "error" : "hint"; }
function setSess(s) {
  sess = s || "";
  try { if (sess) localStorage.setItem("snsSess", sess); else localStorage.removeItem("snsSess"); } catch (e) {}
  document.documentElement.classList.toggle("has-sess", !!sess);
}
// 다른 탭이 저장한 세션이 따로 있는지 (있으면 이 탭의 만료된 세션을 지울 때 그것까지 지우지 않게)
function otherTabSess(used) {
  try { const s = localStorage.getItem("snsSess") || ""; return !!s && s !== used; } catch (e) { return false; }
}
// 로그인 후: 화면 전환 + 서버 연결
// 다른 아이디면 그 아이디 저장값으로 다시 열기
async function afterLogin(uid, info) {
  if (uid !== UID0) {
    let saved = false;
    try { localStorage.setItem("snsUid", uid); saved = localStorage.getItem("snsUid") === uid; } catch (e) {}
    if (saved) { location.reload(); return; }
  }
  // 같은 아이디로 다시 가입한 계정이면(가입 시각이 다름) 이 기기에 남은 예전 계정 저장값 버림
  const born = String((info && info.createdAt) || ""), had = lsGet("snsBorn", "");
  if (born && had !== born) {
    if (had) try { PER_USER_KEYS.forEach((k) => localStorage.removeItem(ukey(k))); } catch (e) {}
    lsSet("snsBorn", born);
    if (had && lsGet("snsBorn", "") === born) { location.reload(); return; }
  }
  $("acctForm").hidden = true; $("acctUser").hidden = false; $("acctWho").textContent = uid + " 로그인됨";
  $("connAcct").hidden = false; setAvatarWho(uid); $("connOut").textContent = "로그아웃";
  acctSay("");
  setAdmin(!!(info && info.admin));
  pullSeen();
  await connect(true);
  if (info && info.mustChange) askNewPassword();
}
// 비밀번호 초기화된 계정: 바꾸라고 안내
function askNewPassword() {
  $("acctModal").hidden = false;
  const m = $("pwMsg");
  m.textContent = "관리자가 비밀번호를 초기화했습니다. 지금 비밀번호(초기화된 값)를 넣고 새 비밀번호로 바꿔 주세요.";
  m.hidden = false; m.className = "error";
  $("pwOld").focus();
}
async function initAccount() {
  $("acct").hidden = false;
  // 세션이 끝나 돌아온 이유 표시
  try { const m = sessionStorage.getItem("snsAuthMsg"); if (m) { sessionStorage.removeItem("snsAuthMsg"); acctSay(m, true); if (UID0) $("acctEmail").value = UID0; } } catch (e) {}
  $("acctForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    acctSay("");
    const btns = $("acctForm").querySelectorAll("button");
    btns.forEach((b) => { b.disabled = true; });
    try {
      const j = await api("login", { id: $("acctEmail").value.trim(), password: $("acctPw").value });
      $("acctPw").value = "";
      setSess(j.session);
      await afterLogin(j.id, j);
    } catch (e) { acctSay(e.message, true); }
    finally { btns.forEach((b) => { b.disabled = false; }); }
  });
  // 가입 창 (가입만, 로그인은 따로)
  const suSay = (t) => { const m = $("suMsg"); m.textContent = t || ""; m.hidden = !t; m.className = "error"; };
  const closeSignup = () => { $("suModal").hidden = true; ["suPw", "suPw2"].forEach((i) => { $(i).value = ""; }); suSay(""); };
  $("acctSignup").addEventListener("click", () => {
    $("suModal").hidden = false; suSay("");
    $("suId").value = $("acctEmail").value.trim();
    ($("suId").value ? $("suPw") : $("suId")).focus();
  });
  $("suX").addEventListener("click", closeSignup);
  $("suCancel").addEventListener("click", closeSignup);
  $("suModal").addEventListener("click", (e) => { if (e.target === $("suModal")) closeSignup(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("suModal").hidden) closeSignup(); });
  $("suForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if ($("suPw").value !== $("suPw2").value) { suSay("비밀번호 두 칸이 서로 다릅니다."); $("suPw2").focus(); return; }
    suSay(""); $("suOk").disabled = true;
    try {
      const j = await api("signup", { id: $("suId").value.trim(), password: $("suPw").value });
      // 새 계정은 첫 로그인 때 사용 설명
      try { localStorage.setItem("snsTourNew", j.id); } catch (e) {}
      closeSignup();
      $("acctEmail").value = j.id; $("acctPw").value = "";
      acctSay("");
      toast("‘" + j.id + "’ 계정을 만들었습니다. 로그인해 주세요.");
      $("acctPw").focus();
    } catch (e) { suSay(e.message); }
    finally { $("suOk").disabled = false; }
  });
  const doLogout = async () => {
    if (seenQueue.size) await flushSeen().catch(() => {});
    if (sess) { try { await api("logout"); } catch (e) {} }
    setSess("");
    try { localStorage.removeItem("snsUid"); } catch (e) {} // 이 아이디 저장값은 남겨 둠
    location.reload();
  };
  $("acctOut").addEventListener("click", doLogout);
  $("connOut").addEventListener("click", doLogout);
  // 계정 관리 (비밀번호 변경·계정 삭제)
  const say = (id, t, err) => { const m = $(id); m.textContent = t || ""; m.hidden = !t; m.className = err ? "error" : "hint"; };
  const openAcct = () => { $("acctModal").hidden = false; say("pwMsg", ""); say("delMsg", ""); };
  const closeAcct = () => { $("acctModal").hidden = true; };
  $("menuSettings").addEventListener("click", openAcct);
  $("amX").addEventListener("click", closeAcct);
  $("acctModal").addEventListener("click", (e) => { if (e.target === $("acctModal")) closeAcct(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAcct(); });
  $("pwForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if ($("pwNew").value !== $("pwNew2").value) { say("pwMsg", "새 비밀번호 두 칸이 서로 다릅니다.", true); return; }
    try {
      const j = await api("changePassword", { password: $("pwOld").value, newPassword: $("pwNew").value });
      setSess(j.session);
      $("pwOld").value = $("pwNew").value = $("pwNew2").value = "";
      say("pwMsg", "비밀번호를 변경했습니다.");
    } catch (e) { say("pwMsg", e.message, true); }
  });
  let delArmed = 0;
  // Enter로 새로고침되지 않게 form으로
  $("delForm").addEventListener("submit", (ev) => ev.preventDefault());
  $("delBtn").addEventListener("click", async () => {
    if (!$("delPw").value) { say("delMsg", "비밀번호를 입력하세요.", true); return; }
    if (!delArmed) { // 두 번 눌러야 삭제
      $("delBtn").textContent = "정말 삭제하려면 한 번 더";
      delArmed = setTimeout(() => { delArmed = 0; $("delBtn").textContent = "계정 삭제"; }, 5000);
      return;
    }
    clearTimeout(delArmed); delArmed = 0; $("delBtn").textContent = "계정 삭제";
    try {
      await api("deleteAccount", { password: $("delPw").value });
      try { PER_USER_KEYS.forEach((k) => localStorage.removeItem(ukey(k))); ["snsSess", "snsUid"].forEach((k) => localStorage.removeItem(k)); } catch (e) {}
      location.reload();
    } catch (e) { say("delMsg", e.message, true); }
  });
  if (sess) {
    // 저장된 로그인 확인 중에 새로 로그인했으면 옛 결과 무시
    const used = sess;
    try { const j = await api("me"); if (sess === used) await afterLogin(j.id, j); }
    catch (e) {
      if (sess !== used) return;
      if (e && e.offline) {
        // 서버 꺼짐: 로그인 유지
        $("acctForm").hidden = true; $("acctUser").hidden = false; $("connAcct").hidden = false; $("connOut").textContent = "로그아웃";
        $("acctWho").textContent = (UID0 ? UID0 + " " : "") + "로그인됨 (지금은 서버에 연결할 수 없습니다. 다시 켜지면 자동으로 이어집니다)";
        if (UID0) setAvatarWho(UID0);
        toast("지금은 서버에 연결할 수 없습니다. 서버가 다시 켜지면 자동으로 이어집니다.", "error");
        serverDown = true; renderList();
        connect(false);
      } else if (otherTabSess(used)) location.reload();   // 다른 탭의 새 세션으로
      else { setSess(""); if (e && e.message) acctSay("로그인이 만료되었습니다. 다시 로그인해 주세요.", true); }
    }
  }
}
initAccount();

