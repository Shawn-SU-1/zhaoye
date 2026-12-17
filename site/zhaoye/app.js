const fallback = {
  version: "0.2.6.1",
  sha256: "f3322609fec8383190501bb2b1e933b909bc4241cb20413d5c619461bce63b7c",
  github_release_url: "https://github.com/Shawn-SU-1/zhaoye/releases/tag/v0.2.6.1",
  github_apk_url: "https://github.com/Shawn-SU-1/zhaoye/releases/download/v0.2.6.1/Zhaoye-0.2.6.1-arm64-v8a.apk",
  domestic_url: "https://wwbjy.lanzouv.com/b0hebl34b",
  domestic_password: "23nt",
  baidu_url: "https://pan.baidu.com/s/1f_aZvZQsR4no8KrLcxiJHQ?pwd=h1ec",
  baidu_password: "h1ec",
  website_url: "https://zhaoye.8889.hair",
  stargazers_count: 5
};

const versionBadge = document.querySelector("#version-badge");
const lanzouLink = document.querySelector("#lanzou-link");
const lanzouPassword = document.querySelector("#lanzou-password");
const baiduLink = document.querySelector("#baidu-link");
const baiduPassword = document.querySelector("#baidu-password");
const githubRelease = document.querySelector("#github-release");
const hashValue = document.querySelector("#sha256");
const copyHash = document.querySelector("#copy-hash");
const track = document.querySelector("#changelog-track");
const previous = document.querySelector("#changes-prev");
const next = document.querySelector("#changes-next");
const position = document.querySelector("#changes-position");
const starCount = document.querySelector("#star-count");
const langToggle = document.querySelector("#lang-toggle");
const langCode = document.querySelector("#lang-code");
let cachedStars = fallback.stargazers_count;
let liveStars = false;
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const EN_STRINGS = {
  page_title: "ZHAOYE｜Android Spectral Film Darkroom App",
  page_description: "Zhaoye is an on-device spectral film darkroom app for Android with camera RAW decoding, film edges, live preview, and high-resolution export.",
  brand_aria: "Zhaoye Home",
  brand_name: "ZHAOYE <b>照夜</b>",
  nav_gallery: "Gallery",
  nav_visitors: "Visitors",
  nav_download: "Download",
  nav_changes: "Changelog",
  nav_about: "About",
  hero_title: "Not a filter,<br><em>a darkroom print.</em>",
  hero_lede: "Zhaoye brings real film spectral response, negative development, and print paper curves to your phone. Every photo is exposed, developed, and scanned along the spectrum—never stamped with a color overlay.",
  hero_download: "Download for Android",
  hero_source: "Source Code",
  hero_guide: "User Guide",
  hero_screenshot_alt: "Zhaoye single-screen darkroom interface",
  gallery_title: "Across winter,<br>through mountain & sea.",
  gallery_intro: "The first six frames follow Japan's coast, snowfields, and nightscape; the next five trace Jiuzhaigou's turquoise pools and snowmelt. Every image was developed in Zhaoye with originals untouched.",
  gallery_prev_aria: "Previous photo",
  gallery_prev_btn: '<span aria-hidden="true">←</span> Prev',
  gallery_next_aria: "Next photo",
  gallery_next_btn: 'Next <span aria-hidden="true">→</span>',
  photo_01_alt: "Winter coastal railway in Japan",
  photo_01_cap: "<span>01</span>Winter Coast<em>Japan</em>",
  photo_02_alt: "Snowfield road in Japan",
  photo_02_cap: "<span>02</span>Over the Snowfield<em>Japan</em>",
  photo_03_alt: "Tokyo night skyline",
  photo_03_cap: "<span>03</span>City at Dusk<em>Japan</em>",
  photo_04_alt: "Snow peaks and glacier",
  photo_04_cap: "<span>04</span>Glacier Facet<em>Japan</em>",
  photo_05_alt: "Tokyo Tower at night",
  photo_05_cap: "<span>05</span>Tokyo Lights<em>Japan</em>",
  photo_06_alt: "Mount Fuji and five-story pagoda",
  photo_06_cap: "<span>06</span>Fuji Twilight<em>Japan</em>",
  photo_07_alt: "Emerald lake and autumn forest in Jiuzhaigou",
  photo_07_cap: "<span>07</span>Emerald Pool<em>Jiuzhaigou</em>",
  photo_08_alt: "Winter snowmelt stream through forest",
  photo_08_cap: "<span>08</span>Snowmelt Stream<em>Jiuzhaigou</em>",
  photo_09_alt: "Sunlit alpine lake reflecting mountains",
  photo_09_cap: "<span>09</span>Peaks on Water<em>Jiuzhaigou</em>",
  photo_10_alt: "Blue creek in winter forest",
  photo_10_cap: "<span>10</span>Forest Brook<em>Jiuzhaigou</em>",
  photo_11_alt: "Submerged rocks in crystal clear water",
  photo_11_cap: "<span>11</span>Eye of Clarity<em>Jiuzhaigou</em>",
  gallery_end_title: "Not a color overlay—<br>a full darkroom print from scratch.",
  gallery_end_cta: "Download Zhaoye <span>↗</span>",
  gallery_next_eyebrow: "SCROLL DOWN · VISITORS",
  gallery_next_text: "Where someone passed, the light remained.",
  visitors_title: "Where someone passed,<br>the light remained.",
  visitors_intro: "Only counts views, unique visitors, and coarse city locations. Raw IP addresses are never stored or used for ad profiling.",
  stat_views: "Total Views",
  stat_visitors: "Visitors",
  stat_cities: "Cities",
  stat_updated: "Latest Visit",
  map_title: "Visitor Map",
  map_subtitle: "Coarse city-level location",
  map_alt: "World Map",
  map_empty: "No visitor data yet",
  places_empty: "Waiting for the first visitor",
  download_title: "Pick a mirror that works for you",
  download_intro: "Lanzou Cloud, Baidu Netdisk, and GitHub host the exact same signed APK. Install directly over older releases.",
  dl_tag_cloud: "China Mirror",
  dl_tag_global: "Global Direct",
  dl_lanzou_title: "Lanzou Cloud",
  dl_lanzou_desc: "Permanent shared folder, password ",
  dl_period: ".",
  dl_lanzou_cta: "Open Lanzou Cloud",
  dl_baidu_title: "Baidu Netdisk",
  dl_baidu_desc_pre: "Code ",
  dl_baidu_desc_post: ", convenient if you already have the Baidu client.",
  dl_baidu_cta: "Open Baidu Netdisk",
  dl_github_desc: "Official arm64-v8a release APK hosted on GitHub Releases.",
  dl_github_cta: "Download GitHub APK",
  copy_hash: "Copy SHA-256",
  changes_title: "Every print,<br>kept on the timeline.",
  changes_intro: "Latest release on the left. Swipe horizontally on mobile or use arrows on desktop.",
  changes_controls_aria: "Changelog navigation",
  changes_prev_aria: "Newer release",
  changes_next_aria: "Older release",
  changes_track_aria: "Release changelog archive",
  changes_loading: "Loading changelog…",
  feat_1: "Measured film & paper profiles",
  feat_2: "Real-engine fast path while dragging",
  feat_3: "High-resolution export tier",
  feat_4: "LibRaw decode & film-edge reprint",
  about_title: "Let a negative<br>meet the light again.",
  about_p1: "Named after “Zhaoye Bai” (Night-Shining White), Emperor Xuanzong's famed steed. In this pocket darkroom too, light must enter first before the image emerges.",
  about_guide_link: "Read: An Android Film Darkroom, from RAW to Film-Edge Prints ↗",
  about_cert_label: "Signing Certificate SHA-256: ",
  footer_cookie: "Cookie Settings",
  privacy_dialog_aria: "Cookie and analytics settings",
  close_aria: "Close",
  privacy_title: "Cookies & Analytics",
  privacy_desc: "With your consent, one anonymous visit is counted and mapped to a coarse city via IP lookup. Raw IP addresses are never written to the database or used for ads.",
  privacy_essential: "Essential Only",
  privacy_accept: "Allow Analytics",
  lightbox_aria: "Full-size photo viewer",
};

const EN_COUNTRY_BY_CODE = {
  CN: "China",
  HK: "Hong Kong, China",
  MO: "Macao, China",
  TW: "Taiwan, China",
  US: "USA",
  JP: "Japan",
  KR: "South Korea",
  SG: "Singapore",
  GB: "UK",
  AU: "Australia",
  CA: "Canada",
  DE: "Germany",
  FR: "France",
  MY: "Malaysia",
  TH: "Thailand",
  VN: "Vietnam",
};

const EN_CITY_NAMES = {
  "广州": "Guangzhou",
  "北京": "Beijing",
  "成都": "Chengdu",
  "深圳": "Shenzhen",
  "南京": "Nanjing",
  "东莞": "Dongguan",
  "東莞": "Dongguan",
  "佛山": "Foshan",
  "惠州": "Huizhou",
  "杭州": "Hangzhou",
  "紹興": "Shaoxing",
  "绍兴": "Shaoxing",
  "上海": "Shanghai",
  "合肥": "Hefei",
  "濟南": "Jinan",
  "济南": "Jinan",
  "苏州": "Suzhou",
  "蘇州": "Suzhou",
  "武汉": "Wuhan",
  "武漢": "Wuhan",
  "南昌": "Nanchang",
  "厦门": "Xiamen",
  "廈門": "Xiamen",
  "澳門": "Macao",
  "澳门": "Macao",
  "屏東": "Pingtung",
  "屏东": "Pingtung",
  "无锡": "Wuxi",
  "無錫": "Wuxi",
  "大連": "Dalian",
  "大连": "Dalian",
  "石家庄": "Shijiazhuang",
  "石家莊": "Shijiazhuang",
  "渝中區": "Chongqing",
  "重庆": "Chongqing",
  "乌鲁木齐": "Urumqi",
  "烏魯木齊": "Urumqi",
  "西安": "Xi'an",
  "延邊朝鮮族自治州": "Yanbian",
  "青島": "Qingdao",
  "青岛": "Qingdao",
  "香港": "Hong Kong",
  "南寧": "Nanning",
  "南宁": "Nanning",
  "台州": "Taizhou",
  "沈阳": "Shenyang",
  "瀋陽": "Shenyang",
  "天津": "Tianjin",
  "长沙": "Changsha",
  "長沙": "Changsha",
  "郑州": "Zhengzhou",
  "鄭州": "Zhengzhou",
  "福州": "Fuzhou",
  "昆明": "Kunming",
  "哈尔滨": "Harbin",
  "哈爾濱": "Harbin",
  "宁波": "Ningbo",
  "寧波": "Ningbo",
  "温州": "Wenzhou",
  "溫州": "Wenzhou",
  "珠海": "Zhuhai",
  "中山": "Zhongshan",
  "湛江": "Zhanjiang",
  "太原": "Taiyuan",
  "兰州": "Lanzhou",
  "贵阳": "Guiyang",
  "海口": "Haikou",
  "新加坡": "Singapore",
  "東京都": "Tokyo",
  "东京": "Tokyo",
  "洛杉矶": "Los Angeles",
  "洛杉磯": "Los Angeles",
  "華盛頓哥倫比亞特區": "Washington, D.C.",
  "华盛顿": "Washington, D.C.",
  "釜山": "Busan",
  "首尔": "Seoul",
};

function readInitialLang() {
  const param = new URLSearchParams(window.location.search).get("lang");
  if (param === "en" || param === "zh") return param;
  try {
    const stored = localStorage.getItem("zhaoye_lang");
    if (stored === "en" || stored === "zh") return stored;
  } catch {
    // Default to Chinese if storage is unavailable.
  }
  return "zh";
}

let currentLang = readInitialLang();
const zhDefaults = {
  title: document.title,
  description: document.querySelector('meta[name="description"]')?.getAttribute("content") || "",
  text: new Map(),
  html: new Map(),
  alt: new Map(),
  aria: new Map(),
};
document.querySelectorAll("[data-i18n]").forEach((el) => zhDefaults.text.set(el, el.textContent));
document.querySelectorAll("[data-i18n-html]").forEach((el) => zhDefaults.html.set(el, el.innerHTML));
document.querySelectorAll("[data-i18n-alt]").forEach((el) => zhDefaults.alt.set(el, el.getAttribute("alt") || ""));
document.querySelectorAll("[data-i18n-aria]").forEach((el) => zhDefaults.aria.set(el, el.getAttribute("aria-label") || ""));

const siteNav = document.querySelector(".nav");
const navLinks = [...document.querySelectorAll(".nav nav a[href^='#']")];
const trackedSections = [...document.querySelectorAll("main section[id]")];
let scrollFrame = 0;

function updatePageChrome() {
  scrollFrame = 0;
  siteNav?.classList.toggle("is-scrolled", window.scrollY > 18);
  const marker = window.scrollY + window.innerHeight * 0.34;
  let active = "";
  for (const section of trackedSections) {
    if (section.offsetTop <= marker) active = section.id;
  }
  navLinks.forEach((link) => {
    const selected = link.getAttribute("href") === `#${active}`;
    link.classList.toggle("is-active", selected);
    if (selected) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}

function requestPageChrome() {
  if (scrollFrame) return;
  scrollFrame = window.requestAnimationFrame(updatePageChrome);
}

window.addEventListener("scroll", requestPageChrome, { passive: true });
window.addEventListener("resize", requestPageChrome);
updatePageChrome();

function observeReveal(nodes) {
  const items = [...nodes].filter((node) => node && !node.classList.contains("reveal"));
  if (!items.length) return;
  if (reduceMotion || !("IntersectionObserver" in window)) {
    items.forEach((node) => node.classList.add("reveal", "is-visible"));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.12, rootMargin: "0px 0px -7% 0px" });
  items.forEach((node, index) => {
    node.classList.add("reveal");
    node.style.setProperty("--reveal-delay", `${Math.min(index % 5, 4) * 55}ms`);
    observer.observe(node);
  });
}

observeReveal(document.querySelectorAll([
  ".section-head",
  ".gallery-grid figure",
  ".gallery-end",
  ".visitor-stats article",
  ".visitor-map-card",
  ".download-card",
  ".checksum",
  ".changes-head",
  ".changelog-viewport",
  ".features article",
  ".about > *"
].join(",")));

function showStars(count, live) {
  const value = Number.isFinite(Number(count)) ? Number(count) : 0;
  const formatted = new Intl.NumberFormat(currentLang === "en" ? "en-US" : "zh-CN").format(value);
  if (currentLang === "en") {
    starCount.textContent = `${formatted} Stars · ${live ? "Star on GitHub" : "Sign in to Star"}`;
  } else {
    starCount.textContent = `${formatted} Stars · ${live ? "点 Star" : "登录后点 Star"}`;
  }
}

fetch("update.json", { cache: "no-store" })
  .then((response) => response.ok ? response.json() : Promise.reject())
  .then((data) => {
    const version = data.version || fallback.version;
    if (versionBadge) versionBadge.textContent = `v${version}`;
    if (lanzouLink) lanzouLink.href = data.domestic_url || fallback.domestic_url;
    if (lanzouPassword) lanzouPassword.textContent = data.domestic_password || fallback.domestic_password;
    if (baiduLink) baiduLink.href = data.baidu_url || fallback.baidu_url;
    if (baiduPassword) baiduPassword.textContent = data.baidu_password || fallback.baidu_password;
    if (githubRelease) githubRelease.href = data.github_apk_url || data.github_release_url || fallback.github_apk_url;
    if (hashValue) hashValue.textContent = data.sha256 || fallback.sha256;
    if (typeof data.stargazers_count === "number" && Number.isFinite(data.stargazers_count)) {
      cachedStars = data.stargazers_count;
    }
    if (!liveStars) showStars(cachedStars, false);
  })
  .catch(() => {
    if (versionBadge) versionBadge.textContent = `v${fallback.version}`;
  });

copyHash?.addEventListener("click", async () => {
  const value = hashValue.textContent.trim();
  try {
    await navigator.clipboard.writeText(value);
    copyHash.textContent = currentLang === "en" ? "Copied" : "已复制";
    setTimeout(() => {
      copyHash.textContent = currentLang === "en" ? EN_STRINGS.copy_hash : (zhDefaults.text.get(copyHash) || "复制校验值");
    }, 1400);
  } catch {
    window.prompt(currentLang === "en" ? "Copy SHA-256" : "复制 SHA-256", value);
  }
});

function versionParts(value) {
  return String(value).match(/\d+/g)?.map(Number) || [];
}

function isNewer(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const delta = (a[index] || 0) - (b[index] || 0);
    if (delta !== 0) return delta > 0;
  }
  return false;
}

function releaseCard(release, index) {
  const card = document.createElement("article");
  card.className = `release-card${index === 0 ? " latest" : ""}`;

  const topline = document.createElement("div");
  topline.className = "release-topline";
  const date = document.createElement("span");
  date.textContent = release.date;
  topline.appendChild(date);
  if (index === 0) {
    const badge = document.createElement("span");
    badge.className = "latest-badge";
    badge.textContent = currentLang === "en" ? "Latest" : "最新版本";
    topline.appendChild(badge);
  }

  const heading = document.createElement("h3");
  heading.textContent = `v${release.version} · ${release.title}`;
  const summary = document.createElement("p");
  summary.className = "release-summary";
  summary.textContent = release.summary || "";
  card.append(topline, heading, summary);

  for (const group of release.groups || []) {
    const block = document.createElement("section");
    block.className = "release-group";
    const title = document.createElement("h4");
    title.textContent = group.title;
    const list = document.createElement("ul");
    for (const item of group.items || []) {
      const entry = document.createElement("li");
      entry.textContent = item;
      list.appendChild(entry);
    }
    block.append(title, list);
    card.appendChild(block);
  }
  return card;
}

let cards = [];
let currentIndex = 0;
let changelogScrollFrame = 0;

function stepWidth() {
  if (!cards.length) return 0;
  return cards[0].getBoundingClientRect().width + 18;
}

function setIndex(index, behavior = "smooth") {
  if (!cards.length) return;
  currentIndex = Math.max(0, Math.min(index, cards.length - 1));
  track?.scrollTo({ left: currentIndex * stepWidth(), behavior });
  updateControls();
}

function updateControls() {
  if (!cards.length) {
    if (position) position.textContent = "0 / 0";
    if (previous) previous.disabled = true;
    if (next) next.disabled = true;
    return;
  }
  const step = stepWidth();
  if (!step || !track) return;
  if (position) position.textContent = `${currentIndex + 1} / ${cards.length}`;
  if (previous) previous.disabled = currentIndex === 0;
  if (next) next.disabled = currentIndex === cards.length - 1;
  // Batch all layout reads before mutating card styles to prevent layout thrashing.
  const origin = track.getBoundingClientRect().left;
  const offsets = cards.map((card) => Math.max(0, (card.getBoundingClientRect().left - origin) / step));
  cards.forEach((card, index) => {
    const offset = offsets[index];
    card.style.opacity = String(Math.max(0.22, 1 - offset * 0.2));
    card.style.filter = `blur(${Math.min(3.6, offset * 0.9).toFixed(2)}px)`;
    card.style.transform = `scale(${Math.max(0.94, 1 - offset * 0.025)})`;
    card.classList.toggle("is-current", index === currentIndex);
  });
}

function syncChangelogScroll() {
  changelogScrollFrame = 0;
  if (!cards.length || !track) return;
  const step = stepWidth();
  if (!step) return;
  const origin = track.getBoundingClientRect().left;
  const lefts = cards.map((card) => card.getBoundingClientRect().left);
  let nextIndex = 0;
  let nearest = Number.POSITIVE_INFINITY;
  lefts.forEach((left, index) => {
    const distance = Math.abs(left - origin);
    if (distance < nearest) {
      nearest = distance;
      nextIndex = index;
    }
  });
  currentIndex = nextIndex;
  if (position) position.textContent = `${currentIndex + 1} / ${cards.length}`;
  if (previous) previous.disabled = currentIndex === 0;
  if (next) next.disabled = currentIndex === cards.length - 1;
  cards.forEach((card, index) => {
    const offset = Math.max(0, (lefts[index] - origin) / step);
    card.style.opacity = String(Math.max(0.22, 1 - offset * 0.2));
    card.style.filter = `blur(${Math.min(3.6, offset * 0.9).toFixed(2)}px)`;
    card.style.transform = `scale(${Math.max(0.94, 1 - offset * 0.025)})`;
    card.classList.toggle("is-current", index === currentIndex);
  });
}

const changelogCache = {};
let changelogLoadSeq = 0;

function renderChangelogReleases(releases) {
  const ordered = [...releases].sort((a, b) =>
    isNewer(a.version, b.version) ? -1 : isNewer(b.version, a.version) ? 1 : 0);
  track.replaceChildren(...ordered.map(releaseCard));
  cards = [...track.querySelectorAll(".release-card")];
  currentIndex = Math.min(currentIndex, Math.max(0, cards.length - 1));
  updateControls();
}

function loadChangelog(lang) {
  const seq = ++changelogLoadSeq;
  if (changelogCache[lang]) {
    renderChangelogReleases(changelogCache[lang]);
    return;
  }
  const url = lang === "en" ? "changelog.en.json" : "changelog.json";
  fetch(url, { cache: "no-store" })
    .then((response) => response.ok ? response.json() : Promise.reject())
    .then((releases) => {
      changelogCache[lang] = releases;
      if (seq !== changelogLoadSeq) return;
      renderChangelogReleases(releases);
    })
    .catch(() => {
      if (lang === "en" && changelogCache.zh) {
        if (seq === changelogLoadSeq) renderChangelogReleases(changelogCache.zh);
        return;
      }
      if (seq !== changelogLoadSeq) return;
      cards = [];
      const fallbackMsg = currentLang === "en" ? "Changelog temporarily unavailable" : "更新记录暂时不可用";
      track.innerHTML = `<article class="release-card release-loading">${fallbackMsg}</article>`;
      updateControls();
    });
}

loadChangelog(currentLang);

previous?.addEventListener("click", () => setIndex(currentIndex - 1));
next?.addEventListener("click", () => setIndex(currentIndex + 1));
track?.addEventListener("scroll", () => {
  if (changelogScrollFrame) return;
  changelogScrollFrame = window.requestAnimationFrame(syncChangelogScroll);
}, { passive: true });
track?.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    setIndex(currentIndex - 1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    setIndex(currentIndex + 1);
  }
});
window.addEventListener("resize", () => setIndex(currentIndex, "auto"));

let githubFallbackTried = false;
function fetchGithubStarsFallback() {
  if (liveStars || githubFallbackTried) return;
  githubFallbackTried = true;
  fetch("https://api.github.com/repos/Shawn-SU-1/zhaoye", {
    headers: { Accept: "application/vnd.github+json" }
  })
    .then((response) => response.ok ? response.json() : Promise.reject())
    .then((repo) => {
      if (typeof repo.stargazers_count === "number" && Number.isFinite(repo.stargazers_count) && repo.stargazers_count >= 0) {
        liveStars = true;
        cachedStars = repo.stargazers_count;
        showStars(cachedStars, true);
      }
    })
    .catch(() => {
      if (!liveStars) showStars(cachedStars, false);
    });
}

const lightbox = document.querySelector("#photo-lightbox");
const lightboxImage = document.querySelector("#lightbox-image");
const lightboxClose = document.querySelector(".lightbox-close");
const lightboxPrev = document.querySelector(".lightbox-prev");
const lightboxNext = document.querySelector(".lightbox-next");
const lightboxIndex = document.querySelector("#lightbox-index");
const lightboxName = document.querySelector("#lightbox-name");
const galleryGrid = document.querySelector(".gallery-grid");
const galleryButtons = [...document.querySelectorAll(".gallery-grid button[data-full]")];
const gallerySlides = galleryGrid ? [...galleryGrid.children] : [];
const galleryPrev = document.querySelector("#gallery-prev");
const galleryNext = document.querySelector("#gallery-next");
const galleryPlay = document.querySelector("#gallery-play");
const galleryPlayIcon = document.querySelector("#gallery-play-icon");
const galleryPlayLabel = document.querySelector("#gallery-play-label");
const galleryStatus = document.querySelector("#gallery-status");
const galleryPosition = document.querySelector("#gallery-position");
const galleryProgress = document.querySelector("#gallery-progress");
const galleryLayout = document.querySelector(".gallery-layout");
let lightboxTimer = 0;
let lightboxLoadSeq = 0;
let lightboxTrigger = null;
let lightboxPosition = 0;
let galleryPositionIndex = 0;
let galleryScrollFrame = 0;
let lightboxTouchX = null;
let galleryAutoplayEnabled = true;
let galleryAutoplayTimer = 0;
let galleryInView = false;
const GALLERY_AUTOPLAY_DELAY = 4_000;

function photoTitle(button) {
  const caption = button.closest("figure")?.querySelector("figcaption");
  return (caption?.textContent || "").replace(/^\s*\d+\s*/, "").trim();
}

function showLightboxPhoto(position) {
  if (!galleryButtons.length) return;
  lightboxPosition = (position + galleryButtons.length) % galleryButtons.length;
  const button = galleryButtons[lightboxPosition];
  const image = button.querySelector("img");
  const seq = ++lightboxLoadSeq;
  const finish = () => {
    if (seq !== lightboxLoadSeq) return;
    requestAnimationFrame(() => {
      if (seq === lightboxLoadSeq) lightboxImage.classList.remove("is-changing");
    });
  };
  lightboxImage.classList.add("is-changing");
  lightboxImage.onload = finish;
  lightboxImage.onerror = finish;
  lightboxImage.src = button.dataset.full;
  lightboxImage.alt = image?.alt || "";
  if (lightboxImage.complete && lightboxImage.naturalWidth > 0) finish();
  lightboxIndex.textContent =
    `${String(lightboxPosition + 1).padStart(2, "0")} / ${String(galleryButtons.length).padStart(2, "0")}`;
  lightboxName.textContent = photoTitle(button);
  const neighbor = galleryButtons[(lightboxPosition + 1) % galleryButtons.length];
  if (neighbor?.dataset.full) {
    const preload = new Image();
    preload.src = neighbor.dataset.full;
  }
}

function openLightbox(button) {
  window.clearTimeout(lightboxTimer);
  clearGalleryAutoplay();
  lightboxTrigger = button;
  lightboxPosition = Math.max(0, galleryButtons.indexOf(button));
  lightbox.hidden = false;
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => lightbox.classList.add("is-open"));
  showLightboxPhoto(lightboxPosition);
  lightboxClose.focus();
}

galleryButtons.forEach((button) => {
  button.addEventListener("click", () => openLightbox(button));
});

function closeLightbox() {
  window.clearTimeout(lightboxTimer);
  lightboxLoadSeq += 1;
  lightboxImage.onload = null;
  lightboxImage.onerror = null;
  lightbox.classList.remove("is-open");
  document.body.style.overflow = "";
  lightboxTimer = window.setTimeout(() => {
    lightbox.hidden = true;
    lightboxImage.removeAttribute("src");
    lightboxImage.classList.remove("is-changing");
    lightboxTrigger?.focus();
    scheduleGalleryAutoplay();
  }, reduceMotion ? 0 : 300);
}

lightboxClose?.addEventListener("click", closeLightbox);
lightboxPrev?.addEventListener("click", () => showLightboxPhoto(lightboxPosition - 1));
lightboxNext?.addEventListener("click", () => showLightboxPhoto(lightboxPosition + 1));
lightbox?.addEventListener("click", (event) => {
  if (event.target === lightbox) closeLightbox();
});
lightbox?.addEventListener("pointerdown", (event) => {
  lightboxTouchX = event.clientX;
});
lightbox?.addEventListener("pointerup", (event) => {
  if (lightboxTouchX == null) return;
  const distance = event.clientX - lightboxTouchX;
  lightboxTouchX = null;
  if (Math.abs(distance) < 48) return;
  showLightboxPhoto(lightboxPosition + (distance < 0 ? 1 : -1));
});
document.addEventListener("keydown", (event) => {
  if (lightbox.hidden) return;
  if (event.key === "Escape") closeLightbox();
  if (event.key === "ArrowLeft") showLightboxPhoto(lightboxPosition - 1);
  if (event.key === "ArrowRight") showLightboxPhoto(lightboxPosition + 1);
});

function updateGalleryPlayButton() {
  if (!galleryPlay) return;
  galleryPlay.setAttribute("aria-pressed", String(galleryAutoplayEnabled));
  if (currentLang === "en") {
    galleryPlay.setAttribute(
      "aria-label",
      galleryAutoplayEnabled ? "Pause autoplay" : "Start autoplay",
    );
    galleryPlayIcon.textContent = galleryAutoplayEnabled ? "Ⅱ" : "▶";
    galleryPlayLabel.textContent = galleryAutoplayEnabled ? "Pause" : "Autoplay";
    if (galleryStatus) {
      galleryStatus.textContent = galleryAutoplayEnabled
        ? "Autoplay · 4s"
        : "Autoplay paused";
    }
  } else {
    galleryPlay.setAttribute(
      "aria-label",
      galleryAutoplayEnabled ? "暂停自动播放" : "开始自动播放",
    );
    galleryPlayIcon.textContent = galleryAutoplayEnabled ? "Ⅱ" : "▶";
    galleryPlayLabel.textContent = galleryAutoplayEnabled ? "暂停播放" : "自动播放";
    if (galleryStatus) {
      galleryStatus.textContent = galleryAutoplayEnabled
        ? "自动播放中 · 4 秒"
        : "自动播放已暂停";
    }
  }
}

function clearGalleryAutoplay() {
  window.clearTimeout(galleryAutoplayTimer);
  galleryAutoplayTimer = 0;
}

function scheduleGalleryAutoplay(delay = GALLERY_AUTOPLAY_DELAY) {
  clearGalleryAutoplay();
  if (!galleryAutoplayEnabled || !galleryInView || !lightbox?.hidden || document.hidden) return;
  galleryAutoplayTimer = window.setTimeout(() => {
    if (!galleryAutoplayEnabled || !galleryInView || !lightbox?.hidden || document.hidden) return;
    updateGalleryPosition(galleryPositionIndex + 1, reduceMotion ? "auto" : "smooth");
    scheduleGalleryAutoplay();
  }, delay);
}

function setGalleryAutoplay(enabled, delay = GALLERY_AUTOPLAY_DELAY) {
  galleryAutoplayEnabled = enabled;
  updateGalleryPlayButton();
  if (enabled) scheduleGalleryAutoplay(delay);
  else clearGalleryAutoplay();
}

function updateGalleryPosition(index = galleryPositionIndex, behavior = "auto") {
  if (!galleryGrid || !gallerySlides.length) return;
  galleryPositionIndex =
    ((index % gallerySlides.length) + gallerySlides.length) % gallerySlides.length;
  const first = gallerySlides[0];
  const target = gallerySlides[galleryPositionIndex];
  if (behavior !== "none") {
    galleryGrid.scrollTo({
      left: Math.max(0, target.offsetLeft - first.offsetLeft),
      behavior,
    });
  }
  if (galleryPosition) {
    galleryPosition.textContent =
      `${String(galleryPositionIndex + 1).padStart(2, "0")} / ${String(gallerySlides.length).padStart(2, "0")}`;
  }
  if (galleryProgress) {
    galleryProgress.style.width = `${((galleryPositionIndex + 1) / gallerySlides.length) * 100}%`;
  }
  if (galleryPrev) galleryPrev.disabled = gallerySlides.length <= 1;
  if (galleryNext) galleryNext.disabled = gallerySlides.length <= 1;
}

galleryPrev?.addEventListener("click", () => {
  updateGalleryPosition(galleryPositionIndex - 1, "smooth");
  scheduleGalleryAutoplay();
});
galleryNext?.addEventListener("click", () => {
  updateGalleryPosition(galleryPositionIndex + 1, "smooth");
  scheduleGalleryAutoplay();
});
galleryPlay?.addEventListener("click", () => {
  setGalleryAutoplay(!galleryAutoplayEnabled);
});
galleryLayout?.addEventListener("focusin", clearGalleryAutoplay);
galleryLayout?.addEventListener("focusout", () => scheduleGalleryAutoplay(2_000));
galleryGrid?.addEventListener("pointerdown", clearGalleryAutoplay);
galleryGrid?.addEventListener("pointerup", () => scheduleGalleryAutoplay(2_500));
galleryGrid?.addEventListener("pointercancel", () => scheduleGalleryAutoplay(2_500));
galleryGrid?.addEventListener("scroll", () => {
  if (!gallerySlides.length || galleryScrollFrame) return;
  galleryScrollFrame = window.requestAnimationFrame(() => {
    galleryScrollFrame = 0;
    const baseLeft = gallerySlides[0].offsetLeft;
    const scrollLeft = galleryGrid.scrollLeft;
    let nextIndex = 0;
    let nearest = Number.POSITIVE_INFINITY;
    gallerySlides.forEach((slide, index) => {
      const distance = Math.abs(slide.offsetLeft - baseLeft - scrollLeft);
      if (distance < nearest) {
        nearest = distance;
        nextIndex = index;
      }
    });
    if (nextIndex !== galleryPositionIndex) updateGalleryPosition(nextIndex, "none");
  });
}, { passive: true });
window.addEventListener("resize", () => updateGalleryPosition(galleryPositionIndex, "none"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearGalleryAutoplay();
  else scheduleGalleryAutoplay();
});
if (galleryLayout && "IntersectionObserver" in window) {
  const galleryObserver = new IntersectionObserver((entries) => {
    galleryInView = entries.some((entry) => entry.isIntersecting);
    if (galleryInView) scheduleGalleryAutoplay();
    else clearGalleryAutoplay();
  }, { threshold: 0.32 });
  galleryObserver.observe(galleryLayout);
} else {
  galleryInView = true;
}
updateGalleryPosition(0, "none");
updateGalleryPlayButton();
if (galleryAutoplayEnabled) scheduleGalleryAutoplay();

const statViews = document.querySelector("#stat-views");
const statVisitors = document.querySelector("#stat-visitors");
const statCities = document.querySelector("#stat-cities");
const statUpdated = document.querySelector("#stat-updated");
const visitorMapPoints = document.querySelector("#visitor-map-points");
const visitorMapEmpty = document.querySelector("#visitor-map-empty");
const visitorPlaces = document.querySelector("#visitor-places");
const consentBanner = document.querySelector("#privacy-sheet");
const consentStatus = document.querySelector("#privacy-status");
const consentClose = document.querySelector("#privacy-close");
const consentAccept = document.querySelector("#privacy-accept");
const consentEssential = document.querySelector("#privacy-essential");
const consentSettings = document.querySelector("#privacy-settings");
const numberFormat = new Intl.NumberFormat("zh-CN");
let visitReported = false;
let consentTimer = 0;
let showAllPlaces = false;
let lastRenderedLocations = [];
let lastStatsData = null;
const DEFAULT_VISIBLE_PLACES = 20;

function readConsent() {
  const match = document.cookie.match(/(?:^|;\s*)zhaoye_consent=(accepted|essential)(?:;|$)/);
  if (match) return match[1];
  try {
    const stored = localStorage.getItem("zhaoye_consent");
    return stored === "accepted" || stored === "essential" ? stored : "";
  } catch {
    return "";
  }
}

function setConsent(value) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `zhaoye_consent=${value}; Max-Age=15552000; Path=/; SameSite=Lax${secure}`;
  try {
    localStorage.setItem("zhaoye_consent", value);
  } catch {
    // The cookie remains the source of truth if storage is unavailable.
  }
  hideConsent();
}

function updateConsentStatusLabel() {
  if (!consentStatus) return;
  const current = readConsent();
  if (currentLang === "en") {
    if (current === "accepted") consentStatus.textContent = "Current: Analytics enabled";
    else if (current === "essential") consentStatus.textContent = "Current: Essential only";
    else consentStatus.textContent = "";
  } else {
    if (current === "accepted") consentStatus.textContent = "当前：已同意匿名统计";
    else if (current === "essential") consentStatus.textContent = "当前：仅必要功能";
    else consentStatus.textContent = "";
  }
}

function showConsent() {
  if (!consentBanner) return;
  window.clearTimeout(consentTimer);
  updateConsentStatusLabel();
  consentBanner.hidden = false;
  void consentBanner.offsetWidth;
  consentBanner.classList.add("is-visible");
}

function hideConsent(immediate = false) {
  if (!consentBanner) return;
  window.clearTimeout(consentTimer);
  consentBanner.classList.remove("is-visible");
  if (immediate || reduceMotion) {
    consentBanner.hidden = true;
    return;
  }
  consentTimer = window.setTimeout(() => {
    consentBanner.hidden = true;
  }, 280);
}

function recentLabel(value) {
  if (!value) return "—";
  const date = new Date(`${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return "—";
  if (currentLang === "en") {
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function localizedPlaceName(place) {
  if (currentLang !== "en") {
    return place.country && place.country !== place.location
      ? `${place.location} ${place.country}`
      : place.location;
  }
  const city = EN_CITY_NAMES[place.location] || place.location;
  const code = String(place.country_code || "").toUpperCase();
  const country = EN_COUNTRY_BY_CODE[code] || place.country;
  if (!country || country.toLowerCase() === city.toLowerCase()) return city;
  if (code === "HK" || code === "MO") return country;
  return `${city}, ${country}`;
}

function canonicalCountry(place) {
  const code = String(place.country_code || "").trim().toUpperCase();
  const country = String(place.country || "").trim();
  if (code === "TW" || ["台湾", "台灣", "Taiwan", "Taiwan, China"].includes(country)) {
    return "中国台湾";
  }
  if (code === "HK" || ["香港", "Hong Kong", "Hong Kong, China"].includes(country)) {
    return "中国香港";
  }
  if (code === "MO" || ["澳门", "澳門", "Macao", "Macau", "Macao, China"].includes(country)) {
    return "中国澳门";
  }
  return country;
}

function mergeLocations(rawLocations) {
  const merged = new Map();
  for (const place of rawLocations) {
    const location = String(place.location || "").trim();
    if (!location) continue;
    const country = canonicalCountry(place);
    const key = `${location}\u0000${country}`;
    const visits = Number(place.visits || 0);
    const visitors = Number(place.visitors || 0);
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    const current = merged.get(key);
    if (!current) {
      merged.set(key, {
        ...place,
        location,
        country,
        country_code: String(place.country_code || "").toUpperCase(),
        visits,
        visitors,
        lat,
        lon,
      });
      continue;
    }
    const prevWeight = Math.max(1, current.visits);
    const addWeight = Math.max(1, visits);
    current.visits += visits;
    current.visitors += visitors;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      if (Number.isFinite(current.lat) && Number.isFinite(current.lon)) {
        const totalWeight = prevWeight + addWeight;
        current.lat = (current.lat * prevWeight + lat * addWeight) / totalWeight;
        current.lon = (current.lon * prevWeight + lon * addWeight) / totalWeight;
      } else {
        current.lat = lat;
        current.lon = lon;
      }
    }
  }
  return [...merged.values()].sort((a, b) =>
    b.visits - a.visits || b.visitors - a.visitors);
}

function renderPlaceTags(locations) {
  visitorPlaces.replaceChildren();
  const visible = showAllPlaces ? locations : locations.slice(0, DEFAULT_VISIBLE_PLACES);
  for (const [index, place] of visible.entries()) {
    const placeName = localizedPlaceName(place);
    const tag = document.createElement("span");
    const name = document.createElement("span");
    const count = document.createElement("b");
    name.textContent = placeName;
    count.textContent = currentLang === "en" ? `${place.visits}` : `${place.visits} 次`;
    tag.style.animationDelay = `${Math.min(index, 12) * 32}ms`;
    tag.append(name, count);
    visitorPlaces.appendChild(tag);
  }
  if (locations.length > DEFAULT_VISIBLE_PLACES) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "places-toggle";
    if (currentLang === "en") {
      toggle.textContent = showAllPlaces
        ? "Show fewer"
        : `Show all ${locations.length} places`;
    } else {
      toggle.textContent = showAllPlaces
        ? "收起部分地区"
        : `展开全部 ${locations.length} 个地区`;
    }
    toggle.addEventListener("click", () => {
      showAllPlaces = !showAllPlaces;
      renderPlaceTags(lastRenderedLocations);
    });
    visitorPlaces.appendChild(toggle);
  }
  if (!visitorPlaces.children.length) {
    const empty = document.createElement("span");
    empty.className = "place-empty";
    empty.textContent = currentLang === "en" ? EN_STRINGS.places_empty : "等待第一位访客";
    visitorPlaces.appendChild(empty);
  }
}

function renderStats(data) {
  lastStatsData = data;
  if (
    typeof data.github_stars === "number" &&
    Number.isFinite(data.github_stars) &&
    data.github_stars >= 0
  ) {
    liveStars = true;
    cachedStars = data.github_stars;
    showStars(cachedStars, true);
  }
  const formatter = new Intl.NumberFormat(currentLang === "en" ? "en-US" : "zh-CN");
  statViews.textContent = formatter.format(data.views || 0);
  statVisitors.textContent = formatter.format(data.visitors || 0);
  statCities.textContent = formatter.format(data.cities || 0);
  statUpdated.textContent = recentLabel(data.updated_at);

  const locations = mergeLocations(Array.isArray(data.locations) ? data.locations : []);
  const maximum = Math.max(1, ...locations.map((place) => place.visits || 0));
  visitorMapPoints.replaceChildren();
  visitorMapEmpty.hidden = locations.length > 0;

  const drawableLocations = [];
  for (const [index, place] of locations.entries()) {
    if (!Number.isFinite(place.lon) || !Number.isFinite(place.lat)) continue;
    drawableLocations.push(place);
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = "map-point";
    marker.style.left = `${((place.lon + 180) / 360) * 100}%`;
    marker.style.top = `${((90 - place.lat) / 180) * 100}%`;
    marker.style.setProperty("--size", `${Math.round(10 + Math.sqrt(place.visits / maximum) * 20)}px`);
    marker.style.setProperty("--marker-delay", `${Math.min(index, 12) * 35}ms`);
    const placeName = localizedPlaceName(place);
    marker.title = currentLang === "en"
      ? `${placeName} · ${place.visitors} ${place.visitors === 1 ? "visitor" : "visitors"} · ${place.visits} ${place.visits === 1 ? "visit" : "visits"}`
      : `${placeName} · ${place.visitors} 位访客 · ${place.visits} 次访问`;
    marker.setAttribute("aria-label", marker.title);
    visitorMapPoints.appendChild(marker);
  }

  lastRenderedLocations = drawableLocations;
  renderPlaceTags(drawableLocations);
}

let lastStatsRefreshAt = 0;

async function refreshStats() {
  lastStatsRefreshAt = Date.now();
  try {
    const response = await fetch("/api/zhaoye/stats", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (response.ok) {
      renderStats(await response.json());
    }
  } catch {
    // Analytics is non-essential and must never interrupt the page.
  } finally {
    if (!liveStars) fetchGithubStarsFallback();
  }
}

async function reportVisit() {
  if (visitReported || readConsent() !== "accepted") return;
  visitReported = true;
  try {
    const response = await fetch("/api/zhaoye/visit", {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (response.ok) {
      const data = await response.json();
      if (data.ok) renderStats(data);
    }
  } catch {
    // Counting a visit is optional; the static site remains fully functional.
  }
}

const initialConsent = readConsent();
if (initialConsent) {
  hideConsent(true);
  if (initialConsent === "accepted") reportVisit();
} else {
  consentTimer = window.setTimeout(showConsent, reduceMotion ? 0 : 900);
}

consentAccept?.addEventListener("click", () => {
  setConsent("accepted");
  reportVisit();
});
consentEssential?.addEventListener("click", () => {
  setConsent("essential");
});
consentClose?.addEventListener("click", () => {
  hideConsent();
});
consentSettings?.addEventListener("click", () => {
  showConsent();
  consentClose?.focus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && consentBanner && !consentBanner.hidden) {
    hideConsent();
  }
});

function applyLanguage(lang, persist = true) {
  currentLang = lang === "en" ? "en" : "zh";
  document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN";
  document.title = currentLang === "en" ? EN_STRINGS.page_title : zhDefaults.title;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    metaDesc.setAttribute(
      "content",
      currentLang === "en" ? EN_STRINGS.page_description : zhDefaults.description,
    );
  }
  zhDefaults.text.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal;
  });
  zhDefaults.html.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-html");
    el.innerHTML = currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal;
  });
  zhDefaults.alt.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-alt");
    el.setAttribute("alt", currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal);
  });
  zhDefaults.aria.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-aria");
    el.setAttribute("aria-label", currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal);
  });
  if (langCode) langCode.textContent = currentLang === "en" ? "中文" : "EN";
  if (langToggle) {
    langToggle.setAttribute(
      "aria-label",
      currentLang === "en" ? "切换为中文" : "Switch to English",
    );
  }
  if (persist) {
    try {
      localStorage.setItem("zhaoye_lang", currentLang);
    } catch {
      // Storage may be disabled in private browsing.
    }
  }
  showStars(cachedStars, liveStars);
  updateGalleryPlayButton();
  updateConsentStatusLabel();
  loadChangelog(currentLang);
  if (lastStatsData) renderStats(lastStatsData);
  if (lightbox && !lightbox.hidden && galleryButtons[lightboxPosition]) {
    lightboxName.textContent = photoTitle(galleryButtons[lightboxPosition]);
  }
}

langToggle?.addEventListener("click", () => {
  applyLanguage(currentLang === "en" ? "zh" : "en");
});

applyLanguage(currentLang, false);

refreshStats();
window.setInterval(() => {
  if (!document.hidden) function applyLanguage(lang, persist = true) {
  currentLang = lang === "en" ? "en" : "zh";
  document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN";
  document.title = currentLang === "en" ? EN_STRINGS.page_title : zhDefaults.title;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    metaDesc.setAttribute(
      "content",
      currentLang === "en" ? EN_STRINGS.page_description : zhDefaults.description,
    );
  }
  zhDefaults.text.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal;
  });
  zhDefaults.html.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-html");
    el.innerHTML = currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal;
  });
  zhDefaults.alt.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-alt");
    el.setAttribute("alt", currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal);
  });
  zhDefaults.aria.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-aria");
    el.setAttribute("aria-label", currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal);
  });
  if (langCode) langCode.textContent = currentLang === "en" ? "中文" : "EN";
  if (langToggle) {
    langToggle.setAttribute(
      "aria-label",
      currentLang === "en" ? "切换为中文" : "Switch to English",
    );
  }
  if (persist) {
    try {
      localStorage.setItem("zhaoye_lang", currentLang);
    } catch {
      // Storage may be disabled in private browsing.
    }
  }
  showStars(cachedStars, liveStars);
  updateGalleryPlayButton();
  updateConsentStatusLabel();
  loadChangelog(currentLang);
  if (lastStatsData) renderStats(lastStatsData);
  if (lightbox && !lightbox.hidden && galleryButtons[lightboxPosition]) {
    lightboxName.textContent = photoTitle(galleryButtons[lightboxPosition]);
  }
}

langToggle?.addEventListener("click", () => {
  applyLanguage(currentLang === "en" ? "zh" : "en");
});

applyLanguage(currentLang, false);

refreshStats();
}, 60_000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now() - lastStatsRefreshAt >= 60_000) {
    function applyLanguage(lang, persist = true) {
  currentLang = lang === "en" ? "en" : "zh";
  document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN";
  document.title = currentLang === "en" ? EN_STRINGS.page_title : zhDefaults.title;
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) {
    metaDesc.setAttribute(
      "content",
      currentLang === "en" ? EN_STRINGS.page_description : zhDefaults.description,
    );
  }
  zhDefaults.text.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal;
  });
  zhDefaults.html.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-html");
    el.innerHTML = currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal;
  });
  zhDefaults.alt.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-alt");
    el.setAttribute("alt", currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal);
  });
  zhDefaults.aria.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-aria");
    el.setAttribute("aria-label", currentLang === "en" && EN_STRINGS[key] !== undefined ? EN_STRINGS[key] : zhVal);
  });
  if (langCode) langCode.textContent = currentLang === "en" ? "中文" : "EN";
  if (langToggle) {
    langToggle.setAttribute(
      "aria-label",
      currentLang === "en" ? "切换为中文" : "Switch to English",
    );
  }
  if (persist) {
    try {
      localStorage.setItem("zhaoye_lang", currentLang);
    } catch {
      // Storage may be disabled in private browsing.
    }
  }
  showStars(cachedStars, liveStars);
  updateGalleryPlayButton();
  updateConsentStatusLabel();
  loadChangelog(currentLang);
  if (lastStatsData) renderStats(lastStatsData);
  if (lightbox && !lightbox.hidden && galleryButtons[lightboxPosition]) {
    lightboxName.textContent = photoTitle(galleryButtons[lightboxPosition]);
  }
}

langToggle?.addEventListener("click", () => {
  applyLanguage(currentLang === "en" ? "zh" : "en");
});

applyLanguage(currentLang, false);

refreshStats();
  }
});
