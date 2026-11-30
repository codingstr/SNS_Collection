// 유튜브: 영상(홈·구독·채널·검색 등)과 커뮤니티 게시물(채널 게시물 탭, 구독 피드)을 수집합니다.
(function () {
  const { start, clip, relativeToIso } = SNS;

  const VIDEO_BOX = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-video-renderer",
    "yt-lockup-view-model",
  ].join(",");

  const TIME_TEXT = /(전|ago)$/;
  const COARSE_TEXT = /\d+\s*(개월|년)\s*전|\d+\s*(month|year)s?\s*ago/i;   // 한 달·한 해 단위로 뭉뚱그린 게시 시각
  // 유튜브 이미지 주소 끝의 크기·자르기(-c-fcrop…) 표시를 떼고 원본 비율의 지정 크기로 바꿉니다(안 그러면 정사각형으로 잘린 그림이 옵니다).
  const bigImg = (u, n) => String(u || "").replace(/=(s|w)\d+[^/?#]*$/, "=s" + (n || 1200));

  function scanVideos(out) {
    document
      .querySelectorAll('a[href*="/watch?v="], a[href^="/shorts/"]')
      .forEach((a) => {
        const href = a.getAttribute("href") || "";
        const m = /[?&]v=([\w-]{11})/.exec(href) || /\/shorts\/([\w-]{11})/.exec(href);
        if (!m) return;
        const box = a.closest(VIDEO_BOX);
        if (!box) return; // 재생 중인 영상 자체 등은 제외
        const titleEl = box.querySelector(
          "#video-title, .yt-lockup-metadata-view-model__title, h3 a, h3"
        );
        const title = clip(
          (titleEl && (titleEl.getAttribute("title") || titleEl.textContent)) ||
            a.getAttribute("title") ||
            a.getAttribute("aria-label"),
          200
        );
        if (!title) return; // 제목이 아직 안 그려졌으면 다음 스캔에서 다시 봅니다
        // 유튜브가 클래스 이름 형식을 바꿔도 잡히도록 두 가지 형태를 모두 봅니다.
        const META = "[class*='ContentMetadataViewModelMetadataText'], .yt-content-metadata-view-model__metadata-text";
        const channelEl = box.querySelector("ytd-channel-name a, #channel-name a, " + META);
        const metaTexts = Array.from(box.querySelectorAll("#metadata-line span, " + META)).map((e) =>
          e.textContent.trim()
        );
        const isShort = href.startsWith("/shorts/");
        const pubText = clip(metaTexts.find((t) => TIME_TEXT.test(t)) || "", 40);
        out.push({
          id: "yt:" + m[1],
          source: "youtube-video",
          url: isShort
            ? "https://www.youtube.com/shorts/" + m[1]
            : "https://www.youtube.com/watch?v=" + m[1],
          title,
          author: clip(channelEl && channelEl.textContent, 80),
          thumb: "https://i.ytimg.com/vi/" + m[1] + "/hqdefault.jpg",
          publishedText: pubText,
          publishedAt: relativeToIso(pubText), // "3일 전" → 대략적인 날짜
        });
      });
  }

  function scanPosts(out) {
    document
      .querySelectorAll("ytd-backstage-post-renderer, ytd-post-renderer")
      .forEach((p) => {
        const link = p.querySelector('a[href*="/post/"]');
        if (!link) return;
        const m = /\/post\/([\w-]+)/.exec(link.getAttribute("href") || "");
        if (!m) return;
        const textEl = p.querySelector("#content-text");
        const text = clip(textEl && textEl.textContent, 280);
        const imgEl = Array.from(p.querySelectorAll("img")).find(
          (i) => !i.closest("#author-thumbnail") && i.src
        );
        if (!text && !imgEl) return;
        const authorEl = p.querySelector("#author-text");
        const timeEl = p.querySelector("#published-time-text");
        out.push({
          id: "ytpost:" + m[1],
          source: "youtube-post",
          url: "https://www.youtube.com/post/" + m[1],
          title: text || "(이미지 게시물)",
          author: clip(authorEl && authorEl.textContent, 80),
          thumb: imgEl ? imgEl.src : "",
          publishedText: clip(timeEl && timeEl.textContent, 40),
          publishedAt: relativeToIso(timeEl && timeEl.textContent),
          _noStop: !!p.querySelector("#pinned-header, ytd-pinned-header-renderer"), // 고정 게시물은 순서에서 벗어나므로 멈춤 판단에서 제외(추정 선택자)
        });
      });
  }

  function scan() {
    const out = [];
    scanVideos(out);
    scanPosts(out);
    return out;
  }

  // 로그인 여부: true / false / null(아직 모름)
  function login() {
    if (document.querySelector("#avatar-btn, button#avatar-btn")) return true;
    // 보이지 않는 탭에서는 상단 프로필 버튼이 아직 안 그려질 수 있어, 로그인하면 생기는 구글 쿠키로도 확인합니다.
    try { if (/(?:^|;\s*)(SAPISID|__Secure-3PAPISID|__Secure-1PAPISID)=/.test(document.cookie)) return true; } catch (e) { /* 무시 */ }
    if (document.querySelector('a[href*="accounts.google.com/ServiceLogin"], a[href*="accounts.google.com/v3/signin"]')) return false;
    return null;
  }

  // 이름으로 채널 검색(검색 결과 화면에서 채널만 읽음)
  async function search() {
    for (let i = 0; i < 32; i++) {
      if (document.querySelector("ytd-channel-renderer")) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    // 프로필 사진은 조금 늦게 불러와지므로, 모든 결과에 사진 주소가 생길 때까지 잠시(최대 약 4초) 기다립니다.
    const hasAvatar = (c) => Array.from(c.querySelectorAll("img")).some((im) => /^(https:)?\/\/(yt3\.ggpht\.com|yt3\.googleusercontent\.com)\//.test(im.currentSrc || im.src || ""));
    for (let i = 0; i < 12; i++) {
      const list = Array.from(document.querySelectorAll("ytd-channel-renderer"));
      if (list.length && list.every(hasAvatar)) break;
      list.forEach((c) => { try { c.scrollIntoView({ block: "nearest" }); } catch (e) { /* 무시 */ } });
      await new Promise((r) => setTimeout(r, 250));
    }
    const out = [];
    document.querySelectorAll("ytd-channel-renderer").forEach((c) => {
      const a = c.querySelector("a#main-link, a[href^='/@'], a[href^='/channel/']");
      const href = (a && a.getAttribute("href")) || "";
      let handle = "";
      let channelId = "";
      const hm = /^\/@([^/?#]+)/.exec(href);
      const cm = /^\/channel\/(UC[\w-]{22})/.exec(href);
      if (hm) { try { handle = decodeURIComponent(hm[1]); } catch (e) { handle = hm[1]; } }
      else if (cm) channelId = cm[1];
      else return;
      // 같은 글자가 두 번 붙어 읽히는 경우("이름 이름")를 한 번으로 줄입니다.
      const once = (t) => {
        const s = String(t || "").replace(/\s+/g, " ").trim();
        const h = Math.floor(s.length / 2);
        if (s.length > 1 && s.length % 2 === 1 && s[h] === " " && s.slice(0, h) === s.slice(h + 1)) return s.slice(0, h);
        if (s.length > 1 && s.length % 2 === 0 && s.slice(0, h) === s.slice(h)) return s.slice(0, h);
        return s;
      };
      const nameEl = c.querySelector("ytd-channel-name #text, ytd-channel-name yt-formatted-string, #text");
      const name = clip(once(nameEl && (nameEl.innerText || nameEl.textContent)), 80);
      // 구독자 수: 요즘 화면은 #video-count 자리에 "구독자 N명"이 나옵니다(#subscribers에는 @핸들). 둘 중 '구독자'가 적힌 것
      const subs = ["#video-count", "#subscribers"].map((s) => once((c.querySelector(s) || {}).textContent)).find((t) => /구독자|subscriber/i.test(t)) || "";
      // 설명: 채널 소개글(검색 결과에 보이는 앞부분)
      const desc = clip(once((c.querySelector("#description") || {}).textContent), 100);
      // 유튜브가 자동으로 만든 '주제' 채널(예: "BABYMONSTER - 주제")은 사람이 운영하는 계정이 아니므로 뺍니다.
      // 이름 끝이 " - 주제"/" - Topic"이거나, @핸들도 구독자 수도 없는 채널(주제 채널은 둘 다 없음)
      if (/\s[-–]\s(주제|Topic)$/i.test(name) || (!handle && !subs && !once((c.querySelector("#subscribers") || {}).textContent))) return;
      let avatar = "";
      for (const im of c.querySelectorAll("#avatar img, yt-img-shadow img, img")) {
        let u = im.currentSrc || im.src || "";
        if (u.startsWith("//")) u = "https:" + u;
        if (/^https:\/\/(yt3\.ggpht\.com|yt3\.googleusercontent\.com)\//.test(u)) { avatar = u; break; }
        if (!avatar && /^https:\/\//.test(u)) avatar = u;
      }
      out.push({ handle, channelId, name, followers: clip(subs, 40), desc, avatar });
    });
    // 같은 검색 주소의 데이터에서 채널 ID와 사진 주소를 보충합니다.
    //  · 채널 ID: 화면 링크는 대개 /@핸들이라 채널 ID가 안 보입니다. 계정에 같이 적어 두면 핸들이 바뀌어도 계속 모으고, 같은 채널을 두 번 추가하지 않게 막습니다.
    //  · 사진: 보이지 않는 탭에서는 아래쪽 결과의 사진이 아직 불러와지지 않습니다.
    if (out.some((r) => !r.avatar || !r.channelId || !r.followers)) {
      try {
        const res = await fetch(location.href, { credentials: "include" });
        const html = await res.text();
        const mm = /var ytInitialData\s*=\s*(\{.*?\});<\/script>/s.exec(html);
        if (mm) {
          const map = {}, cids = {}, subsOf = {};
          const walk = (o, d) => {
            if (!o || typeof o !== "object" || d > 60) return;
            if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
            const c = o.channelRenderer;
            if (c && typeof c === "object") {
              const th = (c.thumbnail && c.thumbnail.thumbnails) || [];
              let u = (th[th.length - 1] || {}).url || "";
              if (u.startsWith("//")) u = "https:" + u;
              const base = (c.navigationEndpoint && c.navigationEndpoint.browseEndpoint && c.navigationEndpoint.browseEndpoint.canonicalBaseUrl) || "";
              let hd = /^\/@/.test(base) ? base.slice(2) : "";
              try { hd = decodeURIComponent(hd); } catch (e) { /* 그대로 */ }
              if (hd && /^UC[\w-]{22}$/.test(c.channelId || "")) cids["@" + hd.toLowerCase()] = c.channelId;
              const st = [c.videoCountText, c.subscriberCountText].map((x) => (x && (x.simpleText || (x.runs || []).map((r) => r.text).join(""))) || "").find((t) => /구독자|subscriber/i.test(t)) || "";
              if (st) { if (c.channelId) subsOf[c.channelId] = st; if (hd) subsOf["@" + hd.toLowerCase()] = st; }
              if (/^https:\/\//.test(u)) {
                if (c.channelId) map[c.channelId] = u;
                if (hd) map["@" + hd.toLowerCase()] = u;
              }
            }
            Object.keys(o).forEach((k) => walk(o[k], d + 1));
          };
          walk(JSON.parse(mm[1]), 0);
          out.forEach((r) => {
            if (!r.channelId && r.handle) r.channelId = cids["@" + r.handle.toLowerCase()] || "";
            if (!r.followers) r.followers = clip((r.channelId && subsOf[r.channelId]) || (r.handle && subsOf["@" + r.handle.toLowerCase()]) || "", 40);
            if (r.avatar) return;
            r.avatar = (r.channelId && map[r.channelId]) || (r.handle && map["@" + r.handle.toLowerCase()]) || "";
          });
        }
      } catch (e) { /* 채널 ID·사진 없이 진행 */ }
    }
    return out.slice(0, 8);
  }

  // 게시물 한 개의 내용을 읽어 돌려줍니다(저장하지 않고, 사용자가 카드를 눌렀을 때만 화면에 보여주는 용도).
  // 게시물 페이지의 데이터(ytInitialData)에서 본문 전체와 모든 사진을 직접 읽습니다. 화면을 그리지 않는 탭에서도 되고,
  // '자세히 알아보기'를 누르지 않아도 전체 본문이 들어 있습니다. 못 읽으면 null → 화면에서 읽는 방식으로 넘어갑니다.
  // 게시물 데이터(backstagePostRenderer)에서 자세히 보기에 쓸 내용을 꺼냅니다. 게시물 탭 수집(collectApi → 서버가 DB에 저장)과
  // 게시물 페이지 읽기(postFromData, DB에 내용이 없는 예전 게시물)가 같이 씁니다. 게시물 탭의 데이터는 게시물 페이지와 내용이 같습니다.
  // 좋아요 수는 가져오지 않습니다(저장해 두면 금방 낡고, 새로 맞추려면 기간 밖의 게시물까지 매번 다시 봐야 함).
  function postInfo(p) {
    const rt = (t) => (t && (t.simpleText || (t.runs || []).map((r) => r.text).join(""))) || "";
    const images = [];
    const att = p.backstageAttachment || {};
    const addImg = (r) => {
      const th = (r && r.image && r.image.thumbnails) || [];
      const u = (th[th.length - 1] || {}).url;
      if (/^https:\/\//.test(u || "")) { const b = bigImg(u, 1000); if (!images.includes(b)) images.push(b); }
    };
    if (att.postMultiImageRenderer) (att.postMultiImageRenderer.images || []).forEach((i) => addImg(i.backstageImageRenderer));
    if (att.backstageImageRenderer) addImg(att.backstageImageRenderer);
    let video = null;
    const vm = JSON.stringify(att.videoRenderer || {}).match(/"videoId":"([\w-]{11})"/);
    if (vm) video = { id: vm[1], title: clip(rt((att.videoRenderer || {}).title), 120) };
    const av = (((p.authorThumbnail || {}).thumbnails) || []).slice(-1)[0];
    return {
      author: clip(rt(p.authorText), 80),
      time: clip(rt(p.publishedTimeText), 40),
      text: rt(p.contentText).replace(/\r/g, "").trim(),
      avatar: (av && av.url) || "",
      images: images.slice(0, 10),
      video,
    };
  }

  async function postFromData() {
    try {
      const html = await (await fetch(location.href, { credentials: "include" })).text();
      const mm = /var ytInitialData\s*=\s*(\{.*?\});<\/script>/s.exec(html);
      if (!mm) return null;
      let p = null;
      const walk = (o, d) => {
        if (p || !o || typeof o !== "object" || d > 60) return;
        if (o.backstagePostRenderer && o.backstagePostRenderer.postId) { p = o.backstagePostRenderer; return; }
        for (const k in o) walk(o[k], d + 1);
      };
      walk(JSON.parse(mm[1]), 0);
      return p ? postInfo(p) : null;
    } catch (e) {
      return null;
    }
  }

  async function post() {
    const d = await postFromData();
    if (d && (d.text || d.images.length || d.video)) return d;
    return postFromDom();
  }

  async function postFromDom() {
    const sel = "ytd-backstage-post-renderer, ytd-post-renderer";
    for (let i = 0; i < 24; i++) {
      if (document.querySelector(sel)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    await new Promise((r) => setTimeout(r, 800));
    const p = document.querySelector(sel);
    if (!p) return null;
    const text = String((p.querySelector("#content-text") || {}).innerText || "").replace(/\r/g, "").trim();
    const avatarEl = p.querySelector("#author-thumbnail img");
    const images = [];
    const big = (u) => u.replace(/=(s|w)\d+[^/?#]*$/, "=s1200");
    const grab = () => {
      p.querySelectorAll("ytd-backstage-image-renderer img, ytd-post-multi-image-renderer img, #post-image img, #attachment img").forEach((img) => {
        const src = img.currentSrc || img.src || "";
        if (!/^https:\/\//.test(src) || (avatarEl && src === avatarEl.src)) return;
        const u = big(src);
        if (!images.includes(u)) images.push(u);
      });
    };
    grab();
    // 사진이 여러 장이면 '다음' 버튼을 눌러 가며 모읍니다.
    for (let i = 0; i < 8 && images.length < 6; i++) {
      const next = p.querySelector("#right-arrow button, #right-arrow");
      if (!next || next.offsetParent === null) break;
      const before = images.length;
      next.click();
      await new Promise((r) => setTimeout(r, 350));
      grab();
      if (images.length === before && i > 0) break;
    }
    // 게시물에 첨부된 영상(유튜브 영상/쇼츠)
    let video = null;
    const va = p.querySelector('#attachment a[href*="/watch?v="], #attachment a[href*="/shorts/"], ytd-video-renderer a[href*="/watch?v="], a[href*="/watch?v="]');
    if (va) {
      const m = /[?&]v=([\w-]{11})|\/shorts\/([\w-]{11})/.exec(va.href || "");
      if (m) video = { id: m[1] || m[2], title: clip((p.querySelector("#attachment #video-title") || va).textContent, 120) };
    }
    return {
      author: clip((p.querySelector("#author-text") || {}).textContent, 80),
      time: clip((p.querySelector("#published-time-text") || {}).textContent, 40),
      text,
      avatar: (avatarEl && avatarEl.src) || "",
      images: images.slice(0, 6),
      video,
    };
  }

  // 채널 '동영상'·'쇼츠'·'게시물' 탭: 화면을 그리거나 스크롤하지 않고 유튜브가 화면용으로 쓰는 데이터 요청(youtubei browse)으로 목록을 이어서 받습니다.
  // 수집 창이 다른 창에 가려져 유튜브가 목록을 더 그리지 않아도 동작합니다. 실패하면 null → 기존 스크롤 방식으로 넘어갑니다(쇼츠는 제외).
  //
  // 쇼츠 탭 목록에는 게시 날짜가 없습니다. 날짜는 이렇게 채웁니다(쇼츠 탭은 최신순이라 아래로 갈수록 날짜가 오래됨).
  //   1) 채널 RSS(/feeds/videos.xml, 최근 업로드 15개·영상과 쇼츠 섞임): 정확한 게시 시각(요청 1번). 평소 수집의 새 쇼츠는 여기서 끝납니다.
  //   2) RSS에 없는 쇼츠: 쇼츠 하나의 정보 요청(youtubei player, 약 9KB)으로 정확한 게시 시각을 받습니다(shortDate).
  //      모든 쇼츠를 하나씩 묻지 않고, 목록 묶음의 마지막 쇼츠만 물어서 가져올 기간의 끝이 그 묶음 안에 있으면 이진 탐색으로 경계를 찾고,
  //      경계 안쪽은 정확히 아는 시각 사이를 순서대로 나눠 채웁니다(보간). 두 기준 시각이 하루보다 멀면 그 가운데를 더 물어 좁힙니다.
  //      → 쇼츠끼리의 순서는 정확하고, 영상·게시물과 섞일 때 하루 이내로만 어긋납니다.
  //   3) 묻기 한도(SHORT_ASK_MAX)를 넘거나 요청이 실패하면 예전처럼 날짜를 모르는 쇼츠에서 멈추고 저장하지 않습니다
  //      (날짜 없이 저장하면 최신 글로 잘못 정렬되기 때문).
  // 이미 모은 쇼츠(DB에 날짜가 있음)는 날짜 없이 보내도 서버가 예전 날짜를 그대로 둡니다.
  //
  // 동영상 탭도 같은 방법을 씁니다. 목록의 "1개월 전"·"1년 전"은 한 달·한 해를 뭉뚱그린 것이라(1개월 전 = 30~59일 전),
  // 그대로 바꾸면 30~59일 된 영상이 모두 '30일 전'에 몰리고, "2개월 전"(60일 넘음)이 60일 기간 안으로 잘못 들어옵니다.
  //   - RSS(최근 15개)에 있는 영상은 정확한 시각을 씁니다.
  //   - "N개월 전"·"N년 전" 영상 중 기간 안일 수 있는 것(가장 늦은 경우가 기간 안)만 위처럼 묻고 나눠 채웁니다.
  //     "N일 전"·"N주 전"은 하루~한 주 오차라 그대로 둡니다.
  //   - 묻기 한도를 넘거나 실패하면 예전처럼 대략적인 날짜로 저장합니다(쇼츠와 달리 멈추지 않음).
  // 서버는 두 날짜 중 이른 쪽을 남기므로(대략적인 날짜는 늘 실제보다 늦음), 이미 모은 영상도 다시 보면 정확한 날짜로 바뀝니다.
  const SHORT_ASK_MAX = 150;          // 한 번 수집에서 쇼츠·영상 날짜를 묻는 최대 횟수
  const SHORT_REFINE_MS = 86400000;   // 보간하는 두 기준 시각이 이보다 멀면 가운데를 더 물어봄(하루)
  async function shortsDates(channelId) {
    const out = { ok: false, dates: {}, oldest: 0 };
    if (!/^UC[\w-]{22}$/.test(channelId || "")) return out;
    try {
      const res = await fetch("/feeds/videos.xml?channel_id=" + channelId, { credentials: "omit" });
      if (!res.ok) return out;
      // 글자로 읽습니다. 유튜브 페이지는 Trusted Types 정책이 걸려 있어 DOMParser.parseFromString이 막힙니다(예전에는 여기서 실패해 쇼츠를 하나도 못 모았음).
      const xml = await res.text();
      const entries = xml.split(/<entry[\s>]/).slice(1);
      for (const e of entries) {
        const idm = /<yt:videoId>\s*([\w-]{11})\s*<\/yt:videoId>/.exec(e);
        const pm = /<published>\s*([^<]+?)\s*<\/published>/.exec(e);
        const t = pm ? Date.parse(pm[1]) : NaN;
        if (!idm || Number.isNaN(t)) continue;
        out.dates[idm[1]] = new Date(t).toISOString();
        if (!out.oldest || t < out.oldest) out.oldest = t;
      }
      out.ok = Object.keys(out.dates).length > 0;
    } catch (e) { /* 날짜 없이 진행(새 쇼츠는 저장하지 않음) */ }
    return out;
  }

  // 이 채널 페이지에서 읽은 채널 ID(UC…)와 지금의 @핸들. 서버가 계정에 적어 둡니다.
  //  · 채널 ID: 다음부터 /channel/ 주소로 모읍니다(@핸들이 바뀌어도 계속 모으게).
  //  · @핸들: 채널 주소로 추가해 핸들을 몰랐거나 채널이 핸들을 바꿨을 때 화면에 지금 핸들이 보이게.
  let seenChannelId = "", seenHandle = "";
  async function collectApiWithId(o) {
    const r = await collectApi(o);
    return r && { ...r, channelId: seenChannelId, channelHandle: seenHandle };
  }

  async function collectApi({ maxPages, emit, timeUp, since, isKnown }) {
    const pm = /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/(videos|shorts|posts|community)\/?$/.exec(location.pathname);
    if (!pm) return null;
    const isShorts = pm[2] === "shorts", isPosts = pm[2] === "posts" || pm[2] === "community", isVideos = pm[2] === "videos";
    // 쇼츠는 실패해도 화면 스크롤 방식으로 넘어가지 않습니다(그 방식은 날짜를 몰라 잘못 정렬된 글을 모음)
    const fail = (why) => (isShorts ? { pages: 0, total: 0, why: "쇼츠 목록을 읽지 못함(" + why + ", 데이터 요청)" } : null);
    try {
      const html = await (await fetch(location.href, { credentials: "include" })).text();
      const key = (/"INNERTUBE_API_KEY":"([^"]+)"/.exec(html) || [])[1];
      const ver = (/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/.exec(html) || [])[1];
      const mm = /var ytInitialData\s*=\s*(\{.*?\});<\/script>/s.exec(html);
      if (!key || !ver || !mm) return fail("페이지 데이터 없음");
      const data = JSON.parse(mm[1]);
      const chMeta = (data.metadata || {}).channelMetadataRenderer || {};
      if (/^UC[\w-]{22}$/.test(chMeta.externalId || "")) seenChannelId = chMeta.externalId;
      {
        const hm = /^https?:\/\/(?:www\.)?youtube\.com\/@([^/?#]+)/.exec(chMeta.vanityChannelUrl || "");
        if (hm) { try { seenHandle = decodeURIComponent(hm[1]); } catch (e) { seenHandle = hm[1]; } }
      }
      const author = clip(chMeta.title, 80);
      const runsText = (t) => (t && (t.simpleText || (t.runs || []).map((r) => r.text).join(""))) || "";
      const rss = isShorts || isVideos ? await shortsDates(chMeta.externalId) : null;

      // 쇼츠 하나의 정확한 게시 시각(밀리초). 페이지를 열지 않고 정보 요청만 보냅니다. 실패하면 0.
      let asks = 0;
      const shortDate = async (vid) => {
        if (asks >= SHORT_ASK_MAX || timeUp()) return 0;
        asks += 1;
        await new Promise((r) => setTimeout(r, 300 + Math.random() * 300));   // 몰아서 묻지 않게(봇처럼 보이지 않게)
        try {
          const res = await fetch("/youtubei/v1/player?key=" + encodeURIComponent(key) + "&prettyPrint=false", {
            method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: ver, hl: "ko", gl: "KR" } }, videoId: vid }),
          });
          if (!res.ok) return 0;
          const mf = (((await res.json()) || {}).microformat || {}).playerMicroformatRenderer || {};
          const t = Date.parse(mf.publishDate || mf.uploadDate || "");
          return Number.isNaN(t) ? 0 : t;
        } catch (e) {
          return 0;
        }
      };
      // 지금까지 받은 쇼츠·영상(목록 순서 그대로)과 정확히 아는 시각(RSS·직접 물어봄). 보간한 시각은 기준으로 쓰지 않습니다.
      const all = [], exact = new Map();
      // 쇼츠: 날짜가 없고 처음 보는 것 / 영상: 뭉뚱그린 날짜(_coarse)인데 기간 안일 수 있는 것
      const need = (k) => isShorts ? !all[k].publishedAt && !(isKnown && isKnown(all[k].id))
        : !!all[k]._coarse && !(since && Date.parse(all[k].publishedAt) < since);
      const ask = async (k) => {
        if (exact.has(k)) return exact.get(k);
        const t = await shortDate(all[k].id.slice(3));
        if (t) { exact.set(k, t); all[k].publishedAt = new Date(t).toISOString(); all[k]._coarse = false; }
        return t;
      };
      const anchorBefore = (k) => { for (let i = k - 1; i >= 0; i--) if (exact.has(i)) return i; return -1; };
      const anchorAfter = (k, upto) => { for (let i = k + 1; i <= upto; i++) if (exact.has(i)) return i; return -1; };
      // from~upto 사이 날짜가 필요한 쇼츠를 채웁니다. 못 채운 첫 위치를 돌려줍니다(다 채우면 -1).
      const fill = async (from, upto) => {
        for (let k = from; k <= upto; k++) {
          while (need(k)) {
            const a = anchorBefore(k), b = anchorAfter(k, upto);
            if (a < 0 || b < 0) { if (!(await ask(k))) return k; break; }   // 앞이나 뒤에 기준이 없으면 직접 물어봄
            const ta = exact.get(a), tb = exact.get(b);
            if (ta - tb > SHORT_REFINE_MS) {   // 기준이 하루보다 멀면 가운데(사이에 하나뿐이면 그 쇼츠)를 물어 좁힘
              if (!(await ask(b - a > 2 ? (a + b) >> 1 : k))) return k;
              continue;
            }
            const t = Math.min(ta, Math.max(tb, ta + ((tb - ta) * (k - a)) / (b - a)));
            all[k].publishedAt = new Date(Math.round(t)).toISOString();
            all[k]._coarse = false;
          }
        }
        return -1;
      };

      // 쇼츠 한 개: 새 형식(shortsLockupViewModel)과 예전 형식(reelItemRenderer). 영상과 같이 '유튜브 영상'으로 저장합니다(날짜순으로 섞여 보이게).
      const toShort = (it) => {
        const c = it && it.richItemRenderer && it.richItemRenderer.content;
        if (!c) return null;
        let id = "", title = "", thumb = "";
        if (c.shortsLockupViewModel) {
          const s = c.shortsLockupViewModel;
          const ep = (((s.onTap || {}).innertubeCommand || {}).reelWatchEndpoint) || {};
          id = ep.videoId || String(s.entityId || "").replace(/^shorts-shelf-item-/, "");
          title = (((s.overlayMetadata || {}).primaryText) || {}).content || "";
          const src = ((((s.thumbnailViewModel || {}).thumbnailViewModel || {}).image || {}).sources) || [];
          thumb = (src[src.length - 1] || {}).url || "";
        } else if (c.reelItemRenderer) {
          const r = c.reelItemRenderer;
          id = r.videoId;
          title = runsText(r.headline);
          const th = ((r.thumbnail || {}).thumbnails) || [];
          thumb = (th[th.length - 1] || {}).url || "";
        } else return null;
        if (!/^[\w-]{11}$/.test(id || "") || !title) return null;
        return {
          id: "yt:" + id, source: "youtube-video",
          url: "https://www.youtube.com/shorts/" + id,
          title: clip(title, 200), author,
          thumb: /^https:\/\/i\.ytimg\.com\//.test(thumb) ? thumb : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
          publishedText: "", publishedAt: (rss && rss.dates[id]) || "",
        };
      };

      const toVideo = (it) => {
        const v = it && it.richItemRenderer && it.richItemRenderer.content;
        if (!v) return null;
        let id = "", title = "", pub = "";
        if (v.lockupViewModel) {
          const l = v.lockupViewModel;
          if (l.contentType && l.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
          id = l.contentId;
          const md = (l.metadata || {}).lockupMetadataViewModel || {};
          title = (md.title || {}).content;
          const rows = (((md.metadata || {}).contentMetadataViewModel || {}).metadataRows) || [];
          for (const r of rows) for (const p of r.metadataParts || []) {
            const t = ((p && p.text) || {}).content || "";
            if (TIME_TEXT.test(t)) pub = t;
          }
        } else if (v.videoRenderer) {
          const r = v.videoRenderer;
          id = r.videoId;
          title = runsText(r.title);
          pub = runsText(r.publishedTimeText);
        } else return null;
        if (!/^[\w-]{11}$/.test(id || "") || !title) return null;
        const pubText = clip(pub, 40);
        const exactAt = rss && rss.dates[id];
        return {
          id: "yt:" + id, source: "youtube-video",
          url: "https://www.youtube.com/watch?v=" + id,
          title: clip(title, 200), author,
          thumb: "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
          publishedText: pubText, publishedAt: exactAt || relativeToIso(pubText),
          _exact: !!exactAt, _coarse: !exactAt && COARSE_TEXT.test(pubText),
        };
      };

      const toPost = (it) => {
        const p = it && it.backstagePostThreadRenderer && it.backstagePostThreadRenderer.post && it.backstagePostThreadRenderer.post.backstagePostRenderer;
        if (!p || !p.postId) return null;
        const text = clip(runsText(p.contentText), 280);
        // 첨부 사진: 첨부 데이터 안에서 처음 나오는 이미지 주소, 영상이면 그 영상의 썸네일
        let thumb = "";
        const att = p.backstageAttachment;
        if (att) {
          const walkImg = (o, d) => {
            if (thumb || !o || typeof o !== "object" || d > 12) return;
            if (Array.isArray(o.thumbnails) && o.thumbnails.length) { const u = (o.thumbnails[o.thumbnails.length - 1] || {}).url; if (/^https:\/\//.test(u || "")) { thumb = bigImg(u, 640); return; } }
            for (const k in o) walkImg(o[k], d + 1);
          };
          walkImg(att, 0);
          if (!thumb) { const vid = JSON.stringify(att).match(/"videoId":"([\w-]{11})"/); if (vid) thumb = "https://i.ytimg.com/vi/" + vid[1] + "/hqdefault.jpg"; }
        }
        if (!text && !thumb) return null;
        const pubText = clip(runsText(p.publishedTimeText), 40);
        return {
          id: "ytpost:" + p.postId, source: "youtube-post",
          url: "https://www.youtube.com/post/" + p.postId,
          title: text || "(이미지 게시물)", author: clip(runsText(p.authorText), 80) || author,
          thumb, publishedText: pubText, publishedAt: relativeToIso(pubText),
          detail: postInfo(p),   // 자세히 보기 내용(서버가 DB에 저장해 두고, 게시물을 열 때 바로 돌려줌)
          _noStop: !!p.pinnedText, // 고정 게시물은 순서에서 벗어나므로 멈춤 판단에서 제외
        };
      };

      const conv = isPosts ? toPost : isShorts ? toShort : toVideo;
      const listOf = (arr) => (arr || []).map(conv).filter(Boolean);
      const nextToken = (arr) => {
        const c = (arr || []).find((x) => x.continuationItemRenderer);
        return c ? c.continuationItemRenderer.continuationEndpoint.continuationCommand.token : null;
      };

      // 첫 묶음: 영상은 richGridRenderer.contents, 게시물은 게시물 항목이 든 배열
      let first = null;
      const walk = (o, d) => {
        if (first || !o || typeof o !== "object" || d > 50) return;
        if (!isPosts && o.richGridRenderer && Array.isArray(o.richGridRenderer.contents)) { first = o.richGridRenderer.contents; return; }
        if (isPosts && Array.isArray(o) && o.some((x) => x && x.backstagePostThreadRenderer)) { first = o; return; }
        for (const k in o) walk(o[k], d + 1);
      };
      walk(data, 0);
      if (!first) return isShorts ? { pages: 0, total: 0, why: "목록 끝(쇼츠 없음, 데이터 요청)" } : null;

      let batch = first, pages = 0, total = 0;
      while (batch) {
        let items = listOf(batch);
        // 쇼츠·영상: 날짜를 채웁니다(위 설명). 못 채운 새 쇼츠가 있으면 그 앞까지만 보내고 멈춥니다(영상은 대략적인 날짜로 보냄).
        let cut = -1;
        if ((isShorts || isVideos) && items.length) {
          const base = all.length;
          items.forEach((x, i) => { all.push(x); if (isShorts ? x.publishedAt : x._exact) exact.set(base + i, Date.parse(x.publishedAt)); });
          let end = all.length - 1;
          if (items.some((_, i) => need(base + i))) {
            const tEnd = await ask(end);   // 이 묶음의 마지막 쇼츠·영상
            if (!tEnd) {
              if (isShorts) cut = items.findIndex((_, i) => need(base + i));
            } else {
              if (since && tEnd < since) {
                // 가져올 기간의 끝이 이 묶음 안에 있음: 이진 탐색으로 기간 밖 첫 쇼츠를 찾습니다
                let lo = base - 1, hi = end;
                for (let i = base; i < end; i++) {
                  if (!exact.has(i)) continue;
                  if (exact.get(i) >= since) lo = i; else { hi = i; break; }
                }
                while (hi - lo > 1) {
                  const mid = (lo + hi) >> 1, t = await ask(mid);
                  if (!t) break;
                  if (t >= since) lo = mid; else hi = mid;
                }
                end = hi - lo > 1 ? end : hi;   // 찾았으면 기간 밖 첫 쇼츠까지만(그 쇼츠에서 emit이 멈춤)
              }
              const miss = await fill(base, end);
              cut = isShorts && miss >= 0 ? miss - base : -1;
            }
          }
          items = all.slice(base, cut >= 0 ? base + cut : end + 1);
        }
        total += items.length;
        if (emit(items)) return { pages, total, why: "기간 밖 글 도달(데이터 요청)" };
        if (cut >= 0) {
          const beyond = rss && rss.ok && rss.oldest && rss.oldest < (since || 0);
          return { pages, total, why: beyond ? "기간 밖 글 도달(데이터 요청 · 쇼츠 날짜는 RSS)" : "날짜 없음(쇼츠, 날짜 확인 " + asks + "회 · 데이터 요청)" };
        }
        const tok = nextToken(batch);
        if (!tok) return { pages, total, why: "목록 끝(데이터 요청)" };
        if (++pages >= maxPages) return { pages, total, why: "한도(데이터 요청)" };
        if (timeUp()) return { pages, total, why: "시간 한도(데이터 요청)" };
        const res = await fetch("/youtubei/v1/browse?key=" + encodeURIComponent(key) + "&prettyPrint=false", {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: ver, hl: "ko", gl: "KR" } }, continuation: tok }),
        });
        if (!res.ok) return pages ? { pages, total, why: "요청 오류 " + res.status } : fail("요청 오류 " + res.status);
        const j = await res.json();
        const act = (j.onResponseReceivedActions || j.onResponseReceivedEndpoints || [])[0];
        batch = act && act.appendContinuationItemsAction ? act.appendContinuationItemsAction.continuationItems : null;
        if (!batch) return { pages, total, why: "목록 끝(데이터 요청)" };
        await new Promise((r) => setTimeout(r, 100 + Math.random() * 120));
      }
      return { pages, total, why: "목록 끝(데이터 요청)" };
    } catch (e) {
      return fail("오류");
    }
  }

  start({ source: "youtube", scan, login, search, post, collectApi: collectApiWithId });
})();
