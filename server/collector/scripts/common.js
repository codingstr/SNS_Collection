// 공통 수집 로직: 화면에서 글을 찾아 수집기로 보냄
// 수집기가 연 창에서는 기간 안의 글이 나올 때까지 스크롤
(function () {
  const SCAN_DELAY_MS = 1000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 한 줄로 max자까지
  function clip(text, max) {
    const t = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    return t.length > max ? t.slice(0, max - 1) + "…" : t;
  }

  // 줄바꿈 유지하며 자르기
  function clipLines(text, max) {
    const t = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n")
      .map((l) => l.replace(/[ \t ]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return t.length > max ? t.slice(0, max - 1) + "…" : t;
  }

  // 큰 수를 짧게 (1.2천, 1056만)
  function fmtCount(n) {
    if (typeof n !== "number" || !(n >= 0)) return "";
    try { return new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 }).format(n); } catch (e) { return String(n); }
  }

  // 상대 시각("3일 전") → ISO
  const UNIT_MS = {
    초: 1e3, 분: 6e4, 시간: 36e5, 일: 864e5, 주: 6048e5, 개월: 2592e6, 년: 31536e6,
    second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6,
  };

  function relativeToIso(text) {
    const s = String(text || "");
    const m =
      /(\d+)\s*(초|분|시간|일|주|개월|년)\s*전/.exec(s) ||
      /(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago/i.exec(s);
    if (!m) return "";
    const unit = UNIT_MS[m[2].toLowerCase()];
    return unit ? new Date(Date.now() - Number(m[1]) * unit).toISOString() : "";
  }

  // 수집 시작 (scan, login, search, post, collectApi는 매체별 기능)
  function start({ source, scan, login, search, post, collectApi }) {
    const seen = new Set();
    let enabled = true;
    let timer = null;
    let auto = false; // 수집기가 연 창이면 true
    let mode = ""; // deep: 지금 최신화 / shallow: 자동
    let since = 0; // 이 시각보다 오래된 글은 제외
    // 이미 모은 글이 연달아 나오면 멈춤 (고정글·리포스트 제외)
    const KNOWN_RUN = 6;
    let known = new Set(), stopKnown = false, stoppedKnown = false;
    const knownRun = (list) => {
      if (!stopKnown) return false;
      let run = 0;
      for (const it of list) {
        if (!it || !it.id || it._noStop) continue;
        run = known.has(it.id) ? run + 1 : 0;
        if (run >= KNOWN_RUN) return true;
      }
      return false;
    };
    let helloTries = 0;
    let collecting = false;
    let found = 0; // 진단용
    let sentCount = 0;
    // 닿은 가장 오래된 글 시각 (로딩이 멈췄을 때 범위 기억용)
    let oldest = 0;
    const noteOldest = (item) => {
      if (!item || item._noStop || !item.publishedAt) return;
      const t = Date.parse(item.publishedAt);
      if (t && (!oldest || t < oldest)) oldest = t;
    };

    // 로그인 여부 알림 (한 번만)
    let loginSent = false;
    async function reportLogin() {
      if (loginSent || typeof login !== "function") return;
      for (let i = 0; i < 4; i++) {
        let state = null;
        try { state = login(); } catch (e) { /* 무시 */ }
        if (state === true || state === false) {
          loginSent = true;
          try { chrome.runtime.sendMessage({ type: "login", loggedIn: state }); } catch (e) { /* 연결 끊김 */ }
          return;
        }
        await sleep(1500);
      }
    }

    function hello() {
      helloTries += 1;
      try {
        chrome.runtime.sendMessage({ type: "hello" }, (res) => {
          void chrome.runtime.lastError;
          if (res && res.auto && res.mode === "post") {
            // 게시물 읽기
            collecting = true;
            (async () => {
              let data = null;
              try { if (typeof post === "function") data = await post(); } catch (e) { /* 빈 결과 */ }
              try { chrome.runtime.sendMessage({ type: "autoDone", found: 0, sent: 0, post: data }); } catch (e) { /* 무시 */ }
            })();
            return;
          }
          if (res && res.auto && res.mode === "search") {
            // 계정 검색
            collecting = true;
            (async () => {
              let results = [];
              try { chrome.runtime.sendMessage({ type: "needFocus", place: true, sl: screen.availLeft || 0, st: screen.availTop || 0, sw: screen.availWidth || 0, sh: screen.availHeight || 0 }); } catch (e) { /* 무시 */ }
              await sleep(700);
              if (document.visibilityState === "hidden") {
                try { chrome.runtime.sendMessage({ type: "needFocus", sl: screen.availLeft || 0, st: screen.availTop || 0, sw: screen.availWidth || 0, sh: screen.availHeight || 0 }); } catch (e) { /* 무시 */ }
                await sleep(400);
              }
              try { if (typeof search === "function") results = (await search(res.q || "")) || []; } catch (e) { /* 빈 결과 */ }
              try { chrome.runtime.sendMessage({ type: "autoDone", found: 0, sent: 0, results }); } catch (e) { /* 무시 */ }
            })();
            return;
          }
          if (res && res.auto && res.mode === "login") {
            // 로그인 확인만
            collecting = true;
            sleep(2500).then(reportLogin).then(() => {
              try { chrome.runtime.sendMessage({ type: "autoDone", found: 0, sent: 0 }); } catch (e) { /* 무시 */ }
            });
            return;
          }
          if (res && res.auto) {
            auto = true;
            mode = res.mode || "shallow";
            since = Number(res.since) || 0;
            known = new Set(Array.isArray(res.known) ? res.known : []);
            stopKnown = !!res.stopKnown && known.size > 0;
            if (!collecting) autoCollect();
          }
          schedule();
        });
      } catch (e) {
        /* 확장이 갱신되어 연결이 끊긴 경우 */
      }
    }

    let feedOn = false;
    function readFeed() {
      try {
        chrome.storage.local.get("tracked", (res) => {
          feedOn = ((res && res.tracked) || []).some((t) => t && t.kind === "feed" && t.platform === source);
          if (feedOn) schedule();
        });
      } catch (e) {
        /* 무시 */
      }
    }

    function readSettings() {
      try {
        chrome.storage.local.get("settings", (res) => {
          const s = (res && res.settings) || {};
          enabled = s[source] !== false;
          if (enabled) schedule();
        });
      } catch (e) {
        /* 무시 */
      }
    }

    // 화면의 새 글만 보냄
    function collectOnce() {
      let raw = [];
      try {
        raw = scan() || [];
      } catch (e) {
        console.debug("[sns-collector] 스캔 오류", e);
        return { raw: [], fresh: 0 };
      }
      found = Math.max(found, raw.length);
      const fresh = [];
      let hitOld = false;
      // 보이는 순서대로, 기간 밖 글을 만나면 멈춤
      for (const item of raw) {
        if (!item || !item.id) continue;
        const old = auto && item.publishedAt && Date.parse(item.publishedAt) < since;
        if (old) {
          if (item._noStop) continue; // 고정글·리포스트는 건너뛰기만
          hitOld = true;
          break;
        }
        noteOldest(item);
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        fresh.push(item);
      }
      if (fresh.length) {
        sentCount += fresh.length;
        try {
          chrome.runtime.sendMessage({ type: "items", items: fresh });
        } catch (e) {
          /* 연결 끊김 */
        }
      }
      return { raw, fresh: fresh.length, hitOld, hitKnown: auto && knownRun(raw) };
    }

    function run() {
      timer = null;
      if (!enabled) return;
      if (!auto && helloTries < 5) hello();
      if (document.visibilityState !== "visible" && !auto) return;
      if (collecting) return;
      // 일반 화면은 피드를 추적할 때만
      if (!auto && !feedOn) return;
      collectOnce();
    }

    // 수집기가 연 창: 기간 끝까지 스크롤하며 수집 후 autoDone
    async function autoCollect() {
      collecting = true;
      let diag = {};
      const deep = mode === "deep";
      // deep 한도: 600번·8분
      const maxScrolls = deep ? 600 : 4;
      let deadline = Date.now() + (deep ? 480000 : 25000);
      try {
        // 창을 구석으로
        if (deep) { try { chrome.runtime.sendMessage({ type: "needFocus", place: true, sl: screen.availLeft || 0, st: screen.availTop || 0, sw: screen.availWidth || 0, sh: screen.availHeight || 0 }); } catch (e) { /* 무시 */ } }
        // 데이터 요청 방식이 있으면 먼저 (유튜브)
        if (typeof collectApi === "function") {
          const api = await collectApi({
            maxPages: deep ? 80 : 4,
            timeUp: () => Date.now() >= deadline,
            since,
            isKnown: (id) => known.has(id), // 쇼츠: 날짜 몰라도 이미 모은 글이면 보냄
            // 기간 밖 글을 만나면 true
            emit: (items) => {
              const fresh = [];
              let hitOld = false;
              for (const item of items) {
                if (!item || !item.id) continue;
                found += 1;
                if (item.publishedAt && Date.parse(item.publishedAt) < since) {
                  if (item._noStop) continue; // 고정 게시물
                  hitOld = true;
                  break;
                }
                noteOldest(item);
                if (seen.has(item.id)) continue;
                seen.add(item.id);
                fresh.push(item);
              }
              if (fresh.length) {
                sentCount += fresh.length;
                try { chrome.runtime.sendMessage({ type: "items", items: fresh }); } catch (e) { /* 연결 끊김 */ }
              }
              if (!hitOld && knownRun(items)) { stoppedKnown = true; return true; }
              return hitOld;
            },
          });
          if (api) {
            diag = { why: (stoppedKnown ? "이미 모은 글 도달(데이터 요청)" : api.why) + " · 요청 " + api.pages + "회", scrolls: api.pages, api: true, channelId: api.channelId || "", channelHandle: api.channelHandle || "" };
            return;
          }
        }
        // 첫 글이 뜰 때까지 (최대 약 6초)
        for (let w = 0; w < 40; w++) {
          await sleep(250);
          let n = 0;
          try { n = (scan() || []).length; } catch (e) { /* 무시 */ }
          if (n > 0) break;
        }
        let idle = 0, lastHeight = -1, lastCount = -1, why = "한도", scrolls = 0, slow = 1;
        // 창이 가려지면 일시정지 (멈춘 시간은 한도에서 제외)
        const waitVisible = async () => {
          if (!deep || document.visibilityState !== "hidden") return;
          await sleep(1500); // 잠깐 가려진 건 무시
          if (document.visibilityState !== "hidden") return;
          const t0 = Date.now();
          try { chrome.runtime.sendMessage({ type: "paused", on: true }); } catch (e) { /* 무시 */ }
          while (document.visibilityState === "hidden") await sleep(700);
          try { chrome.runtime.sendMessage({ type: "paused", on: false }); } catch (e) { /* 무시 */ }
          deadline += Date.now() - t0;
          await sleep(600);
        };
        await waitVisible();
        for (let i = 0; i < maxScrolls && Date.now() < deadline; i++) {
          await waitVisible();
          const { raw, fresh, hitOld, hitKnown } = collectOnce();
          const reachedOld = hitOld;
          if (reachedOld) { why = "기간 밖 글 도달"; break; }
          if (hitKnown) { why = "이미 모은 글 도달"; break; }
          // 날짜 없는 화면(인스타 격자)은 기간 비례 횟수까지만
          if (deep && raw.length && raw.every((it) => !it.publishedAt)) {
            const d = Math.max(1, (Date.now() - since) / 86400000);
            if (i >= Math.max(14, Math.round(d * 2))) { why = "날짜 없음(횟수 제한)"; break; }
          }
          if (deep) {
            // 변화 없으면 끝으로 판단
            const h = document.documentElement.scrollHeight;
            const stalled = !fresh && h === lastHeight && raw.length === lastCount;
            lastHeight = h; lastCount = raw.length;
            idle = stalled ? idle + 1 : 0;
            if (idle >= 5) { why = "더 안 나옴(끝/로딩 정지)"; break; }
          } else {
            idle = fresh || !raw.length ? 0 : idle + 1;
            if (idle >= 2) { why = "더 안 나옴"; break; }
          }
          scrolls += 1;
          if (source === "youtube") {
            // 유튜브는 맨 아래로
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
          } else {
            window.scrollBy({ top: Math.round(window.innerHeight * 0.9), behavior: "instant" });
          }
          // 새 글이 실제로 불러와질 때까지 대기 (최소 대기는 사이트 부담용)
          {
            const minMs = source === "instagram" ? (deep ? 850 : 700) : (deep ? 450 : 350);
            const maxMs = Math.min(15000, (source === "instagram" ? 2200 : 1800) * slow);
            const h0 = document.documentElement.scrollHeight, c0 = (() => { try { return (scan() || []).length; } catch (e) { return 0; } })();
            const t0 = Date.now();
            await sleep(minMs + Math.random() * 250);
            let grew = false;
            while (Date.now() - t0 < maxMs) {
              let n = c0;
              try { n = (scan() || []).length; } catch (e) { /* 무시 */ }
              if (document.documentElement.scrollHeight !== h0 || n !== c0) { grew = true; break; }
              if (document.visibilityState === "hidden") break; // 가려진 창은 안 그려짐
              await sleep(150);
            }
            if (grew) slow = Math.min(6, Math.max(1, (Date.now() - t0) / 900)); // 걸린 시간에 맞춰 다음 대기 한도 조정
            if (grew) await sleep(120);
          }
        }
        collectOnce();
        diag = { why: why + " · 위치 " + Math.round((document.scrollingElement || document.documentElement).scrollTop || 0) + "px", scrolls };
      } finally {
        try {
          chrome.runtime.sendMessage({ type: "autoDone", found, sent: sentCount, oldest, vis: diag.api ? "visible" : document.visibilityState, why: diag.why || "중단", scrolls: diag.scrolls || 0, channelId: diag.channelId || "", channelHandle: diag.channelHandle || "" });
        } catch (e) {
          /* 연결 끊김 */
        }
      }
    }

    function schedule() {
      if (timer) return;
      timer = setTimeout(run, SCAN_DELAY_MS);
    }

    new MutationObserver(schedule).observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    window.addEventListener("scroll", schedule, { passive: true });
    document.addEventListener("visibilitychange", schedule);
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.settings) readSettings();
        if (area === "local" && changes.tracked) readFeed();
      });
    } catch (e) {
      /* 무시 */
    }
    hello();
    readSettings(); readFeed();
    schedule();
    setTimeout(() => { if (document.visibilityState === "visible" || auto) reportLogin(); }, 4000);
  }

  globalThis.SNS = { start, clip, clipLines, relativeToIso, fmtCount };
})();
