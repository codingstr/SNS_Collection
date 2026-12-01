/* ---------- 목록 ---------- */
const rtf = new Intl.RelativeTimeFormat("ko", { numeric: "auto" });
function relative(ms) {
  const diff = (ms - Date.now()) / 1000;
  for (const [u, s] of [["day", 86400], ["hour", 3600], ["minute", 60]]) if (Math.abs(diff) >= s) return rtf.format(Math.round(diff / s), u);
  return "방금";
}
// 기간은 계정마다 따로 정합니다(계정에 days가 있으면 그 기간으로 가져오고 보여줍니다). 없는 계정은 기본 기간(periodDays)을 따릅니다.
let periodDays = 30;
const publishedMs = (it) => { const t = Date.parse(it.publishedAt || ""); return Number.isNaN(t) ? it.collectedAt : t; };
// 추적 계정 ID → 계정. 글마다 tracked.find를 하면 (글 5000 × 계정 30)번 비교하므로, 목록이 바뀔 때만 한 번 만듭니다.
// (tracked는 늘 새 배열로 바꿔 끼우므로 배열이 같으면 내용도 같습니다)
let _tmapOf = null, _tmap = new Map();
function trackedOf(id) {
  if (_tmapOf !== tracked) { _tmapOf = tracked; _tmap = new Map(tracked.map((t) => [t.id, t])); }
  return _tmap.get(id) || null;
}
// 글이 이어진 이 사용자의 모든 추적 계정. 인스타 공동 게시물처럼 한 글이 두 계정에 올라오면 둘 다(서버의 vias). 예전 형식은 via 하나.
const viasOf = (it) => (it.vias && it.vias.length ? it.vias : it.via ? [it.via] : []);
// 유튜브 글의 종류: video(일반 영상) / short(쇼츠) / post(게시물). 다른 매체는 ""
const ytKind = (it) => (it.source === "youtube-post" ? "post" : it.source === "youtube-video" ? (/\/shorts\//.test(it.url || "") ? "short" : "video") : "");
const YT_KIND_LABEL = { video: "일반 영상", short: "쇼츠", post: "게시물" };
// 유튜브 영상 칸의 롱폼/쇼츠 거르기: 칸(채널)마다 따로 고릅니다(ytLen, core.js). 영상 칸 머리글 오른쪽의 '유튜브 아이콘 / 모두 / 쇼츠 아이콘'
// 같은 채널의 영상 칸은 사람별 화면·유튜브 탭·전체 보기에서 같은 선택을 씁니다
const ytKeyOf = (ids, fb) => [...(ids || [])].find((id) => id.split(":")[0] === "youtube") || fb || "";
const ytLenOf = (key) => (ytLen[key] === "long" || ytLen[key] === "short" ? ytLen[key] : "both");
const ytLenOk = (m) => (it) => it.source !== "youtube-video" || m === "both" || (ytKind(it) === "short") === (m === "short");
const ytLenEmpty = (m) => "이 기간에 모은 " + (m === "short" ? "쇼츠가" : "롱폼 영상이") + " 없습니다.";
function ytLenBar(key) {
  const cur = ytLenOf(key);
  const bar = el("div", { class: "segbar ytlen", role: "group", "aria-label": "유튜브 영상 종류" });
  [["long", "롱폼만"], ["both", "모두"], ["short", "쇼츠만"]].forEach(([m, label]) => {
    const b = el("button", { type: "button", class: cur === m ? "active" : "", "aria-label": label, "aria-pressed": String(cur === m) });
    if (m === "long") b.appendChild(typeof pIcon === "function" ? pIcon("youtube") : document.createTextNode("롱"));
    else if (m === "short") b.innerHTML = SHORTS_SVG;
    else b.textContent = "모두";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (cur === m) return;
      if (m === "both") delete ytLen[key]; else ytLen[key] = m;
      try { localStorage.setItem("snsYtLen", JSON.stringify(ytLen)); } catch (e2) {}
      const st = ($("grid") || {}).scrollTop || 0;   // 아래쪽 칸에서 골라도 보던 자리 그대로
      renderList(); requestAnimationFrame(() => { const g = $("grid"); if (g) g.scrollTop = st; });
      if (window.searchDrop) searchDrop(true);   // 글 검색 결과 상자 안의 칸이면 그 상자도
    });
    bar.appendChild(b);
  });
  return bar;
}
// 머리글 오른쪽 끝에 붙는 버튼 묶음(롱/쇼츠 선택 + 전체 보기). 줄이 좁아 넘어가도 둘이 함께 다닙니다
const headActs = (...nodes) => el("span", { class: "sh-acts" }, nodes.filter(Boolean));
// 쇼츠 카드 오른쪽 아래의 쇼츠 아이콘
const SHORTS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#ff0033" fill-rule="evenodd" d="M17.77 10.32c-.77-.32-1.2-.5-1.2-.5L18 9.06c1.84-.96 2.53-3.23 1.56-5.06s-3.24-2.53-5.07-1.56L6 6.94c-1.29.68-2.07 2.04-2 3.49.07 1.42.93 2.67 2.22 3.25.03.01 1.2.5 1.2.5L6 14.93c-1.83.97-2.53 3.24-1.56 5.07.97 1.83 3.24 2.53 5.07 1.56l8.5-4.5c1.29-.68 2.06-2.04 1.99-3.49-.07-1.42-.94-2.68-2.23-3.25z"/><path fill="#fff" d="M10 14.65v-5.3L15 12l-5 2.65z"/></svg>';
// 이 계정(v)으로 이 글을 홈 전체에 보여 줄지: 보이는 모든 그룹에서 끈 유튜브 종류의 글은 뺍니다(추적 계정 관리의 유튜브 숨김 설정).
// 그룹 줄 안에서는 그 그룹의 설정만 봅니다(pShows)
const viaShows = (v, it) => { peopleMap(); const o = _viaOff.get(v); return !(o && o.has(ytKind(it))); };
// 계정별 기간이 있으면 그 계정의 글은 그 기간으로, 없으면 맨 위 기간으로 거릅니다.
// 공지 글은 기간과 관계없이 모두 보입니다(공지 그룹의 보기 방식은 hiddenVias·noticeShown이 따로 봄). 서버도 공지 글은 지우지 않음
const inPeriod = (it) => {
  if (viasOf(it).some((v) => NOTICE_IDS.has(v))) return true;
  const t = it.via ? trackedOf(it.via) : null;
  const d = (t && t.days) || periodDays;
  return !d || publishedMs(it) >= Date.now() - d * 86400000;
};

// 카드는 폭 240px 안팎인데 원본 썸네일(특히 인스타그램)은 1000px 이상이라, 큰 채로 올려 두면 메모리·디코딩 부담으로 스크롤이 끊깁니다.
// 한 번 받아서 폭 520px(2배 화면 대응)로 줄인 JPEG로 바꿔 쓰고, 같은 주소는 다시 받지 않습니다. 줄이기가 막히면(CORS 등) 원본을 그대로 씁니다.
// 줄인 그림은 최근에 쓴 것부터 SMALL_MAX장만 기억하고, 밀려난 것은 메모리에서 풉니다(URL.revokeObjectURL).
const SMALL_MAX = 600;
const smallCache = new Map(); // 원본 주소 -> 줄인 그림 주소 (Map 순서 = 최근에 쓴 순서)
function smallGet(url) {
  const u = smallCache.get(url);
  if (u !== undefined) { smallCache.delete(url); smallCache.set(url, u); } // 최근에 씀으로 표시
  return u;
}
function smallPut(url, u) {
  smallCache.delete(url);
  smallCache.set(url, u);
  while (smallCache.size > SMALL_MAX) {
    const [k, v] = smallCache.entries().next().value;
    smallCache.delete(k);
    if (v.startsWith("blob:")) URL.revokeObjectURL(v);
  }
}
// 그림을 다른 사이트에서 읽어 줄이는 것(CORS)을 허용하지 않는 곳(인스타그램 CDN 등): 몇 번 실패하면 그 곳은 바로 원본으로 띄웁니다.
// (예전에는 그림마다 받기 실패 → 다른 방법 실패 → 원본, 이렇게 요청이 세 번씩 갔습니다)
const noCorsHits = new Map();
const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return ""; } };
// 인스타그램(메타 CDN) 그림 주소는 만료 시각(oe=, 16진수 초)이 지나면 403으로 막힙니다. 지난 주소는 아예 요청하지 않고,
// 한 번 실패한 주소는 기억해 두었다가 다시 그릴 때 또 요청하지 않습니다. 서버가 보관한 그림(/api/thumb/…)은 만료가 없습니다.
const imgBad = new Set();
function thumbOk(u) {
  if (/^\/api\/thumb\//.test(u || "")) return true;
  if (!/^https:\/\//.test(u || "") || imgBad.has(u)) return false;
  const m = /[?&]oe=([0-9a-f]{6,10})(?:&|$)/i.exec(u);
  return !m || parseInt(m[1], 16) * 1000 > Date.now();
}
const smallQueue = [];
let smallActive = 0;
function pumpSmall() {
  while (smallActive < 3 && smallQueue.length) {
    const { url, img } = smallQueue.shift();
    const hit = smallGet(url);
    if (hit !== undefined) { if (img.isConnected) img.src = hit; continue; }
    if (!img.isConnected) continue; // 기다리는 사이 화면에서 사라진 카드
    if (!thumbOk(url)) { img.remove(); continue; } // 기다리는 사이 만료됐거나 다른 카드에서 실패한 주소
    smallActive++;
    const host = hostOf(url);
    const done = () => { smallActive--; pumpSmall(); };
    const direct = () => { if (img.isConnected) { img.onerror = () => { imgBad.add(url); img.remove(); }; img.src = url; } done(); };
    const bad = () => { imgBad.add(url); img.remove(); done(); };
    const corsFailed = () => { noCorsHits.set(host, (noCorsHits.get(host) || 0) + 1); direct(); };
    if ((noCorsHits.get(host) || 0) >= 3) { direct(); continue; }
    // 받아서 줄이는 것(디코딩·인코딩)을 메인 화면 작업과 따로(비동기) 처리합니다.
    if (typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function") {
      fetch(url, { mode: "cors", referrerPolicy: "no-referrer", credentials: "omit" })
        .then((r) => { if (!r.ok) { const e = new Error("http"); e.status = r.status; throw e; } return r.blob(); }, (e) => { e.cors = true; throw e; })
        .then((blob) => createImageBitmap(blob, { resizeWidth: 520, resizeQuality: "medium" }))
        .then((bm) => {
          const oc = new OffscreenCanvas(bm.width, bm.height);
          oc.getContext("2d").drawImage(bm, 0, 0);
          if (bm.close) bm.close();
          return oc.convertToBlob({ type: "image/jpeg", quality: 0.82 });
        })
        .then((b2) => { const u = URL.createObjectURL(b2); smallPut(url, u); if (img.isConnected) img.src = u; done(); })
        // 받기 자체가 막혔으면(CORS) 다른 방법도 똑같이 막히므로 바로 원본으로. 서버가 거절(403·404 등)했으면 원본도 같으므로 다시 요청하지 않음
        .catch((e) => { if (e && e.cors) corsFailed(); else if (e && e.status >= 400 && e.status < 500) bad(); else direct(); });
      continue;
    }
    // 오래된 브라우저: 그림을 불러와 캔버스로 줄입니다.
    const t = new Image();
    t.crossOrigin = "anonymous"; t.referrerPolicy = "no-referrer"; t.decoding = "async";
    t.onerror = corsFailed;
    t.onload = () => {
      try {
        const w = Math.min(520, t.naturalWidth || 520);
        if (!t.naturalWidth || t.naturalWidth <= 560) { smallPut(url, url); if (img.isConnected) img.src = url; done(); return; } // 이미 작으면 그대로
        const c = document.createElement("canvas");
        c.width = w; c.height = Math.max(1, Math.round((t.naturalHeight * w) / t.naturalWidth));
        c.getContext("2d").drawImage(t, 0, 0, c.width, c.height);
        c.toBlob((b) => {
          if (!b) { direct(); return; }
          const u = URL.createObjectURL(b);
          smallPut(url, u);
          if (img.isConnected) img.src = u;
          done();
        }, "image/jpeg", 0.82);
      } catch (e) { direct(); }
    };
    t.src = url;
  }
}
function loadSmall(url, img) {
  const hit = smallGet(url);
  if (hit !== undefined) { img.src = hit; return; }
  smallQueue.push({ url, img });
  pumpSmall();
}
function loadImg(url, img) {
  if (!thumbOk(url)) { img.remove(); return; }
  // 서버가 보관한 썸네일은 이미 작게 줄여 둔 것이라 그대로 띄웁니다(브라우저가 1년 동안 캐시)
  if (url.startsWith("/api/thumb/")) { img.onerror = () => { imgBad.add(url); img.remove(); }; img.src = url; return; }
  loadSmall(url, img);
}
// 화면 근처(위아래 약 1200px)의 그림만 메모리에 올리고, 멀어지면 내려놓습니다(인스타그램 252장처럼 큰 그림이 수백 장 쌓여 렉 걸리는 것 방지). 칸 크기는 16:9로 고정이라 다시 올려도 위치가 안 밀립니다.
const imgObserver = new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    const img = e.target;
    if (e.isIntersecting) { if (!img.getAttribute("src") && img.isConnected) loadImg(img.dataset.src, img); }
    else if (img.getAttribute("src")) img.removeAttribute("src");
  });
}, { rootMargin: "1200px 0px" });

// 유튜브 플레이어 주소 뒤에 붙이는 값. enablejsapi·origin: 이 화면에서 볼륨을 바꿀 수 있게(↑ ↓, 아래 ytVolume)
const YT_PARAMS = () => "?autoplay=1&rel=0&enablejsapi=1&origin=" + encodeURIComponent(location.origin);
// 글 열기: 유튜브 영상·X·인스타그램 글은 이 페이지 안에서 바로 보고, 그 밖(유튜브 게시물 등)은 새 크롬 창으로 엽니다.
function embedFor(it) {
  const u = it.url || "";
  let m;
  if (it.source === "youtube-video" && (m = /[?&]v=([\w-]{11})/.exec(u))) return { src: "https://www.youtube-nocookie.com/embed/" + m[1] + YT_PARAMS(), ratio: "16 / 9", yt: true };
  // 쇼츠는 세로 화면(9:16)으로 보여 줍니다
  if (it.source === "youtube-video" && (m = /youtube\.com\/shorts\/([\w-]{11})/.exec(u))) return { src: "https://www.youtube-nocookie.com/embed/" + m[1] + YT_PARAMS(), ratio: "9 / 16", kind: "short", yt: true };
  if (it.source === "x" && (m = /\/status\/(\d+)/.exec(u))) return { src: "https://platform.twitter.com/embed/Tweet.html?id=" + m[1] + "&dnt=true&lang=ko&theme=" + (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"), h: 420, tweet: m[1] };
  if (it.source === "instagram" && (m = /instagram\.com\/(p|reel|tv)\/([\w-]+)/.exec(u))) return { src: "https://www.instagram.com/" + m[1] + "/" + m[2] + "/embed", h: 700 };
  return null;
}
// 새 탭: 기능 문자열에 크기·popup이 없으면 브라우저는 새 탭으로 엽니다.
function openTab(url) { if (/^https:\/\//.test(url || "")) window.open(url, "_blank", "noopener,noreferrer"); }
// 새 창: popup과 크기·위치를 주면 탭이 아니라 따로 떨어진 창으로 열립니다(화면 가운데, 화면의 약 80%×90%).
function openWindow(url) {
  if (!/^https:\/\//.test(url || "")) return;
  const s = window.screen, aw = s.availWidth || 1280, ah = s.availHeight || 800;
  const w = Math.min(1100, Math.round(aw * 0.8)), h = Math.round(ah * 0.9);
  const x = Math.round((s.availLeft || 0) + (aw - w) / 2), y = Math.round((s.availTop || 0) + (ah - h) / 2);
  window.open(url, "_blank", "popup,noopener,noreferrer,width=" + w + ",height=" + h + ",left=" + x + ",top=" + y);
}
let viewerUrl = "";
let viewCtx = [], viewIdx = -1;
// 누른 카드가 속한 줄(또는 격자)의 카드들을 이전/다음 이동 순서로 씁니다.
function setViewCtx(a, it) {
  const p = a.parentElement;
  viewCtx = p ? Array.from(p.children).filter((n) => n._item).map((n) => n._item) : [it];
  viewIdx = viewCtx.indexOf(it);
  if (viewIdx < 0) { viewCtx = [it]; viewIdx = 0; }
}
function updateNav() {
  const many = viewCtx.length > 1;
  $("vPrev").hidden = $("vNext").hidden = !many;
  $("vPrev").disabled = viewIdx <= 0;
  $("vNext").disabled = viewIdx >= viewCtx.length - 1;
}
function navView(d) {
  const n = viewIdx + d;
  if (n < 0 || n >= viewCtx.length) return;
  viewIdx = n;
  openItem(viewCtx[n]);
}
function closeViewer() { $("viewer").hidden = true; $("vBody").textContent = ""; setViewerKind(""); ytFrame = null; }
// 보기 창 모양: X 글은 글 폭(최대 550px)에 맞춘 좁은 창, 쇼츠는 세로 영상 크기에 꼭 맞춘 창, 그 밖은 기본
function setViewerKind(k) { const v = document.querySelector("#viewer .viewer"); v.classList.toggle("vx", k === "x"); v.classList.toggle("vig", k === "instagram"); v.classList.toggle("vshort", k === "short"); $("viewer").classList.toggle("vshort", k === "short"); }
// X 공식 위젯(widgets.js): 글 내용 높이에 꼭 맞게 띄웁니다. 못 불러오면 iframe으로 대신합니다.
let twttrLoad = null;
function loadTwttr() {
  if (window.twttr && window.twttr.widgets && window.twttr.widgets.createTweet) return Promise.resolve(window.twttr);
  if (!twttrLoad) {
    twttrLoad = new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "https://platform.twitter.com/widgets.js"; sc.async = true; sc.charset = "utf-8";
      const t = setTimeout(() => reject(new Error("timeout")), 8000);
      sc.onload = () => { clearTimeout(t); window.twttr && window.twttr.widgets && window.twttr.widgets.createTweet ? resolve(window.twttr) : reject(new Error("no twttr")); };
      sc.onerror = () => { clearTimeout(t); reject(new Error("load")); };
      document.head.appendChild(sc);
    }).catch((e) => { twttrLoad = null; throw e; });
  }
  return twttrLoad;
}
// 임베드 iframe이 알려 주는 실제 높이로 맞춥니다(X: twttr.private.resize, 인스타: MEASURE). 고정 높이로 생기던 빈 여백을 없앱니다.
window.addEventListener("message", (e) => {
  if (e.origin !== "https://platform.twitter.com" && e.origin !== "https://www.instagram.com") return;
  let d = e.data;
  if (typeof d === "string") { try { d = JSON.parse(d); } catch (x) { return; } }
  if (!d || typeof d !== "object") return;
  let h = 0;
  const tw = d["twttr.embed"];
  if (tw && tw.method === "twttr.private.resize" && tw.params && tw.params[0]) h = Number(tw.params[0].height) || 0;
  if (d.type === "MEASURE" && d.details) h = Number(d.details.height) || 0;
  if (!h) return;
  document.querySelectorAll("#vBody iframe").forEach((f) => { if (f.contentWindow === e.source) f.style.height = Math.ceil(h) + "px"; });
});
const postCache = new Map();
function renderPost(p, it) {
  const wrap = el("div", { class: "post" });
  const head = el("div", { class: "ph2" });
  if (p.avatar) head.appendChild(el("img", { class: "av", src: p.avatar, alt: "", referrerpolicy: "no-referrer" }));
  const when = it.publishedAt && !Number.isNaN(Date.parse(it.publishedAt)) ? relative(Date.parse(it.publishedAt)) : p.time || it.publishedText || "";
  head.appendChild(el("div", { class: "who" }, [el("b", { text: p.author || it.author || "" }), el("span", { text: when })]));
  wrap.appendChild(head);
  if (p.text) wrap.appendChild(el("div", { class: "txt", text: p.text }));
  if (p.video && /^[\w-]{11}$/.test(p.video.id || "")) {
    const box = el("div", { class: "vid" });
    box.appendChild(el("iframe", { src: "https://www.youtube-nocookie.com/embed/" + p.video.id + "?rel=0", title: p.video.title || "첨부 영상", allow: "encrypted-media; picture-in-picture; fullscreen; clipboard-write", allowfullscreen: "", referrerpolicy: "strict-origin-when-cross-origin" }));
    wrap.appendChild(box);
  }
  if (p.images && p.images.length) {
    const g = el("div", { class: "imgs" });
    p.images.forEach((u) => g.appendChild(el("img", { src: u, alt: "", referrerpolicy: "no-referrer" })));
    wrap.appendChild(g);
  }
  return wrap;
}
async function openPost(it) {
  viewerUrl = it.url;
  setViewerKind("");
  updateNav();
  $("vTitle").textContent = it.author || "유튜브 게시물";
  const body = $("vBody");
  body.textContent = "";
  const wait = el("p", { class: "hint", style: "padding:24px", text: "게시물을 불러오는 중…" });
  body.appendChild(wait);
  $("viewer").hidden = false;
  // 보통은 서버가 저장해 둔 내용을 바로 돌려줍니다. 저장된 내용이 없는 예전 게시물만 서버가 직접 읽어 와서 오래 걸립니다.
  setTimeout(() => { if (wait.isConnected) wait.textContent = "서버에서 게시물을 읽어 오는 중… (처음 여는 예전 게시물은 10~30초 걸릴 수 있습니다)"; }, 1500);
  try {
    let p = postCache.get(it.url);
    if (!p) { p = await call("fetchPost", { url: it.url }, LONG_WAIT); postCache.set(it.url, p); }
    if ($("viewer").hidden || viewerUrl !== it.url) return;
    body.textContent = "";
    body.appendChild(renderPost(p, it));
  } catch (e) {
    if (viewerUrl !== it.url) return;
    body.textContent = "";
    body.appendChild(el("p", { class: "error", style: "padding:24px", text: "게시물을 불러오지 못했습니다. " + (e && e.message ? e.message : "") + " 위의 '새 탭으로 열기'나 '새 창으로 열기'로 원본을 열어 주세요." }));
  }
}
function openItem(it) {
  markSeen(it);
  ytFrame = null;   // 다른 글로 넘어가면 볼륨 조절 대상도 풂(유튜브 영상이면 아래에서 다시 정함)
  if (it.source === "youtube-post" && /^https:\/\/www\.youtube\.com\/post\//.test(it.url || "")) { openPost(it); return; }
  const e = embedFor(it);
  if (!e) { openTab(it.url); return; }
  viewerUrl = it.url;
  updateNav();
  setViewerKind(e.kind || (it.source === "x" ? "x" : it.source === "instagram" ? "instagram" : ""));
  $("vTitle").textContent = it.title || it.author || "";
  const body = $("vBody");
  body.textContent = "";
  $("viewer").hidden = false;
  const frame = () => {
    const f = el("iframe", { src: e.src, title: "글 보기", allow: "autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write", allowfullscreen: "", referrerpolicy: "strict-origin-when-cross-origin" });
    if (e.ratio) f.style.aspectRatio = e.ratio; else f.style.height = e.h + "px";
    return f;
  };
  if (it.source === "x" && e.tweet) {
    const wrap = el("div", { class: "xwrap" }, [el("p", { class: "hint", text: "글을 불러오는 중…" })]);
    body.appendChild(wrap);
    const url = it.url;
    const fallback = () => { if (viewerUrl !== url || !wrap.isConnected) return; wrap.textContent = ""; wrap.appendChild(frame()); };
    loadTwttr()
      .then((t) => t.widgets.createTweet(e.tweet, wrap, { theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light", align: "center", dnt: true, conversation: "none", lang: "ko" }))
      .then((node) => { if (!wrap.isConnected) return; if (!node) fallback(); else { const h = wrap.querySelector(".hint"); if (h) h.remove(); } })
      .catch(fallback);
    return;
  }
  const f = frame();
  body.appendChild(f);
  if (e.yt) ytWatch(f);
}
$("vClose").addEventListener("click", closeViewer);
$("vPrev").addEventListener("click", () => navView(-1));
$("vNext").addEventListener("click", () => navView(1));
// 글 보기 창 바깥의 회색 영역에서 휠을 돌리면 이전/다음 글로 이동합니다(아래로 = 다음).
let wheelNavAt = 0;
$("viewer").addEventListener("wheel", (ev) => {
  if (ev.target.closest && ev.target.closest(".viewer")) return;
  ev.preventDefault();
  const now = Date.now();
  if (now - wheelNavAt < 450 || Math.abs(ev.deltaY) < 4) return;
  wheelNavAt = now;
  navView(ev.deltaY > 0 ? 1 : -1);
}, { passive: false });
document.addEventListener("keydown", (e) => {
  if ($("viewer").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) || "";
  if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
  // 보기 창이 열려 있으면 ← →는 글 넘기기만: 뒤 화면(포커스가 남아 있는 카드 줄 등)이 같이 움직이지 않게 기본 동작을 막습니다.
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); navView(e.key === "ArrowLeft" ? -1 : 1); }
  // ↑ ↓: 유튜브 영상이면 볼륨, 그 밖의 글은 보기 창 안의 내용 스크롤(뒤 화면은 움직이지 않음)
  else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault(); e.stopPropagation();
    const up = e.key === "ArrowUp";
    if (ytFrame && ytFrame.isConnected) ytVolume(up ? 10 : -10);
    else $("vBody").scrollBy({ top: up ? -80 : 80 });
  }
}, true);
/* ---------- 유튜브 영상 볼륨(↑ ↓) ----------
   유튜브 플레이어(iframe)와 postMessage로 주고받습니다(유튜브 IFrame API의 메시지 형식).
   플레이어가 알려 주는 지금 볼륨(infoDelivery)을 기억해 두었다가 10씩 올리고 내립니다. */
let ytFrame = null, ytVol = 100, ytMuted = false, ytVolTimer = 0;
function ytSend(func, args) { if (ytFrame && ytFrame.contentWindow) ytFrame.contentWindow.postMessage(JSON.stringify({ event: "command", func, args: args || [] }), "*"); }
function ytWatch(f) {
  ytFrame = f; ytVol = 100; ytMuted = false;
  // 'listening'을 보내야 플레이어가 상태(볼륨 등)를 알려 줍니다. 로드 직후에는 못 받을 수 있어 몇 번 보냅니다.
  const hello = () => { if (ytFrame === f && f.contentWindow) f.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*"); };
  f.addEventListener("load", () => { hello(); setTimeout(hello, 500); setTimeout(hello, 1500); });
}
window.addEventListener("message", (ev) => {
  if (!ytFrame || ev.source !== ytFrame.contentWindow || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(ev.origin)) return;
  let d; try { d = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data; } catch (e) { return; }
  const info = d && d.event === "infoDelivery" && d.info;
  if (!info) return;
  if (typeof info.volume === "number") ytVol = info.volume;
  if (typeof info.muted === "boolean") ytMuted = info.muted;
});
function ytVolume(step) {
  const v = Math.max(0, Math.min(100, Math.round(((ytMuted ? 0 : ytVol) + step) / 10) * 10));
  ytVol = v; ytMuted = v === 0;
  ytSend("setVolume", [v]);
  ytSend(v === 0 ? "mute" : "unMute");
  // 화면 가운데에 잠깐 지금 볼륨을 보여 줍니다
  let b = $("vVol");
  if (!b) { b = el("div", { id: "vVol", class: "vvol", role: "status", "aria-live": "polite" }); $("viewer").appendChild(b); }
  b.textContent = (v === 0 ? "음소거" : "볼륨 " + v + "%");
  b.style.setProperty("--v", v + "%");
  b.hidden = false; b.classList.remove("out"); void b.offsetWidth; b.classList.add("show");
  clearTimeout(ytVolTimer);
  ytVolTimer = setTimeout(() => { b.classList.remove("show"); }, 900);
}
$("vTab").addEventListener("click", () => { openTab(viewerUrl); });
$("vWin").addEventListener("click", () => { openWindow(viewerUrl); });
$("viewer").addEventListener("click", (e) => { if (e.target === $("viewer")) closeViewer(); });


// 카드가 많을 때(검색 결과 등) 한꺼번에 수백 장을 그리면 이미지·레이어가 과해 화면이 깨지며 멈출 수 있어, 48장씩 스크롤에 맞춰 이어서 그립니다.

let backCtx = null; // 매체 이름을 눌러 들어오기 전 화면(돌아가기용)
// 매체 탭에서 '전체 보기'로 펼친 줄: { tab, key: 줄 이름표, kind: 유튜브 영상+게시물 화면의 줄 종류("youtube-video" 또는 "youtube-video|계정"), st: 돌아갈 스크롤 위치 }
let rowFocus = null;
function openRow(key, kind) { rowFocus = { tab: activeTab, key, kind: kind || "", st: ($("grid") || {}).scrollTop || 0 }; renderList(); const g = $("grid"); if (g) g.scrollTop = 0; }
function closeRow() { const st = rowFocus ? rowFocus.st : 0; rowFocus = null; renderList(); requestAnimationFrame(() => { const g = $("grid"); if (g) g.scrollTop = st; }); }
// "352건 · 인스타그램·X·유튜브": 매체 이름을 누르면 이 사람의 그 매체 글만 모아 봅니다.
// onPlat: 매체 이름을 눌렀을 때 할 일(없으면 홈에서 이 사람의 이 매체 글만 보기)
function platMeta(r, onPlat) {
  const span = el("span", { class: "n" });
  span.append(document.createTextNode(r.list.length + "건 · "));
  platOrder([...r.plats]).forEach((p, i) => {
    if (i) span.append(document.createTextNode("·"));
    const a = el("span", { class: "platlink", role: "button", tabindex: "0", text: PLATFORM[p] });
    const go = (e) => { e.stopPropagation(); e.preventDefault(); if (onPlat) { onPlat(p); return; } backCtx = { tab: activeTab, pf: personFocus, pp: personPlat, pg: page, st: ($("grid") || {}).scrollTop || 0 }; activeTab = "people"; personFocus = r.name; personPlat = p; renderList(); }; // 이 사람의 이 매체 글만
    a.addEventListener("click", go);
    a.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") go(e); });
    span.append(a);
  });
  return span;
}
// 글이 많은 격자(전체 보기·검색)는 개수 제한 없이, 처음에 48장만 그리고 끝에 가까워지면 48장씩 더 그립니다.
// 목록은 새 글이 오면 통째로 다시 그려지므로(keepView가 보던 카드를 찾아 제자리로), 같은 화면(key)을 다시 그릴 때는
// 이미 보여 준 만큼 + 한 묶음(새 글이 위에 끼어 밀린 만큼)을 한 번에 그려, 보던 카드가 그려져 있게 합니다.
let progKey = "", progShown = 0;
function appendProgressive(g, arr, key) {
  const step = 48;
  let n = 0, first = key === progKey && progShown > step ? progShown + step : step;
  progKey = key; progShown = 0;
  const sentinel = el("div", { style: "grid-column:1/-1;height:1px" });
  const more = (k) => {
    const end = Math.min(arr.length, n + k);
    for (; n < end; n++) g.insertBefore(card(arr[n]), sentinel);
    progShown = n;
    if (n >= arr.length) { io.disconnect(); sentinel.remove(); }
  };
  const io = new IntersectionObserver((es) => {
    if (!sentinel.isConnected) { io.disconnect(); return; }   // 목록을 다시 그려 사라진 격자
    if (es.some((e) => e.isIntersecting)) more(step);
  }, { rootMargin: "700px" });
  g.appendChild(sentinel);
  more(first);
  if (n < arr.length) io.observe(sentinel);
}

function card(it) {
  const kids = [];
  if (it.thumb && thumbOk(it.thumb)) {
    const img = el("img", { alt: "", referrerpolicy: "no-referrer", decoding: "async" });
    img.dataset.src = it.thumb;
    imgObserver.observe(img);
    kids.push(img);
  }
  const pub = it.publishedAt ? relative(Date.parse(it.publishedAt)) : it.publishedText || "";
  // 작성자는 따로 감싸 둡니다. 사람별 화면의 매체 칸은 머리글에 계정명이 있어 CSS로 숨깁니다
  const rest = [pub ? "게시 " + pub : "", "수집 " + relative(it.collectedAt)].filter(Boolean).join(" · ");
  const meta = el("div", { class: "meta" }, [...(it.author ? [el("span", { class: "who", text: it.author + " · " })] : []), document.createTextNode(rest)]);
  kids.push(el("div", { class: "body" }, [el("span", { class: "badge", text: SRC_LABELS[it.source] || it.source }), el("div", { class: "title", text: it.title }), meta]));
  const safe = /^https:\/\//.test(it.url || "") ? it.url : "#";
  // href를 달지 않아 브라우저가 마우스를 올렸을 때 왼쪽 아래에 주소 띠를 띄우지 않습니다. 열기는 클릭 처리로 대신합니다.
  const a = el("a", { class: "card", role: "link", tabindex: "0", "data-plat": tabOf(it.source), "data-src": it.source }, kids);
  a._item = it;
  if (ytKind(it) === "short") { a.classList.add("short"); const ic = el("span", { class: "shorts-ic", role: "img", "aria-label": "쇼츠" }); ic.innerHTML = SHORTS_SVG; a.appendChild(ic); }
  if (seen.has(it.id)) a.classList.add("seen");
  const outside = () => { if (safe !== "#") window.open(safe, "_blank", "noopener,noreferrer"); };
  // 일반 클릭은 이 페이지에서 보기/새 크롬 창으로, Ctrl·Shift·휠 클릭은 새 탭으로 엽니다.
  a.addEventListener("click", (e) => { if (e.button !== 0 || safe === "#") return; if (e.ctrlKey || e.metaKey || e.shiftKey) { outside(); return; } setViewCtx(a, it); openItem(it); });
  a.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); outside(); } });
  // 우클릭(안드로이드는 길게 누르기): 브라우저 메뉴 대신 글의 원래 주소를 복사합니다
  a.addEventListener("contextmenu", async (e) => {
    if (safe === "#") return;
    e.preventDefault();
    const ok = await copyText(safe);
    toast(ok ? "글 주소를 복사했습니다." : "주소를 복사하지 못했습니다.", ok ? undefined : "error");
  });
  a.addEventListener("keydown", (e) => { if (e.key === "Enter" && safe !== "#") { e.preventDefault(); setViewCtx(a, it); openItem(it); } });
  return a;
}

// 한 줄(가로 스크롤) 채우기: 모든 카드를 같은 높이로 늘려 나란히 놓습니다.
function fillRow(grid, arr) { arr.forEach((it) => grid.appendChild(card(it))); }
// 구역 머리: 이름 대신 매체 아이콘만 보여줍니다.
function srcIcon(k) {
  const pf = tabOf(k);
  const b = el("span", { class: "sicon", title: SRC_LABELS[k], role: "img", "aria-label": SRC_LABELS[k] });
  b.appendChild(typeof pIcon === "function" ? pIcon(pf) : el("span", { text: SRC_LABELS[k] }));
  return b;
}
function renderTabs() {
  renderNewView();
  const vis = homeItems();
  const counts = { all: vis.length };
  vis.forEach((it) => { const k = tabOf(it.source); counts[k] = (counts[k] || 0) + 1; });
  counts.people = effSel().size || (newView === "all" ? visiblePeople().length : visiblePeople().filter((p) => vis.some((it) => pHas(p, it))).length);   // 보기로 거르면 글이 남은 사람만
  const nav = $("tabs");
  nav.textContent = "";
  Object.keys(LABELS).forEach((k) => {
    const ico = k === "people" ? el("span", { class: "tabico people", "aria-hidden": "true" }) : el("span", { class: "tabico sicon", "aria-hidden": "true" }, [typeof pIcon === "function" ? pIcon(k) : el("span")]);
    const b = el("button", { type: "button", class: k === activeTab ? "active" : "", title: LABELS[k], "aria-label": LABELS[k] }, [el("span", { class: "tabtxt", text: LABELS[k] }), ico, el("span", { class: "n", text: String(counts[k] || 0) })]);
    b.addEventListener("click", () => setTab(k));
    nav.appendChild(b);
  });
}
// 보기 기준(사람별·유튜브·X·인스타) 바꾸기. 오른쪽 탭과 위쪽 그룹 줄 맨 앞의 '보기 기준' 메뉴(stories.js)가 함께 씁니다.
function setTab(k) {
  if (k === "people") { personFocus = ""; personPlat = ""; }
  rowFocus = null;
  activeTab = k;
  renderList();
}
// 마우스로 잡아 끌어 좌우로 넘기기 (터치는 기본 스와이프). 끌었을 때는 링크가 열리지 않게 합니다.
function enableDrag(box) {
  let down = false, moved = false, startX = 0, startLeft = 0;
  box.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    // 휠 애니메이션이 아직 진행 중이면 멈춥니다(안 그러면 끄는 중에 원래 위치로 되돌아갑니다).
    { const st0 = wheelAnim.get(box); if (st0 && st0.raf) { cancelAnimationFrame(st0.raf); st0.raf = 0; box.classList.remove("wheeling"); } }
    // 아래쪽 스크롤바를 잡은 경우: 끌기/휠 애니메이션이 간섭하지 않게 하고 브라우저 기본 동작에 맡깁니다.
    const r = box.getBoundingClientRect();
    if (e.clientY > r.top + box.clientHeight) {
      const st = wheelAnim.get(box);
      if (st && st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
      box.classList.remove("wheeling"); box.classList.add("sb");
      const off = () => { box.classList.remove("sb"); window.removeEventListener("pointerup", off); window.removeEventListener("mouseup", off); };
      window.addEventListener("pointerup", off); window.addEventListener("mouseup", off);
      return;
    }
    down = true; moved = false; startX = e.clientX; startLeft = box.scrollLeft;
  });
  // 끄는 동안의 이동·놓기는 이 줄에서만 받습니다. 줄 밖으로 끌고 나가도 놓치지 않게, 실제로 끌기 시작하면 포인터를 이 줄에 붙잡습니다.
  // (예전에는 window에 리스너를 붙였는데, 화면을 다시 그릴 때마다 줄 수만큼 쌓이고 지워진 옛 줄을 메모리에 붙잡고 있었습니다.)
  box.addEventListener("pointermove", (e) => {
    if (!down) return;
    if (!e.buttons) { down = false; box.classList.remove("dragging"); return; } // 끌기 전에 줄 밖에서 버튼을 놓은 경우
    const dx = e.clientX - startX;
    if (!moved && Math.abs(dx) > 5) {
      moved = true; box.classList.add("dragging");
      try { box.setPointerCapture(e.pointerId); } catch (er) { /* 무시 */ }
    }
    if (moved) box.scrollLeft = startLeft - dx;
  });
  const endDrag = () => { down = false; box.classList.remove("dragging"); };
  box.addEventListener("pointerup", endDrag);
  box.addEventListener("pointercancel", endDrag);
  box.addEventListener("lostpointercapture", endDrag);
  box.addEventListener("click", (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
  box.addEventListener("dragstart", (e) => e.preventDefault());
}
/* ---------- 그룹 ----------
   그룹은 계정과 따로 저장합니다(groupList, 서버 groups.py): [{id, name, members: [{id, hidden?, ytOff?}]}]. 맨 앞은 공지 그룹(id "notice", nmode·ntop).
   - 한 계정이 여러 그룹에 들 수 있고, 숨김(hidden)·유튜브 종류 숨김(ytOff)은 같은 계정이라도 그룹마다 따로입니다.
   - 가져올 기간(days)은 계정에 하나입니다(든 모든 그룹에서 같음).
   - 그룹에 들지 않은 계정의 숨김은 계정의 solo({hidden?, ytOff?})에 둡니다.
   - 계정의 hidden·ytOff는 서버가 계산한 수집 기준 값(어디에서도 안 보이면 hidden)이라 화면은 쓰지 않고, 아래 peopleMap으로 계산합니다.
   그룹 ID는 바뀌지 않아 이름을 바꿔도 즐겨찾기·사진 고른 것·커뮤니티 기록이 그대로입니다. */
const NOTICE_GID = "notice";
const userAccs = () => tracked.filter((t) => t.kind !== "feed" && !isNotice(t));   // 공지 계정을 뺀 사용자의 추적 계정
const grpOf = (gid) => groupList.find((g) => g.id === gid) || null;
const grpByName = (name) => groupList.find((g) => g.name === name) || null;
const grpsOf = (t) => (t ? groupList.filter((g) => g.members.some((m) => m.id === t.id)) : []);
const groupsOf = (t) => grpsOf(t).map((g) => g.name);   // 계정이 든 그룹 이름(표시·검색용)
const userGroups = () => groupList.filter((g) => g.id !== NOTICE_GID);
const memOf = (g, id) => (g && g.members.find((m) => m.id === id)) || null;
function newGid() { let g; do g = "g" + (Math.random().toString(36).slice(2) + "00000000").slice(0, 8); while (grpOf(g)); return g; }
// 사람별 화면에서 그룹 없는 계정 하나의 키: "매체 @계정"
const personKey = (t) => PLATFORM[t.platform] + " @" + (t.handle || t.channelId || t.resolveUrl || "");
// 이야기 줄·숨김 목록에 쓰는 짧은 이름: 그룹 이름, 그룹이 없으면 "@계정"
const personLabel = (p) => p.group || (p.accs[0] ? (p.accs[0].handle ? "@" + p.accs[0].handle : p.accs[0].channelId || "") : p.name);

/* ---------- 사람(그룹) ----------
   그룹 하나가 한 사람이고(키는 그룹 ID), 그룹에 들지 않은 계정은 그 계정 하나가 한 사람입니다(키는 "매체 @계정").
   p: {name: 키, gid, group: 그룹 이름(그룹 없는 계정은 ""), notice, accs: 모든 계정, allIds, ids: 보이는 계정(숨긴 그룹이면 모든 계정),
       mem: 계정 ID → 그 그룹에서의 숨김 값, hidden: 모든 계정이 숨김, plats}
   숨긴 그룹은 홈 화면과 위쪽 그룹 줄에 나오지 않습니다. 서버는 어느 곳에서도 보이지 않는 계정만 모으지 않습니다. */
let _peopleOf = null, _peopleGrp = null, _people = new Map(), _hiddenVias = new Set(), _viaOff = new Map();
function peopleMap() {
  if (_peopleOf !== tracked || _peopleGrp !== groupList) {
    _peopleOf = tracked; _peopleGrp = groupList; _people = new Map();
    const inGroup = new Set();
    groupList.forEach((g) => {
      const accs = g.members.map((m) => trackedOf(m.id)).filter((t) => t && t.kind !== "feed");
      if (!accs.length) return;
      accs.forEach((t) => inGroup.add(t.id));
      _people.set(g.id, { name: g.id, gid: g.id, group: g.name, notice: g.id === NOTICE_GID, accs, mem: new Map(g.members.map((m) => [m.id, m])) });
    });
    tracked.forEach((t) => {
      if (t.kind === "feed" || inGroup.has(t.id)) return;
      const k = personKey(t);
      if (!_people.has(k)) _people.set(k, { name: k, gid: "", group: "", notice: false, accs: [t], mem: new Map([[t.id, t.solo || {}]]) });
    });
    const vis = new Set();
    _viaOff = new Map();
    _people.forEach((p) => {
      p.allIds = new Set(p.accs.map((t) => t.id));
      const shown = p.accs.filter((t) => !(p.mem.get(t.id) || {}).hidden);
      p.hidden = !shown.length;
      p.ids = p.hidden ? p.allIds : new Set(shown.map((t) => t.id));   // 보이는 그룹이면 그 그룹에서 숨긴 계정은 뺌
      p.plats = new Set((p.hidden ? p.accs : shown).map((t) => t.platform));
      if (p.hidden) return;
      shown.forEach((t) => {
        vis.add(t.id);
        // 홈 전체에서 이 계정의 끈 유튜브 종류: 보이는 모든 그룹에서 끈 것만(한 곳이라도 켰으면 보임)
        const off = new Set((p.mem.get(t.id) || {}).ytOff || []), cur = _viaOff.get(t.id);
        _viaOff.set(t.id, cur ? new Set([...cur].filter((k) => off.has(k))) : off);
      });
    });
    _hiddenVias = new Set(tracked.map((t) => t.id).filter((id) => !vis.has(id)));
  }
  return _people;
}
// 이 사람(그룹)의 줄에 이 계정(v)으로 이 글을 보여 줄지: 그 그룹에서 보이는 계정이고, 그 그룹에서 끈 유튜브 종류가 아님
const pShows = (p, v, it) => p.ids.has(v) && !(((p.mem && p.mem.get(v)) || {}).ytOff || []).includes(ytKind(it));
const pHas = (p, it) => viasOf(it).some((v) => pShows(p, v, it));
// 공지 그룹 설정(공지 그룹에 적혀 있음): 보기 방식(off·new·always), 맨 위 표시
function noticeConf() {
  const g = grpOf(NOTICE_GID);
  return { mode: (g && g.nmode) || "off", top: !!(g && g.ntop) };
}
// 공지 그룹을 홈에 보일지: 상시 표시면 늘, '새 공지가 있을 때만'이면 안 읽은 공지 글이 있을 때만(읽으면 숨김)
function noticeShown() {
  const c = noticeConf();
  if (c.mode === "always") return true;
  if (c.mode !== "new") return false;
  return items.some((it) => inPeriod(it) && !seen.has(it.id) && viasOf(it).some((v) => NOTICE_IDS.has(v)));
}
// 공지 그룹을 맨 위로(맨 위 표시를 켰을 때). isN: 줄이 공지 그룹인지
function noticeFirst(arr, isN) {
  if (!noticeConf().top) return arr;
  const a = arr.filter(isN);
  return a.length ? a.concat(arr.filter((x) => !isN(x))) : arr;
}
// 홈에 안 보일 계정: 어느 곳에서도 보이지 않는 계정 + (지금 안 보일 때) 공지 계정
function hiddenVias() {
  peopleMap();
  if (noticeShown()) return _hiddenVias;
  const h = new Set(_hiddenVias);
  NOTICE_IDS.forEach((id) => h.add(id));
  return h;
}
// 지금 화면(홈·즐겨찾기)에 보일 수 있는 사람: 숨기지 않았고, 즐겨찾기 화면이면 즐겨찾기한 사람만. 공지 그룹은 보기 방식대로
function visiblePeople() {
  const nShow = noticeShown();
  const out = [...peopleMap().values()].filter((p) => !p.hidden && (!p.notice || nShow) && (page !== "fav" || favs.has(p.name)));
  if (page === "fav") favAccPeople().forEach((p) => { if (!p.hidden) out.push(p); });
  return out;
}
// 그룹에 든 계정도 계정 하나만 따로 즐겨찾기할 수 있습니다(추적 계정 관리의 '전체 계정' ☆. 키는 그룹 없는 계정과 같은 "매체 @계정").
// 그런 계정은 즐겨찾기 화면에서만 그 계정 하나짜리 줄로 보입니다(홈에서는 든 그룹 줄에). 숨김·유튜브 종류는 홈 전체 기준(어디에서도 안 보이면 숨김)
let _favAccOf = null, _favAccSig = "", _favAcc = new Map();
function favAccPeople() {
  const m = peopleMap(), sig = [...favs].join("|");
  if (_favAccOf === m && _favAccSig === sig) return _favAcc;
  _favAccOf = m; _favAccSig = sig; _favAcc = new Map();
  tracked.forEach((t) => {
    const k = personKey(t);
    if (t.kind === "feed" || isNotice(t) || !favs.has(k) || m.has(k) || _favAcc.has(k)) return;   // 그룹 없는 계정은 이미 그 계정 하나짜리 사람
    const off = _viaOff.get(t.id), hidden = _hiddenVias.has(t.id);
    _favAcc.set(k, { name: k, gid: "", group: "", notice: false, accs: [t], allIds: new Set([t.id]), ids: new Set([t.id]), hidden, plats: new Set([t.platform]), mem: new Map([[t.id, off && off.size ? { ytOff: [...off] } : {}]]) });
  });
  return _favAcc;
}
// 위쪽 그룹 줄에서 고른 사람(키). 비어 있으면 모든 그룹을 보여 줍니다.
let storySel = new Set();
// 실제로 적용되는 선택: 고른 그룹 중 지금 화면에 보일 수 있는 것만(숨겼거나 즐겨찾기 화면에서 빠진 그룹은 제외. 고른 기록은 남겨 둠)
function effSel() {
  if (!storySel.size) return storySel;
  const vis = new Set(visiblePeople().map((p) => p.name));
  return new Set([...storySel].filter((n) => vis.has(n)));
}
const selPeople = () => { const m = peopleMap(); return [...effSel()].map((n) => m.get(n) || (page === "fav" && favAccPeople().get(n))).filter(Boolean); };
// 글 검색: 제목·본문·작성자·매체 이름·그룹 이름·계정을 한 번에 찾습니다(공백으로 나눈 단어가 모두 들어 있어야 함). 검색할 매체(searchPlats)의 글만
function searchMatch(list, q) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (it) => {
    const t = it.via ? trackedOf(it.via) : null;
    return [it.title, it.text, it.preview, it.author, SRC_LABELS[it.source], PLATFORM[tabOf(it.source)], t && groupsOf(t).join(" "), t && t.handle].filter(Boolean).join(" ").toLowerCase();
  };
  return list.filter((it) => searchPlats.includes(tabOf(it.source)) && (() => { const h = hay(it); return words.every((w) => h.includes(w)); })());
}
// 홈·즐겨찾기 밖(커뮤니티 등)의 글 검색: 숨긴 그룹을 뺀 모든 글에서 찾습니다(위쪽 그룹 줄에서 고른 것과 관계없이). 최신순
function searchPosts(q) {
  const hid = hiddenVias();
  const all = items.filter((it) => inPeriod(it) && viasOf(it).some((v) => !hid.has(v) && viaShows(v, it)));
  return searchMatch(all, q).sort((a, b) => publishedMs(b) - publishedMs(a));
}
/* 홈·즐겨찾기 보기(오른쪽 열 맨 위 #newFilter): new 새 글만 / all 모두 / acct 새 글이 있는 계정(그룹)만. 이 브라우저·아이디마다 기억.
   읽은 글은 바로 빠지지 않고(흐리게 남음) 다음에 목록을 다시 그릴 때 빠집니다. */
const NEW_VIEWS = [["new", "새 글만", "안 읽은 글만 보기"], ["all", "모두", "모든 글 보기"], ["acct", "새 글 계정", "안 읽은 글이 있는 계정(그룹)만 보기(그 계정의 글은 모두)"]];
let newView = lsGet("snsNewView", "all");
if (!NEW_VIEWS.some(([k]) => k === newView)) newView = "all";
function renderNewView() {
  const box = $("newFilter");
  box.textContent = "";
  const bar = el("div", { class: "segbar nfseg", role: "group", "aria-label": "보일 글" });
  NEW_VIEWS.forEach(([k, label, tip]) => {
    const b = el("button", { type: "button", class: newView === k ? "active" : "", text: label, title: tip, "aria-pressed": String(newView === k) });
    b.addEventListener("click", () => {
      if (newView === k) return;
      newView = k; lsSet("snsNewView", k);
      personFocus = ""; personPlat = ""; rowFocus = null;
      renderList();
      const g = $("grid"); if (g) g.scrollTop = 0;
    });
    bar.appendChild(b);
  });
  box.appendChild(bar);
}
// 보기(newView)로 거른 뒤 줄(사람·계정)을 남길지: '모두'가 아니면 남은 글이 있는 줄만
const keepRow = (r) => newView === "all" || r.list.length > 0;
// 홈에 보일 글: 기간 안 + 숨긴 그룹 제외 + 고른 그룹만(고른 게 있으면) + 보기(새 글만·새 글 계정만)
function homeItems() {
  const ps = selPeople();
  let out;
  if (ps.length) out = items.filter((it) => inPeriod(it) && ps.some((p) => pHas(p, it)));
  else { const hid = hiddenVias(); out = items.filter((it) => inPeriod(it) && viasOf(it).some((v) => !hid.has(v) && viaShows(v, it))); }
  if (newView === "new") return out.filter((it) => !seen.has(it.id));
  if (newView === "acct") {
    const unread = out.filter((it) => !seen.has(it.id));
    const hot = (ps.length ? ps : visiblePeople()).filter((p) => unread.some((it) => pHas(p, it)));
    return out.filter((it) => hot.some((p) => pHas(p, it)));
  }
  return out;
}
/* 사람별 프로필 사진: 계정별 사진은 이 브라우저에 작게 저장하고, 이름 옆에 쓸 사진(유튜브·X·인스타)은 사람마다 고릅니다. */
let picMap = {}, picPick = {};
try { picMap = JSON.parse(lsGet("snsPics", "{}")) || {}; picPick = JSON.parse(lsGet("snsPicPick", "{}")) || {}; } catch (e) {}
function savePics() { lsSet("snsPics", JSON.stringify(picMap)); lsSet("snsPicPick", JSON.stringify(picPick)); }
// 사진을 96px 정사각형으로 줄여 저장합니다(계정당 약 3~6KB).
function storePic(id, src) {
  return new Promise((resolve) => {
    if (!src) { resolve(false); return; }
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 96;
        const w = im.naturalWidth, h = im.naturalHeight, m = Math.min(w, h);
        c.getContext("2d").drawImage(im, (w - m) / 2, (h - m) / 2, m, m, 0, 0, 96, 96);
        picMap[id] = c.toDataURL("image/jpeg", 0.85); savePics(); resolve(true);
      } catch (e) { resolve(false); }
    };
    im.onerror = () => resolve(false);
    im.src = src;
  });
}
function pickPicFile(id) {
  const f = el("input", { type: "file", accept: "image/*", hidden: "" });
  f.addEventListener("change", () => {
    const file = f.files && f.files[0]; f.remove();
    if (!file) return;
    const rd = new FileReader();
    rd.onload = async () => { if (await storePic(id, String(rd.result))) renderList(); };
    rd.readAsDataURL(file);
  });
  document.body.appendChild(f); f.click();
}
let favs = new Set();
try { favs = new Set(JSON.parse(lsGet("snsFavs", "[]"))); } catch (e) {}
const saveFavs = () => lsSet("snsFavs", JSON.stringify([...favs]));
// 예전에 그룹 이름으로 기억한 즐겨찾기·사진 고른 것을 그룹 ID로 옮깁니다(이 브라우저·아이디마다 한 번, 그룹 목록을 처음 받았을 때)
function migrateGroupKeys() {
  if (lsGet("snsGidKeys", "") === "1" || !groupList.length) return;
  const idOf = (n) => (n === NOTICE_GROUP ? NOTICE_GID : (grpByName(n) || {}).id);
  let ch = false;
  [...favs].forEach((n) => { const id = idOf(n); if (id && id !== n) { favs.delete(n); favs.add(id); ch = true; } });
  Object.keys(picPick).forEach((n) => { const id = idOf(n); if (id && id !== n) { picPick[id] = picPick[n]; delete picPick[n]; ch = true; } });
  if (ch) { saveFavs(); savePics(); }
  lsSet("snsGidKeys", "1");
}
// 보던 자리는 그대로 둡니다(예전에는 다시 그리면서 글 영역이 맨 위로 올라갔음). 즐겨찾기 화면에서 해제하면 그 줄만 빠짐
function toggleFav(name) { if (favs.has(name)) favs.delete(name); else favs.add(name); saveFavs(); keepView(renderList); if (window.searchDrop) searchDrop(true); }
function favStar(name) {
  const on = favs.has(name);
  const b = el("button", { type: "button", class: "pstar" + (on ? " on" : ""), text: on ? "★" : "☆", title: on ? "즐겨찾기 해제" : "즐겨찾기에 추가", "aria-pressed": String(on), "aria-label": name + " 즐겨찾기" });
  b.addEventListener("click", (e) => { e.stopPropagation(); toggleFav(name); });
  return b;
}
const PIC_ORDER = ["youtube", "x", "instagram"];
// 그룹의 계정(유튜브·X·인스타 순). 보이는 그룹이면 따로 숨긴 계정은 뺍니다. all: 숨긴 계정까지 모두(추적 계정 관리 화면)
function personAccounts(r, all) {
  return [...((all && r.allIds) || r.ids)].map((id) => trackedOf(id)).filter(Boolean).sort((a, b) => PIC_ORDER.indexOf(a.platform) - PIC_ORDER.indexOf(b.platform));
}
function picFace(t, name, cls) {
  const src = t && picMap[t.id];
  return src ? el("img", { class: cls, src, alt: "", referrerpolicy: "no-referrer" }) : el("span", { class: cls + " ph", text: (name || "?").trim().charAt(0).toUpperCase() });
}
function closePicMenu() { const m = document.getElementById("picMenu"); if (m) m.remove(); }
document.addEventListener("click", (e) => { if (!e.target.closest || !e.target.closest("#picMenu, .pav")) closePicMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePicMenu(); });
// 이름 옆 프로필 사진. 누르면 이 사람의 계정 중 어느 사진을 쓸지 고릅니다.
// 그룹 없는 계정 하나짜리 줄인지(이름은 내부적으로 "매체 @계정"이지만 화면에는 "@계정"과 매체 아이콘으로 보여 줌)
function soloAcct(r) { const a = r && r.ids && !r.gid ? personAccounts(r) : []; return a.length === 1 ? a[0] : null; }
// 보여 줄 이름: 그룹 없는 계정은 "@계정", 그룹은 그룹 이름(매체 탭의 줄은 줄 이름 label)
function dispName(r) { const t = soloAcct(r); return t ? (t.handle ? "@" + t.handle : t.channelId || r.name) : r.label || r.group || r.name; }
function personAvatar(r) {
  const accs = personAccounts(r);
  const chosen = accs.find((t) => t.platform === picPick[r.name]) || accs.find((t) => picMap[t.id]) || accs[0];
  const solo = soloAcct(r);
  const b = el("button", { type: "button", class: "pav", title: "프로필 사진 고르기", "aria-label": dispName(r) + " 프로필 사진 고르기" }, [picFace(chosen, solo ? (solo.handle || solo.channelId || r.name) : dispName(r), "pface")]);
  if (solo && typeof pIcon === "function") b.appendChild(el("span", { class: "pbadge", "aria-hidden": "true" }, [pIcon(solo.platform)]));
  b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (document.getElementById("picMenu")) { closePicMenu(); return; }
    const menu = el("div", { id: "picMenu", role: "menu" }, [el("div", { class: "pm-h", text: "이름 옆에 보일 사진" })]);
    accs.forEach((t) => {
      const row = el("div", { class: "pm-row" + (t === chosen ? " on" : "") });
      const pick = el("button", { type: "button", class: "pm-pick", role: "menuitemradio", "aria-checked": String(t === chosen) }, [
        picFace(t, dispName(r), "pface"),
        el("span", { class: "pm-t" }, [el("b", { text: PLATFORM[t.platform] }), el("span", { text: t.handle ? "@" + t.handle : "" })]),
      ]);
      pick.addEventListener("click", () => { picPick[r.name] = t.platform; savePics(); closePicMenu(); renderList(); });
      const up = el("button", { type: "button", class: "pm-up", text: picMap[t.id] ? "변경" : "사진 올리기", title: "이 계정의 사진을 직접 올립니다" });
      up.addEventListener("click", () => { closePicMenu(); pickPicFile(t.id); });
      row.appendChild(pick); row.appendChild(up); menu.appendChild(row);
    });
    document.body.appendChild(menu);
    const rc = b.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(rc.left, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.min(rc.bottom + 6, window.innerHeight - menu.offsetHeight - 8) + "px";
  });
  return b;
}
// 사람별 화면에서 그 사람의 줄로 스크롤합니다(위에 붙어 있는 그룹 줄에 가려지지 않게).
function jumpToPerson(name) {
  const g = $("grid");
  const sec = Array.from(g.querySelectorAll(".sections > .sec")).find((s) => s._person === name);
  if (!sec && rowFocus) { rowFocus = null; renderList(); requestAnimationFrame(() => jumpToPerson(name)); return; }   // 줄 하나를 펼쳐 보던 중이면 목록으로 돌아가서 이동
  if (!sec) return;
  const bar = $("storyBar"), barH = bar ? 48 : 0;   // 내려가면 그룹 줄은 위쪽 가운데 섬(높이 약 42px)으로 접힙니다
  const dy = sec.getBoundingClientRect().top - (g.scrollHeight > g.clientHeight + 1 ? g.getBoundingClientRect().top : 0) - barH - 8;
  if (g.scrollHeight > g.clientHeight + 1) g.scrollBy({ top: dy, behavior: "smooth" }); else window.scrollBy({ top: dy, behavior: "smooth" });
}
/* 화면 밖 섹션의 자리 높이 맞추기(스크롤 떨림 방지)
   bento.css는 렉을 줄이려고 화면 밖 섹션을 그리지 않고(content-visibility:auto) 고정 높이(420px)로 자리만 잡아 둡니다.
   실제 높이는 블록 줄 수에 따라 제각각(예: 342px·616px)이라, 섹션이 화면에 들어와 그려지는 순간 페이지 높이가 바뀌며
   스크롤 위치·스크롤바가 튀고 화면이 떨렸습니다. 그래서 섹션 하나를 실제로 재서 줄 높이를 구하고, 나머지 섹션의 자리 높이를
   블록 줄 수로 계산해 넣습니다("auto"라 한 번 그려진 섹션은 실제 높이를 기억). */
function sizeSections(g) {
  if (!g || !g.isConnected) return;
  const secs = [...g.querySelectorAll(":scope > .sections > .sec, :scope > .sec")];
  if (secs.length < 2) return;
  const rowsOf = (s) => { const mg = s.querySelector(":scope > .media-grid, :scope > .sections.media-grid"); return mg ? { mg, n: Math.ceil(mg.querySelectorAll(":scope > .sec").length / 2) } : null; };
  const measure = (s) => { const o = s.style.contentVisibility; s.style.contentVisibility = "visible"; const h = s.getBoundingClientRect().height; const r = rowsOf(s); const mgH = r ? r.mg.getBoundingClientRect().height : 0; s.style.contentVisibility = o; return { h, r, mgH }; };
  let ref = null, single = 0;
  for (const s of secs) {
    const m = measure(s);
    if (m.r && m.r.n > 0 && !ref) ref = m;
    if (!m.r && !single) single = m.h;
    if ((ref || !secs.some(rowsOf)) && (single || secs.every(rowsOf))) break;
  }
  const gap = ref ? parseFloat(getComputedStyle(ref.r.mg).rowGap) || 0 : 0;
  const rowH = ref ? (ref.mgH - (ref.r.n - 1) * gap) / ref.r.n : 0, base = ref ? ref.h - ref.mgH : 0;
  // 자리 높이(contain-intrinsic-size)는 안쪽 높이라 위아래 여백·테두리를 뺍니다.
  const cs = getComputedStyle(secs[0]);
  const pad = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"].reduce((t, k) => t + (parseFloat(cs[k]) || 0), 0);
  secs.forEach((s) => {
    const r = rowsOf(s);
    const est = (r ? (r.n ? base + r.n * rowH + (r.n - 1) * gap : 0) : single) - pad;
    if (est > 0) s.style.containIntrinsicSize = "auto " + Math.round(est) + "px";
  });
}
let sizeT = 0;
window.addEventListener("resize", () => { clearTimeout(sizeT); sizeT = setTimeout(() => sizeSections($("grid")), 200); });

// 한 사람의 글을 매체별(유튜브 영상·유튜브 게시물·X·인스타그램) 줄로 나눠 보여줍니다.
// 한 그룹에 같은 매체의 계정이 여럿이면(예: 유튜브 채널 2개) 계정마다 따로 줄을 둡니다(섞이지 않게).
//   줄은 모두 반 칸(한 줄에 두 개)이고, 개수가 홀수면 마지막 하나만 한 줄을 다 씁니다.
// 줄 머리글의 글 수: 줄에 다 못 놓으면 "52건 중 20건"(전체 중 줄에 놓인 수), 다 놓이면 "12건"
const shownOf = (total, limit) => (total > limit ? total + "건 중 " + limit + "건" : total + "건");
function mediaRows(r, limit, onMore) {
  const box = el("div", { class: "sections media-grid" });
  const nAcc = {};   // 이 사람(그룹)의 매체별 계정 수
  (r.ids ? personAccounts(r) : []).forEach((t) => { nAcc[t.platform] = (nAcc[t.platform] || 0) + 1; });
  // 매체(k)별 블록: 그 매체 계정이 여럿이면 계정(via)마다, 아니면 하나. 최근 글이 있는 계정부터.
  const blocks = (k) => {
    const part = r.list.filter((it) => it.source === k);
    if (!part.length) return [];
    if ((nAcc[tabOf(k)] || 0) < 2) return [{ k, via: "", part }];
    const by = new Map();
    // 공동 게시물처럼 이 그룹의 두 계정에 함께 이어진 글은 두 계정의 줄에 모두 넣습니다. r.list가 최신순이라 각 줄도 최신순
    part.forEach((it) => { const vs = viasOf(it).filter((v) => r.ids && r.ids.has(v)); (vs.length ? vs : [it.via]).forEach((v) => { if (!by.has(v)) by.set(v, []); by.get(v).push(it); }); });
    return [...by].map(([via, p]) => ({ k, via, part: p })).sort((a, b) => publishedMs(b.part[0]) - publishedMs(a.part[0]));
  };
  const sec = (b, full) => {
    // 머리글: 매체 이름 대신 계정 이름(유튜브는 영상·게시물을 덧붙임). 매체는 앞의 아이콘으로 구분합니다
    const via = b.via || [...(r.ids || [])].find((id) => id.split(":")[0] === tabOf(b.k)) || "";
    const t = via ? trackedOf(via) : null;
    const who = (b.via && b.part[0].author) || (t && t.handle ? (tabOf(b.k) === "x" ? "@" : "") + t.handle : "") || b.part[0].author || (t && t.channelId) || "";
    const kind = b.k === "youtube-video" ? "영상" : b.k === "youtube-post" ? "게시물" : "";
    // 유튜브 영상 칸: 오른쪽 위에서 롱/롱+쇼츠/쇼츠를 고르고, 고른 것만 놓습니다(칸은 그대로 남김)
    const vid = b.k === "youtube-video", yk = via || "etc", ym = ytLenOf(yk), part = vid ? b.part.filter(ytLenOk(ym)) : b.part;
    const head = el("div", { class: "sec-head" }, [srcIcon(b.k), el("span", { class: "slabel", text: [who, kind].filter(Boolean).join(" · ") || SRC_LABELS[b.k] }), el("span", { class: "n", text: shownOf(part.length, limit) })]);
    let more = null;
    if (onMore && part.length > limit) {
      more = el("button", { type: "button", class: "more", text: "전체 보기" });
      more.addEventListener("click", () => onMore(b.via ? b.k + "|" + b.via : b.k));
    }
    if (vid || more) head.appendChild(headActs(vid ? ytLenBar(yk) : null, more));
    const grid = el("div", { class: "row-cards" });
    if (part.length) { fillRow(grid, part.slice(0, limit)); enableDrag(grid); }
    else grid.appendChild(el("p", { class: "hint", text: ytLenEmpty(ym) }));
    box.appendChild(el("div", { class: "sec" + (full ? " full" : ""), "data-plat": tabOf(b.k) }, [head, grid]));
  };
  // 놓는 순서: 유튜브는 계정마다 [영상, 게시물], 그다음 X, 인스타. 모두 반 칸씩 두 개가 한 줄이고,
  // 개수가 홀수면 마지막 하나만 한 줄 전체를 씁니다(같은 매체 줄이 많아도 공간을 덜 차지하게).
  const order = [];
  const vids = blocks("youtube-video"), posts = blocks("youtube-post");
  vids.forEach((v) => { order.push(v); const i = posts.findIndex((p) => p.via === v.via); if (i >= 0) order.push(posts.splice(i, 1)[0]); });
  order.push(...posts, ...blocks("x"), ...blocks("instagram"));
  order.forEach((b, i) => sec(b, order.length % 2 === 1 && i === order.length - 1));
  if (!box.children.length) box.appendChild(el("p", { class: "hint", text: "이 기간에 수집된 글이 없습니다." }));
  return box;
}
// 오른쪽 칸: 지금 보이는 그룹 목록(글 수·안 읽은 글 빨간 점). 누르면 그 그룹 줄로 바로 내려갑니다. 고르기는 위쪽 그룹 줄에서 합니다.
// 사람별 화면과 매체 탭이 같은 모양으로 씁니다(매체 탭의 글 수는 그 매체 글만). focusName: 한 그룹만 크게 보는 중이면 그 이름(이동 없음)
function sidePeople(rows, sel, focusName, noJump) {
  const sp = $("sidePeople");
  // 머리글은 위쪽 그룹 줄에서 고른 것이 있을 때만(고른 수 · 선택 풀기). 예전의 '모든 항목 n개'는 없앰
  if (sel.size) {
    const clr = el("button", { type: "button", class: "pb-clear", text: "선택 풀기" });
    clr.addEventListener("click", () => { storySel = new Set(); afterStorySelect(""); });
    sp.appendChild(el("div", { class: "pb-head" }, [el("b", { text: "고른 항목 " + rows.length + "개" }), clr]));
  }
  const jump = !focusName && !noJump;
  const bar = el("div", { class: "pbar" });
  rows.forEach((r) => {
    const label = personLabel(r), accs = personAccounts(r);
    const chosen = accs.find((t) => t.platform === picPick[r.name]) || accs.find((t) => picMap[t.id]) || accs[0];
    const unread = r.list.some((it) => !seen.has(it.id));
    const b = el("button", { type: "button", class: (focusName === r.name ? "active" : "") + (unread ? " new" : ""), "aria-label": label + " " + r.list.length + "건" + (unread ? ", 안 읽은 글 있음" : "") + (jump ? " · 눌러서 그 줄로 이동" : "") },
      [picFace(chosen, label.replace(/^@/, ""), "pface"), el("span", { class: "nm", text: label }), el("span", { class: "n", text: String(r.list.length) })]);
    b._ids = r.list.map((it) => it.id);   // 읽음이 바뀌면 refreshSideUnread가 빨간 점을 다시 맞춥니다
    b._label = label; b._n = r.list.length; b._jump = jump;
    if (jump) b.addEventListener("click", () => jumpToPerson(r.name));
    bar.appendChild(b);
  });
  sp.append(bar);
  sp.hidden = false;
}
// 사람별 화면의 그룹 머리줄: 우클릭(휴대폰은 길게 누르기)하면 모두 읽음, 빈 곳을 두 번 누르면 안 읽은 글 이어 보기.
// 위쪽 그룹 줄의 동그라미와 같은 동작입니다(stories.js의 askReadAll·playUnread). 이름·별·매체 링크 같은 버튼 위에서는 그 버튼 동작만 합니다.
// 그룹 머리줄의 커뮤니티 버튼(js/community.js). 그 파일이 없으면 버튼도 없습니다.
const cmBtnFor = (r) => (typeof cmBtn === "function" && connected ? [cmBtn(r)] : []);
function personHead(head, r) {
  const onBtn = (e) => !!e.target.closest("button, a, [role=button]");
  head.addEventListener("contextmenu", (e) => { if (onBtn(e)) return; e.preventDefault(); askReadAll(r); });
  onLongPress(head, () => askReadAll(r));
  head.addEventListener("dblclick", (e) => { if (onBtn(e)) return; const s = window.getSelection && window.getSelection(); if (s) s.removeAllRanges(); playUnread(r); });
  head.title = "빈 곳을 두 번 누르면 안 읽은 글 이어 보기 · 우클릭하면 모두 읽음";
  return head;
}
// 사람(그룹) 한 줄: 머리(사진·이름·커뮤니티·별·건수와 매체)와 매체 칸들. 홈 화면과 글 검색 결과 상자가 같이 씁니다.
// more(k): 매체 칸의 '전체 보기', onName: 이름을 눌렀을 때(없으면 그냥 글자), onPlat(p): 머리의 매체 이름을 눌렀을 때
function personSection(r, limit, more, onName, onPlat) {
  let name;
  if (onName) {
    name = el("h3", { class: "namelink", text: dispName(r), role: "button", tabindex: "0", title: "이 사람만 보기" });
    name.addEventListener("click", onName);
    name.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onName(); } });
  } else name = el("h3", { text: dispName(r) });
  const head = personHead(el("div", { class: "sec-head" }, [personAvatar(r), name, ...cmBtnFor(r), favStar(r.name), platMeta(r, onPlat)]), r);
  const sec = el("section", { class: "sec" }, [head, mediaRows(r, limit, more)]);
  sec._person = r.name;
  return sec;
}
// 검색 중 어느 그룹에도 속하지 않은 계정(피드 등)의 결과
function othersSection(others) {
  const o = { name: "그 밖의 결과", list: others, plats: new Set(others.map((it) => tabOf(it.source))) };
  return el("section", { class: "sec" }, [
    el("div", { class: "sec-head" }, [el("h3", { text: o.name }), el("span", { class: "n", text: others.length + "건" })]),
    mediaRows(o, 20, null),
  ]);
}
// 한 사람의 한 매체(또는 줄 종류) 글 전체를 격자로. pp: 매체(예: youtube, x) 또는 줄 종류(youtube-video …),
// 같은 매체 계정이 여럿인 줄의 '전체 보기'는 "줄 종류|계정". back: 돌아가기 버튼, key: 이어 그리기 기억용
function platFull(r, pp, back, key) {
  const [pk, pv] = pp.split("|");
  const vid = pk === "youtube-video", yk = pv || ytKeyOf(r.ids, "etc"), ym = ytLenOf(yk);
  const mine = r.list.filter((it) => (it.source === pk || tabOf(it.source) === pk) && (!pv || viasOf(it).includes(pv)) && (!vid || ytLenOk(ym)(it)));
  const who = pv && mine[0] ? " · " + (mine[0].author || "") : "";
  const grid = el("div", { class: "cards" }, [el("div", { class: "sec-head", style: "grid-column: 1 / -1" }, [back, el("h3", { text: (SRC_LABELS[pk] || PLATFORM[pk] || pk) + who }), el("span", { class: "n", text: mine.length + "건" }), ...(vid ? [headActs(ytLenBar(yk))] : [])])]);
  if (vid && !mine.length) grid.appendChild(el("p", { class: "hint", style: "grid-column: 1 / -1", text: ytLenEmpty(ym) }));
  appendProgressive(grid, mine, key);
  return grid;
}
// 홈·즐겨찾기 밖의 글 검색 결과(검색창 아래 상자): 홈에서 검색한 것과 같은 모양(사람별 줄 + 매체 칸, 그 밖의 결과).
// 매체 칸의 '전체 보기'·머리의 매체 이름은 상자 안에서 그 글을 모두 보여 주고, '← 이름'으로 보던 자리로 돌아옵니다.
// redraw(keep): 상자를 다시 그림(keep: true면 스크롤 위치 유지, 숫자면 그 위치로), box: 상자(돌아올 때 스크롤 위치)
let dropFocus = null;   // { q, name, k, st }
function searchDropBody(q, list, redraw, box) {
  const all = [...peopleMap().values()];
  const rows = visiblePeople().map((p) => ({ ...p, list: list.filter((it) => pHas(p, it)) })).filter((r) => r.list.length)
    .sort((a, b) => publishedMs(b.list[0]) - publishedMs(a.list[0]));
  const personIds = new Set(); all.forEach((p) => p.ids.forEach((id) => personIds.add(id)));
  const others = list.filter((it) => !viasOf(it).some((v) => personIds.has(v)));
  if (dropFocus && (dropFocus.q !== q || !rows.some((r) => r.name === dropFocus.name))) dropFocus = null;
  const body = el("div", { class: "sections" });
  if (dropFocus) {
    const f = dropFocus, r = rows.find((x) => x.name === f.name);
    const back = el("button", { type: "button", text: "← " + dispName(r) });
    back.addEventListener("click", () => { dropFocus = null; redraw(f.st); });
    body.appendChild(platFull(r, f.k, back, "drop|" + q + "|" + f.name + "|" + f.k));
    return body;
  }
  const open = (r, k) => { dropFocus = { q, name: r.name, k, st: box.scrollTop }; redraw(false); };
  rows.forEach((r) => body.appendChild(personSection(r, 20, (k) => open(r, k), null, (p) => open(r, p))));
  if (others.length) body.appendChild(othersSection(others));
  return body;
}
function renderList() {
  queueMicrotask(() => sizeSections($("grid")));   // 다 그린 뒤에 섹션 자리 높이를 맞춤
  renderTabs();
  const q = searchAcctOnly() ? "" : $("q").value.trim().toLowerCase();   // 커뮤니티 등에서는 검색 결과를 검색창 아래 상자에 보여 주고, 홈 글은 거르지 않음
  let list = homeItems().filter((it) => activeTab === "all" || activeTab === "people" || tabOf(it.source) === activeTab);
  if (q) list = searchMatch(list, q);
  const bySort = true; // 항상 게시 시각 순
  list.sort((a, b) => (bySort ? publishedMs(b) - publishedMs(a) : b.collectedAt - a.collectedAt));
  const g = $("grid");
  g.querySelectorAll("img[data-src]").forEach((img) => imgObserver.unobserve(img)); // 지울 카드의 그림은 더 지켜보지 않습니다
  { const ob = $("storyBar"); if (ob && typeof storyScroll !== "undefined") storyScroll = ob.scrollLeft; } // 그룹 줄을 옆으로 넘겨 둔 위치 유지
  g.textContent = "";
  g.className = "";
  g.dataset.tab = activeTab;   // 매체 탭에서는 글 상자의 매체 이름표·작성자를 숨김(bento.css)
  // 위쪽 그룹 줄(인스타 스토리 모양): 글 영역 맨 위에 붙어 있고, 글을 내려도 위에 남습니다(stories.js)
  if (typeof storyBar === "function") { const sb = storyBar(); if (sb) { g.appendChild(wrapStory(sb)); sb.scrollLeft = storyScroll; } }
  let ytBar = null;
  { const sp = $("sidePeople"); sp.textContent = ""; sp.hidden = true; }
  // 매체 탭(유튜브·X·인스타그램): 오른쪽 목록은 기본(사람별) 화면과 같은 그룹 목록입니다(글 수는 이 매체 글만). 누르면 그 그룹 줄로 내려갑니다.
  if (activeTab !== "people" && activeTab !== "all") {
    // 유튜브 탭: 영상만 / 둘 다 / 게시물만
    if (activeTab === "youtube") {
      const bar = el("div", { class: "segbar", role: "group", "aria-label": "유튜브 보기 방식" });
      [["video", "영상만"], ["both", "영상+게시물"], ["post", "게시물만"]].forEach(([m, label]) => {
        const b = el("button", { type: "button", class: ytMode === m ? "active" : "", text: label, "aria-pressed": String(ytMode === m) });
        b.addEventListener("click", () => { ytMode = m; try { localStorage.setItem("snsYtMode", m); } catch (e) {} renderList(); });
        bar.appendChild(b);
      });
      ytBar = bar;
      if (ytMode !== "both") list = list.filter((it) => it.source === "youtube-" + ytMode);
    }
    const sel = effSel();
    const prows = (sel.size ? visiblePeople().filter((p) => sel.has(p.name)) : visiblePeople())
      .map((p) => ({ ...p, list: list.filter((it) => pHas(p, it)) })).filter((r) => r.list.length)
      .sort((a, b) => publishedMs(b.list[0]) - publishedMs(a.list[0]));
    sidePeople(prows, sel, "", !!q);   // 검색 중에는 그룹 줄이 없어 이동하지 않음
  }
  if (activeTab === "people") {
    // 사람별: 같은 그룹 이름을 가진 유튜브·X·인스타 계정의 글을 한 사람 기준으로 모아 봅니다.
    // 그룹이 없는 계정은 그 계정 하나를 한 사람처럼 보여 줍니다(그룹화하지 않아도 홈에서 바로 보이게).
    // 볼 사람은 위쪽 그룹 줄에서 고릅니다(여러 명 가능). 아무도 고르지 않으면 모두 보여 줍니다.
    const all = [...peopleMap().values()];
    const hint = (text) => { g.appendChild(el("p", { class: "hint", text })); $("empty").hidden = true; };
    if (!all.length && sess && !connected) { hint(loadingText()); return; }   // 저장된 로그인으로 들어온 직후(서버에서 받기 전)
    if (!all.some((p) => !p.notice) && !visiblePeople().length) { hint("추적할 계정이 없습니다. 위쪽 검색창에 이름·@아이디·프로필 주소를 넣고 Enter로 계정을 찾아 추가하세요. 같은 사람의 유튜브·X·인스타 계정에 같은 그룹 이름을 주면 여기서 한 사람으로 모아 봅니다."); return; }
    const vp = visiblePeople();
    if (!vp.length) {
      hint(page === "fav" ? "즐겨찾기한 사람이 없습니다. 홈의 사람 이름 옆 ☆를 눌러 추가하세요." : "모든 그룹을 숨겼습니다. 추적 계정 관리에서 그룹 카드의 눈 버튼을 누르면 다시 보입니다.");
      return;
    }
    const sel = effSel();
    const rows = (sel.size ? vp.filter((p) => sel.has(p.name)) : vp).map((p) => ({ ...p, list: list.filter((it) => pHas(p, it)).sort((a, b) => publishedMs(b) - publishedMs(a)) })).filter(keepRow);
    if (!rows.length && !q) { hint(newViewEmpty()); return; }
    rows.sort((a, b) => (b.list[0] ? publishedMs(b.list[0]) : 0) - (a.list[0] ? publishedMs(a.list[0]) : 0));
    rows.splice(0, rows.length, ...noticeFirst(rows, (r) => r.notice));
    // 검색 중에는 어느 그룹에도 속하지 않은 계정(피드 등)의 결과도 '그 밖의 결과'로 함께 보여줍니다(그룹을 골랐으면 그 그룹만).
    const personIds = new Set(); all.forEach((p) => p.ids.forEach((id) => personIds.add(id)));
    const others = q && page !== "fav" && !sel.size ? list.filter((it) => !viasOf(it).some((v) => personIds.has(v))) : [];
    if (q) {
      // 검색 중에는 검색에 걸린 글이 있는 사람만 보여줍니다(빈 사람 줄은 숨김).
      rows.splice(0, rows.length, ...rows.filter((r) => r.list.length));
      if (!rows.length && !others.length) { hint("“" + q + "”에 맞는 글이 없습니다." + (sel.size ? " 위쪽에서 고른 그룹 안에서만 찾았습니다." : "") + " 검색창을 비우면 모든 글이 보입니다."); return; }
    }
    // 매체 이름을 눌러 들어간 '한 사람의 한 매체 전체 보기'는 그 사람이 지금 보이는 동안만 유지합니다.
    if (personPlat && !rows.some((r) => r.name === personFocus)) { personFocus = ""; personPlat = ""; }
    // 한 사람만 볼 때(그룹을 하나만 골랐거나, 매체 전체 보기 중): 그 사람의 글을 더 많이 보여 줍니다.
    const focusName = personPlat ? personFocus : sel.size === 1 && rows.length === 1 ? rows[0].name : "";
    sidePeople(rows, sel, focusName, false);
    const body = el("div", { class: "sections" });
    if (focusName) {
      const r = rows.find((x) => x.name === focusName);
      if (personPlat) {
        const back = el("button", { type: "button", text: "← " + r.name });
        back.addEventListener("click", () => { if (backCtx) {
          const c = backCtx; backCtx = null;
          activeTab = c.tab; personFocus = c.pf; personPlat = c.pp;
          if (c.pg && c.pg !== page) { page = c.pg; try { applyPage(); } catch (e) {} }
          renderList();
          requestAnimationFrame(() => { const g = $("grid"); if (g) g.scrollTop = c.st || 0; }); // 보던 위치로
        } else { personPlat = ""; renderList(); }
      });
        body.appendChild(platFull(r, personPlat, back, "pp|" + personFocus + "|" + personPlat));
      } else {
        body.appendChild(el("section", { class: "sec" }, [
          personHead(el("div", { class: "sec-head" }, [personAvatar(r), el("h3", { text: dispName(r) }), ...cmBtnFor(r), favStar(r.name), platMeta(r)]), r),
          mediaRows(r, 30, (k) => { backCtx = null; personFocus = r.name; personPlat = k; renderList(); }),
        ]));
      }
    } else {
      rows.forEach((r) => {
        // 이름을 누르면 위쪽 그룹 줄에서 이 사람만 고른 것과 같습니다.
        const go = () => { storySel = new Set([r.name]); personFocus = ""; personPlat = ""; renderList(); const g2 = $("grid"); if (g2) g2.scrollTop = 0; };
        // 매체 칸의 '전체 보기': 그 사람의 그 매체 글을 모두 봅니다. '← 이름'을 누르면 이 모든 그룹 화면의 보던 자리로 돌아옵니다
        const more = (k) => { backCtx = { tab: activeTab, pf: "", pp: "", pg: page, st: ($("grid") || {}).scrollTop || 0 }; personFocus = r.name; personPlat = k; renderList(); const g2 = $("grid"); if (g2) g2.scrollTop = 0; };
        body.appendChild(personSection(r, 20, more, go));
      });
    }
    if (others.length && !focusName) body.appendChild(othersSection(others));
    g.appendChild(body);
    $("empty").hidden = true;
    return;
  }
  if (!q) {
    // 그룹·계정별: 그룹 이름이 같은 계정은 한 줄로, 그룹 없는 계정은 계정마다 한 줄로 보여줍니다.
    // 매체 탭(유튜브·X·인스타)에서 한 그룹에 그 매체 계정이 여럿이면 계정마다 따로 줄을 둡니다(섞이지 않게).
    // 줄: 보이는 그룹마다(여러 그룹에 든 계정은 그룹마다, 그 그룹의 숨김 설정대로), 그룹 없는 계정은 계정마다
    const sel = effSel();
    const rows = [];
    (sel.size ? visiblePeople().filter((p) => sel.has(p.name)) : visiblePeople()).forEach((p) => {
      const accs = personAccounts(p);
      const add = (key, label, ids) => rows.push({ key, name: p.name, label, gid: p.gid, group: p.group, person: p.name, notice: p.notice, mem: p.mem, ids, plats: [...new Set(accs.filter((t) => ids.has(t.id)).map((t) => PLATFORM[t.platform]))] });
      if (!p.gid) { const t = accs[0]; if (t) add("a:" + t.id, PLATFORM[t.platform] + " @" + (t.handle || t.channelId || ""), new Set([t.id])); return; }
      // 매체 탭에서는 그룹의 그 매체 계정이 하나여도 계정마다 줄을 두고 "그룹 · @계정"으로 씁니다
      const mine = accs.filter((t) => t.platform === activeTab), rest = accs.filter((t) => t.platform !== activeTab);
      mine.forEach((t) => add("g:" + p.gid + "|" + t.id, p.group + " · @" + (t.handle || t.channelId || ""), new Set([t.id])));
      if (rest.length) add("g:" + p.gid, p.group, new Set(rest.map((t) => t.id)));
    });
    rows.forEach((r) => { r.list = list.filter((it) => pHas(r, it)); });
    const known = new Set(tracked.map((t) => t.id));
    const rest = list.filter((it) => !viasOf(it).some((v) => known.has(v)));
    if (rest.length) rows.push({ key: "etc", name: "기타", plats: [], ids: new Set(), list: rest });
    rows.forEach((r) => r.list.sort((a, b) => publishedMs(b) - publishedMs(a)));
    rows.sort((a, b) => (b.list[0] ? publishedMs(b.list[0]) : 0) - (a.list[0] ? publishedMs(a.list[0]) : 0));
    rows.splice(0, rows.length, ...noticeFirst(rows, (r) => r.notice));
    // '전체 보기'로 줄 하나를 펼친 중: 그 줄의 글을 격자로 모두 보여 줍니다(스크롤하면 이어서 그림). 탭이 바뀌었거나 그 줄이 없어졌으면 목록으로.
    const fr = rowFocus && rowFocus.tab === activeTab && rows.find((r) => r.key === rowFocus.key && r.list.length);
    if (rowFocus && !fr) rowFocus = null;
    if (fr) {
      const [kk, kv] = rowFocus.kind.split("|");
      const vid = kk === "youtube-video" || (!kk && activeTab === "youtube" && ytMode === "video");
      const yk = kv || ytKeyOf(fr.ids, fr.key), ym = ytLenOf(yk);
      const mine = fr.list.filter((it) => (!kk || it.source === kk) && (!kv || viasOf(it).includes(kv)) && (!vid || ytLenOk(ym)(it)));
      const kindName = kk ? " · " + (kk === "youtube-video" ? "영상" : kk === "youtube-post" ? "게시물" : SRC_LABELS[kk] || kk) + (kv && mine[0] ? " · " + (mine[0].author || "") : "") : "";
      const back = el("button", { type: "button", text: "← 목록으로" });
      back.addEventListener("click", closeRow);
      const grid = el("div", { class: "cards" }, [el("div", { class: "sec-head", style: "grid-column: 1 / -1" }, [back, el("h3", { text: dispName(fr) + kindName }), el("span", { class: "n", text: mine.length + "건" }), ...(vid ? [headActs(ytLenBar(yk))] : [])])]);
      if (vid && !mine.length) grid.appendChild(el("p", { class: "hint", style: "grid-column: 1 / -1", text: ytLenEmpty(ym) }));
      appendProgressive(grid, mine, "row|" + activeTab + "|" + rowFocus.key + "|" + rowFocus.kind + "|" + (vid ? ym : ""));
      g.appendChild(el("div", { class: "sections" }, [grid]));
      $("empty").hidden = true;
      return;
    }
    g.classList.add("sections");
    if (ytBar) g.appendChild(el("div", { class: "segwrap" }, [ytBar]));
    // 특정 매체 탭에서는 그 매체에 글이 없는 계정·그룹 줄은 숨깁니다.
    (activeTab === "all" ? rows.filter(keepRow) : rows.filter((r) => r.list.length)).forEach((r) => {
      const split = activeTab === "youtube" && ytMode === "both" && r.list.length;
      // 유튜브 '영상만' 화면: 줄마다 오른쪽 위에서 롱/롱+쇼츠/쇼츠를 고릅니다(고른 것이 없어도 줄은 남김)
      const vid = activeTab === "youtube" && ytMode === "video", yk = ytKeyOf(r.ids, r.key), ym = ytLenOf(yk), shown = vid ? r.list.filter(ytLenOk(ym)) : r.list;
      // 유튜브 영상+게시물 화면은 칸마다 "N건 중 M건"을 따로 쓰므로 그룹 머리글은 전체 수만
      const head = el("div", { class: "sec-head" }, [...(r.ids.size ? [personAvatar(r)] : []), el("h3", { text: dispName(r) }), el("span", { class: "n", text: split ? r.list.length + "건" : shownOf(shown.length, 30) })]);
      // 줄에는 최근 30개만 놓습니다. 더 있으면 '전체 보기'로 그 줄의 글을 모두 봅니다(유튜브 영상+게시물 화면은 칸마다 따로)
      let more = null;
      if (!split && shown.length > 30) {
        more = el("button", { type: "button", class: "more", text: "전체 보기" });
        more.addEventListener("click", () => openRow(r.key));
      }
      if (vid) head.appendChild(headActs(ytLenBar(yk), more)); else if (more) head.appendChild(more);
      let grid;
      if (split) grid = mediaRows(r, 30, (k) => openRow(r.key, k));   // 유튜브 영상+게시물: 사람별 화면처럼 왼쪽 영상, 오른쪽 게시물
      else {
        grid = el("div", { class: "row-cards" });
        if (shown.length) { fillRow(grid, shown.slice(0, 30)); enableDrag(grid); }
        else grid.appendChild(el("p", { class: "hint", text: vid && r.list.length ? ytLenEmpty(ym) : "이 기간에 수집된 글이 없습니다." }));
      }
      const sec = el("section", { class: "sec" }, [head, grid]);
      sec._person = r.person;   // 오른쪽 그룹 목록에서 누르면 이 줄로(jumpToPerson). 한 그룹이 여러 줄이면 첫 줄로
      g.appendChild(sec);
    });
  } else {
    rowFocus = null;   // 검색 중에는 줄이 없음(검색을 비우면 목록부터)
    g.className = "cards";
    if (ytBar) g.appendChild(el("div", { style: "grid-column: 1 / -1" }, [ytBar]));
    appendProgressive(g, list, "q|" + activeTab + "|" + q + "|" + (ytBar ? ytMode : ""));
  }
  const emptyMsg = q ? "“" + q + "”에 맞는 글이 없습니다. 검색창을 비우면 모든 글이 보입니다."
    : newView !== "all" && connected && userAccs().length ? newViewEmpty()
    : ytBar && ytMode !== "both" ? "이 기간에 모은 유튜브 " + (ytMode === "video" ? "영상" : "게시물") + "이 없습니다."
    : connected ? (userAccs().length ? "이 기간에 모은 글이 없습니다. '지금 최신화'를 눌러 보세요." : "추적할 계정이 없습니다. 위쪽 검색창에 이름·@아이디·프로필 주소를 넣고 Enter로 계정을 찾아 추가하세요.")
    : sess ? loadingText()
    : "아직 보여줄 글이 없습니다. 로그인하고 계정을 추가하면 설정한 기간(최대 60일)의 글이 여기에 모입니다.";
  if (ytBar && !list.length) {
    // 영상/게시물 선택 막대가 가려지지 않게, 빈 안내는 글 영역 안(막대 아래)에 둡니다.
    g.appendChild(el("p", { class: "hint", style: "grid-column: 1 / -1; padding: 24px 4px", text: emptyMsg }));
    $("empty").hidden = true;
    return;
  }
  $("empty").hidden = list.length > 0;
  $("empty").textContent = emptyMsg;
}
// '새 글만'·'새 글 계정'으로 거른 결과가 없을 때의 안내
const newViewEmpty = () => (newView === "new" ? "새 글이 없습니다." : "새 글이 있는 계정이 없습니다.") + " 오른쪽 위에서 '모두'를 누르면 모든 글이 보입니다.";
// 추적 계정 관리 화면(renderTracked 등)은 js/manage.js에 있습니다.
// 새로고침(지금 최신화) 버튼: 수집 중이면 돌고(busy), 누르면 '멈추기'로 씁니다.
function paintCheckNow() {
  const b = $("checkNow"), run = !!(checkStatus && checkStatus.running), wait = typeof refreshing !== "undefined" && refreshing;
  b.classList.toggle("busy", run || wait);
  b.disabled = wait || (!run && !userAccs().length && hiddenVias().size >= tracked.length) || !connected;
  const t = run ? "수집 중 · 눌러서 멈추기" : userAccs().length ? "지금 최신화" : "지금 최신화 (먼저 추적할 계정을 추가하세요)";
  b.title = t; b.setAttribute("aria-label", t);
}
function renderSettings() {
}
function renderAll() {
  renderSettings(); renderTracked(); renderList();
  updateConnText(); renderWork();
}
function showErr(e) { if (e && e.authLost) return; toast((e && e.message) || String(e), "error"); }


/* 오른쪽 아래 "현재 작업" 카드: 수집 상태·진행·마지막/다음 확인·글/계정 수·매체 로그인 상태를 한눈에 보여줍니다. */
function renderWork() {
  const w = $("workCard");
  if (!w) return;
  w.hidden = false;
  w.textContent = "";
  const st = checkStatus || {};
  let state = "idle", label = "대기 중";
  if (!connected) { state = "off"; label = "서버 연결 안 됨"; }
  else if (st.running && st.paused) { state = "pause"; label = "일시정지"; }
  else if (st.running) { state = "run"; label = "수집 중"; }
  const head = el("div", { class: "wk-head" }, [el("span", { class: "wk-dot " + state }), el("b", { text: "현재 작업" }), el("span", { class: "wk-state", text: label })]);
  w.appendChild(head);
  // 진행 상황: "확인 중: 유튜브 @계정 (3/10)" 형태면 진행 막대를 함께 보여줍니다.
  const msg = connected ? (st.message || "") : "로그인하면 수집 상태가 여기에 보입니다.";
  const m = /\((\d+)\/(\d+)\)/.exec(msg);
  if (st.running && m) {
    const pct = Math.round((Number(m[1]) / Math.max(1, Number(m[2]))) * 100);
    w.appendChild(el("div", { class: "wk-bar" }, [el("i", { style: "width:" + pct + "%" })]));
  }
  w.appendChild(el("p", { class: "wk-msg", text: msg || (st.lastRun ? "마지막 확인이 끝났습니다." : "아직 확인한 적이 없습니다.") }));
  const rows = [];
  if (connected) {
    if (st.lastRun) rows.push(["마지막 확인", relative(st.lastRun)]);
    if (nextAuto) {
      const left = Math.round((nextAuto - Date.now()) / 60000);
      rows.push(["다음 자동 확인", left <= 0 ? "곧" : left + "분 후"]);
    }
    rows.push(["수집한 글", items.length + "건"]);
    rows.push(["추적 계정", userAccs().length + "개"]);
  }
  if (rows.length) w.appendChild(el("dl", { class: "wk-list" }, rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])));
  for (const id of ["infoCard", "infoCard2"]) {
    const info = $(id);
    if (info) { info.textContent = ""; info.append(el("a", { class: "gh", href: TEAM_GITHUB, target: "_blank", rel: "noopener noreferrer", text: "Github - " + TEAM_NAME }), el("span", { class: "ver", text: "Web Version " + WEB_VERSION })); }
  }
  placeWork();
}
function placeWork() { const w = $("workCard"); if (w) w.style.top = ""; }
setInterval(() => { try { renderWork(); } catch (e) {} }, 15000);

/* 프로필 사진: 서버에 저장된 계정 사진(검색할 때 받아 둔 것)을 받아 이 브라우저에 작게 저장합니다.
   서버에도 없는 유튜브 계정만, 하루에 한 번까지 유튜브에서 다시 찾아 봅니다.
   (X·인스타는 서버 테스트 계정으로 반복 검색하면 계정이 잠길 수 있어 자동으로 찾지 않습니다. 필요하면 '사진 올리기'로 직접 올립니다.) */
let picAt = {}, picBusy = false;
const avAsked = new Set();
try { picAt = JSON.parse(lsGet("snsPicAt", "{}")) || {}; } catch (e) {}
const savePicAt = () => lsSet("snsPicAt", JSON.stringify(picAt));
async function fetchAvatars() {
  if (!connected) return false;
  const ids = tracked.map((t) => t.id).filter((id) => !picMap[id] && !avAsked.has(id));
  if (!ids.length) return false;
  ids.forEach((id) => avAsked.add(id));
  let got = {};
  try { got = (await call("avatars", { ids })) || {}; } catch (e) { ids.forEach((id) => avAsked.delete(id)); return false; }
  let n = 0;
  for (const [id, data] of Object.entries(got)) if (!picMap[id] && (await storePic(id, data))) n++;
  if (n) renderList();
  return n > 0;
}
async function refreshPics(max = 3) {
  if (picBusy || !connected) return;
  picBusy = true;
  try {
    await fetchAvatars();
    const now = Date.now();
    const due = tracked
      .filter((t) => t.platform === "youtube" && !hiddenVias().has(t.id) && (t.handle || t.channelId) && !picMap[t.id] && now - (picAt[t.id] || 0) > 86400000)
      .slice(0, max);
    for (const t of due) {
      if (checkStatus && checkStatus.running) break; // 수집이 다시 시작되면 멈춥니다
      picAt[t.id] = Date.now(); savePicAt(); // 실패해도 하루 동안은 다시 시도하지 않게 먼저 기록
      let res = [];
      try { res = await call("searchAccount", { platform: t.platform, q: t.handle ? "@" + t.handle : t.channelId }, LONG_WAIT); } catch (e) { continue; }
      const h = String(t.handle || "").toLowerCase();
      const hit = (res || []).find((r) => (h && String(r.handle || "").toLowerCase() === h) || (t.channelId && r.channelId === t.channelId));
      if (hit && hit.avatar && (await storePic(t.id, hit.avatar))) renderList();
    }
  } finally { picBusy = false; }
}
