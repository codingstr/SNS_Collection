// X(트위터): 타임라인·프로필·검색 화면에 보이는 게시물을 수집합니다. 광고는 제외합니다.
(function () {
  const { start, clip, clipLines, fmtCount } = SNS;

  // 글 본문(원문). X가 화면에 자동 번역을 띄워도, 화면 프로그램(React)이 들고 있는 글 데이터에는 원문이 그대로 있습니다.
  // 글 칸(article)에서 위쪽으로 올라가며 글 번호가 같은 글 데이터를 찾아, 원문을 화면에 보이는 모양(줄바꿈·이모지·전체 주소)으로 만듭니다.
  // 못 찾으면 "" → 화면 글자로 대신합니다.
  function originalText(art, id) {
    const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    // 짧게 줄인 주소(t.co)를 원래 주소로, 사진·영상 주소는 본문에서 뺌
    const fixUrls = (s, ent) => {
      ((ent && ent.urls) || []).forEach((u) => { if (u && u.url) s = s.split(u.url).join(u.expanded_url || u.display_url || u.url); });
      ((ent && ent.media) || []).forEach((m) => { if (m && m.url) s = s.split(m.url).join(""); });
      return s;
    };
    const fromLegacy = (lg, note) => {
      // 긴 글(note_tweet)은 전체 본문이 따로 있음
      const nt = note && (note.note_tweet_results ? note.note_tweet_results.result : note);
      if (nt && typeof nt.text === "string" && nt.text) return unesc(fixUrls(nt.text, nt.entity_set || nt.entities));
      let s = lg.full_text;
      const r = lg.display_text_range;
      if (Array.isArray(r) && r.length === 2) s = Array.from(s).slice(r[0], r[1]).join("");   // 앞의 @답장 대상·뒤의 사진 주소 빼기(글자 단위)
      return unesc(fixUrls(s, lg.entities));
    };
    const look = (o, d) => {
      if (!o || typeof o !== "object" || d > 6 || o instanceof Node) return null;
      if (o.id_str === id && typeof o.full_text === "string") return fromLegacy(o, o.note_tweet);
      if (o.rest_id === id && o.legacy && typeof o.legacy.full_text === "string") return fromLegacy(o.legacy, o.note_tweet);
      for (const k of Object.keys(o)) {
        if (k === "children" || k === "_owner" || k.startsWith("__")) continue;
        const v = o[k];
        if (v && typeof v === "object") { const r = look(v, d + 1); if (r != null) return r; }
      }
      return null;
    };
    try {
      const key = Object.keys(art).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      let f = key && art[key];
      for (let i = 0; f && i < 30; i++, f = f.return) {
        const r = look(f.memoizedProps, 0);
        if (r != null) return r;
      }
    } catch (e) { /* 못 찾음 */ }
    return "";
  }
  // 화면에 보이는 본문 글자(원문을 못 찾았을 때). 이모지는 그림(img)이라 그 대체 글자(alt)로, 줄바꿈은 살림
  function screenText(el) {
    if (!el) return "";
    let s = "";
    const walk = (n) => {
      if (n.nodeType === 3) { s += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if (n.tagName === "IMG") { s += n.getAttribute("alt") || ""; return; }
      if (n.tagName === "BR") { s += "\n"; return; }
      n.childNodes.forEach(walk);
    };
    walk(el);
    return s;
  }

  function scan() {
    const out = [];
    document.querySelectorAll('article[data-testid="tweet"]').forEach((art) => {
      if (art.querySelector('[data-testid="placementTracking"]')) return; // 광고

      const timeEl = art.querySelector("time[datetime]");
      const link = timeEl && timeEl.closest("a");
      if (!link) return;
      const m = /^\/([^/]+)\/status\/(\d+)/.exec(link.getAttribute("href") || "");
      if (!m) return;

      // 본문: 원문(자동 번역 전)을 먼저, 못 찾으면 화면 글자. 줄바꿈은 살림(서버는 300자까지 저장)
      const textEl = art.querySelector('[data-testid="tweetText"]');
      const text = clipLines(originalText(art, m[2]) || screenText(textEl), 300);

      const nameBox = art.querySelector('[data-testid="User-Name"]');
      const lines = ((nameBox && nameBox.innerText) || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const name = lines[0] || m[1];
      const handle = lines.find((s) => s.startsWith("@")) || "@" + m[1];

      const photo = art.querySelector('[data-testid="tweetPhoto"] img');
      const video = art.querySelector("video");
      const thumb = (photo && photo.src) || (video && video.poster) || "";

      // "고정됨", "~님이 리포스트함" 같은 표시가 붙은 글은 날짜 순서에서 벗어나 있을 수 있습니다.
      const orderBroken = !!art.querySelector('[data-testid="socialContext"]');

      out.push({
        id: "x:" + m[2],
        source: "x",
        url: "https://x.com/" + m[1] + "/status/" + m[2],
        title: text || "(미디어 게시물)",
        author: clip(name + " " + handle, 100),
        thumb,
        publishedAt: timeEl.getAttribute("datetime") || "",
        _noStop: orderBroken,
      });
    });
    return out;
  }

  function login() {
    if (document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"]')) return true;
    if (location.pathname.startsWith("/i/flow/login") || location.pathname.startsWith("/login")) return false;
    // 로그아웃 상태의 첫 화면("지금 일어나고 있는 일"): 가입/로그인 버튼, 아이디 입력칸, 소셜 로그인 버튼이 보임
    if (document.querySelector('a[href="/login"], a[href="/i/flow/signup"], [data-testid="loginButton"], [data-testid="signupButton"], [data-testid="google_sign_in_container"], input[autocomplete="username"]')) return false;
    if (/전화번호로 계속하기|Google로 계속하기|Continue with Google|Sign in with Google/.test((document.body && document.body.innerText) || "")) return false;
    return null;
  }


  // 사진 주소를 못 읽은 계정은 그 계정 프로필 페이지의 대표 이미지(og:image)에서 보충합니다.
  async function fillAvatars(list) {
    await Promise.all(list.filter((r) => !r.avatar && r.handle).map(async (r) => {
      try {
        const res = await fetch("/" + encodeURIComponent(r.handle) + "/", { credentials: "include" });
        const html = await res.text();
        const m = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html) || /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
        const u = m ? m[1].replace(/&amp;/g, "&") : "";
        if (/^https:\/\//.test(u)) r.avatar = u;
      } catch (e) { /* 사진 없이 진행 */ }
    }));
    return list;
  }

  // 사람 검색 결과 칸(UserCell)에는 팔로워 수가 화면에 안 보이므로, 그 칸을 그린 화면 프로그램(React)이 들고 있는 계정 정보에서 찾습니다.
  // 칸에서 위쪽으로 올라가며 속성을 살펴, 아이디가 같은 계정의 followers_count를 돌려줍니다. 못 찾으면 -1
  function followersOf(cell, handle) {
    const want = String(handle).toLowerCase();
    const nameOf = (o) => o.screen_name || (o.core && o.core.screen_name) || (o.legacy && o.legacy.screen_name) || "";
    const countOf = (o) => (typeof o.followers_count === "number" ? o.followers_count : o.legacy && typeof o.legacy.followers_count === "number" ? o.legacy.followers_count : -1);
    const look = (o, d, near) => {
      if (!o || typeof o !== "object" || d > 5 || o instanceof Node) return -1;
      const n = countOf(o);
      if (n >= 0) { const sn = String(nameOf(o)).toLowerCase(); if (sn ? sn === want : near) return n; }
      for (const k of Object.keys(o)) {
        if (k === "children" || k === "_owner" || k.startsWith("__")) continue;
        const v = o[k];
        if (v && typeof v === "object") { const r = look(v, d + 1, near); if (r >= 0) return r; }
      }
      return -1;
    };
    try {
      const key = Object.keys(cell).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      let f = key && cell[key];
      for (let i = 0; f && i < 40; i++, f = f.return) {
        const r = look(f.memoizedProps, 0, i < 12);   // 아이디가 안 적힌 계정 정보는 칸 가까이에서만 믿음
        if (r >= 0) return r;
      }
    } catch (e) { /* 못 찾음 */ }
    return -1;
  }

  // 이름으로 계정 검색(사람 검색 결과 화면에서 읽음). 옆의 "추천 계정" 칸은 제외하고 가운데 결과 칸만 읽습니다.
  async function search() {
    const cells = () => document.querySelectorAll('[data-testid="primaryColumn"] [data-testid="UserCell"]');
    for (let i = 0; i < 40; i++) {
      if (cells().length) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, 300)); // 결과가 더 불러와질 시간
    for (let i = 0; i < 12; i++) { // 프로필 사진이 채워질 때까지 잠시 기다림
      const cs = Array.from(cells());
      if (cs.length && cs.every((c) => c.querySelector('img[src*="profile_images"]'))) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const out = [];
    const seen = new Set();
    cells().forEach((c) => {
      const a = c.querySelector('a[role="link"][href^="/"]');
      const m = /^\/([A-Za-z0-9_]{1,15})(\/|$)/.exec((a && a.getAttribute("href")) || "");
      if (!m || seen.has(m[1].toLowerCase())) return;
      seen.add(m[1].toLowerCase());
      const lines = String(c.innerText || "").split("\n").map((t) => t.trim()).filter(Boolean);
      const img = c.querySelector('[data-testid^="UserAvatar-Container"] img, img[src*="profile_images"]');
      const fc = followersOf(c, m[1]);
      out.push({
        handle: m[1],
        name: clip(lines[0], 80),
        followers: fc >= 0 ? "팔로워 " + fmtCount(fc) + "명" : "",
        desc: clip(lines.filter((l) => l !== lines[0] && !l.startsWith("@") && l !== "팔로우" && l !== "Follow" && l !== "팔로잉" && l !== "Following").join(" "), 80),
        avatar: (img && (img.currentSrc || img.src)) || "",
      });
    });
    return fillAvatars(out.slice(0, 8));
  }

  start({ source: "x", scan, login, search });
})();
