/* ---------- 계정 : 아이디·비밀번호 로그인(서버 /api/auth) ---------- */
let sess = "";
// 오른쪽 위 계정 버튼: 아이디 첫 글자를 보여 줍니다.
function setAvatarWho(uid) { $("avLetter").textContent = (uid || "?").slice(0, 1).toUpperCase(); $("menuWho").textContent = uid; $("connAcct").title = uid; }
try { sess = localStorage.getItem("snsSess") || ""; } catch (e) {}
async function api(action, body) {
  const r = await apiPost("/api/auth", Object.assign({ action, session: sess }, body || {}));
  let j;
  // JSON이 아닌 응답(ngrok 오류 화면 등)은 서버 PC가 꺼져 있는 것으로 봅니다(로그인 상태는 유지).
  try { j = await r.json(); } catch (e) { const er = new Error("서버에 연결할 수 없습니다."); er.offline = true; throw er; }
  if (!j.ok) throw new Error(j.error || "요청에 실패했습니다.");
  return j;
}
function acctSay(t, isErr) { const m = $("acctMsg"); m.textContent = t || ""; m.hidden = !t; m.className = isErr ? "error" : "hint"; }
function setSess(s) {
  sess = s || "";
  try { if (sess) localStorage.setItem("snsSess", sess); else localStorage.removeItem("snsSess"); } catch (e) {}
  document.documentElement.classList.toggle("has-sess", !!sess);   // 로그인이 없으면 로그인 창이 보이게(style.css)
}
// 로그인되면 화면을 로그인 상태로 바꾸고 서버에 연결합니다(글·추적 계정은 서버에 있습니다).
// 이 브라우저에 마지막으로 로그인했던 아이디와 다르면, 그 아이디의 저장값(본 글 기록·사진·즐겨찾기)을 쓰도록 한 번 다시 엽니다.
async function afterLogin(uid, info) {
  if (uid !== UID0) {
    let saved = false;
    try { localStorage.setItem("snsUid", uid); saved = localStorage.getItem("snsUid") === uid; } catch (e) {}
    if (saved) { location.reload(); return; } // 저장소를 못 쓰는 브라우저(사생활 보호 모드 등)는 다시 열지 않고 그대로 씁니다
  }
  $("acctForm").hidden = true; $("acctUser").hidden = false; $("acctWho").textContent = uid + " 로그인됨";
  $("connAcct").hidden = false; setAvatarWho(uid); $("connOut").textContent = "로그아웃";
  acctSay("");
  setAdmin(!!(info && info.admin)); // 관리자면 왼쪽에 '관리' 탭(js/admin.js)
  pullSeen();
  await connect(true);
  if (info && info.mustChange) askNewPassword();
}
// 관리자가 비밀번호를 초기화한 계정: 로그인하면 계정 관리 창을 열어 새 비밀번호로 바꾸라고 안내합니다.
function askNewPassword() {
  $("acctModal").hidden = false;
  const m = $("pwMsg");
  m.textContent = "관리자가 비밀번호를 초기화했습니다. 지금 비밀번호(초기화된 값)를 넣고 새 비밀번호로 바꿔 주세요.";
  m.hidden = false; m.className = "error";
  $("pwOld").focus();
}
async function initAccount() {
  $("acct").hidden = false;
  // 세션이 끝나 로그인 화면으로 돌아온 경우 그 이유를 보여 줍니다.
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
  // 가입 창: 가입만 하고 로그인은 하지 않습니다. 가입하면 알림을 띄우고 로그인 칸에 아이디를 채워 둡니다(비밀번호는 사용자가 직접)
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
      // 새로 만든 계정: 그 아이디로 처음 로그인하면 사용 설명을 한 번 띄웁니다(ui.js)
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
    if (seenQueue.size) await flushSeen().catch(() => {}); // 아직 안 보낸 본 글 기록을 먼저 보냅니다
    if (sess) { try { await api("logout"); } catch (e) {} }
    setSess("");
    try { localStorage.removeItem("snsUid"); } catch (e) {} // 이 아이디의 저장값은 남겨 두고(다시 로그인하면 이어서 씀), 다음 로그인 아이디로 전환
    location.reload();
  };
  $("acctOut").addEventListener("click", doLogout);
  $("connOut").addEventListener("click", doLogout);
  // 계정 관리(비밀번호 변경 · 계정 삭제)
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
  // 비밀번호 칸을 다른 입력칸(검색창 등)과 따로 묶어 두려고 form으로 감쌌습니다. Enter로 페이지가 새로 고쳐지지 않게
  $("delForm").addEventListener("submit", (ev) => ev.preventDefault());
  $("delBtn").addEventListener("click", async () => {
    if (!$("delPw").value) { say("delMsg", "비밀번호를 입력하세요.", true); return; }
    if (!delArmed) { // 두 번 눌러야 삭제합니다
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
    // 저장된 로그인을 확인하는 사이에 사용자가 새로 로그인했으면(느린 연결에서 생길 수 있음), 늦게 온 옛 확인 결과는 무시합니다.
    // (예전에는 옛 세션의 '만료' 응답이 방금 받은 새 세션까지 지워, 새로고침하면 로그아웃되어 있었음)
    const used = sess;
    try { const j = await api("me"); if (sess === used) await afterLogin(j.id, j); }
    catch (e) {
      if (sess !== used) return;
      if (e && e.offline) {
        // 서버가 꺼져 있거나 닿지 않을 때: 로그인 상태는 유지하고, 서버가 다시 켜지면 자동으로 이어집니다(아래 connect의 반복 확인).
        $("acctForm").hidden = true; $("acctUser").hidden = false; $("connAcct").hidden = false; $("connOut").textContent = "로그아웃";
        $("acctWho").textContent = (UID0 ? UID0 + " " : "") + "로그인됨 (지금은 서버에 연결할 수 없습니다. 다시 켜지면 자동으로 이어집니다)";
        if (UID0) setAvatarWho(UID0);
        toast("지금은 서버에 연결할 수 없습니다. 서버가 다시 켜지면 자동으로 이어집니다.", "error");   // 로그인 창 대신 알림으로(홈 화면은 그대로)
        serverDown = true; renderList();
        connect(false);
      } else { setSess(""); if (e && e.message) acctSay("로그인이 만료되었습니다. 다시 로그인해 주세요.", true); }
    }
  }
}
initAccount();

