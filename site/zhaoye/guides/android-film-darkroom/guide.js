const guideShots = [...document.querySelectorAll(".guide-screen[data-full]")];
const guideLightbox = document.querySelector("#photo-lightbox");
const guideLightboxImage = document.querySelector("#lightbox-image");
const guideLightboxClose = document.querySelector(".lightbox-close");
const guideLightboxPrev = document.querySelector(".lightbox-prev");
const guideLightboxNext = document.querySelector(".lightbox-next");
const guideLightboxIndex = document.querySelector("#lightbox-index");
const guideLightboxName = document.querySelector("#lightbox-name");
const guideNav = document.querySelector(".nav");
const guideVersion = document.querySelector("#guide-version");
const guideReduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let guideShotIndex = 0;
let guideTrigger = null;
let guideCloseTimer = 0;
let guideLoadSeq = 0;
let guideTouchX = null;

if (guideVersion) {
  fetch("../../update.json", { cache: "no-store" })
    .then((response) => response.ok ? response.json() : Promise.reject())
    .then((data) => {
      if (data.version) guideVersion.textContent = String(data.version);
    })
    .catch(() => {});
}

function guideShotTitle(button) {
  return button.querySelector(":scope > span:not(.guide-screen-media) b")?.textContent
    ? button.querySelector(":scope > span:not(.guide-screen-media)").textContent.replace(/^\s*\d+\s*/, "").trim()
    : button.getAttribute("aria-label") || "照夜使用说明";
}

function showGuideShot(position) {
  if (!guideShots.length) return;
  guideShotIndex = (position + guideShots.length) % guideShots.length;
  const button = guideShots[guideShotIndex];
  const image = button.querySelector("img");
  const seq = ++guideLoadSeq;
  const finish = () => {
    if (seq !== guideLoadSeq) return;
    requestAnimationFrame(() => {
      if (seq === guideLoadSeq) guideLightboxImage.classList.remove("is-changing");
    });
  };
  guideLightboxImage.classList.add("is-changing");
  guideLightboxImage.onload = finish;
  guideLightboxImage.onerror = finish;
  guideLightboxImage.src = button.dataset.full;
  guideLightboxImage.alt = image?.alt || "";
  if (guideLightboxImage.complete && guideLightboxImage.naturalWidth > 0) finish();
  guideLightboxIndex.textContent =
    `${String(guideShotIndex + 1).padStart(2, "0")} / ${String(guideShots.length).padStart(2, "0")}`;
  guideLightboxName.textContent = guideShotTitle(button);
}

function openGuideShot(button) {
  window.clearTimeout(guideCloseTimer);
  guideTrigger = button;
  guideShotIndex = Math.max(0, guideShots.indexOf(button));
  guideLightbox.hidden = false;
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => guideLightbox.classList.add("is-open"));
  showGuideShot(guideShotIndex);
  guideLightboxClose.focus();
}

function closeGuideShot() {
  window.clearTimeout(guideCloseTimer);
  guideLoadSeq += 1;
  guideLightboxImage.onload = null;
  guideLightboxImage.onerror = null;
  guideLightbox.classList.remove("is-open");
  document.body.style.overflow = "";
  guideCloseTimer = window.setTimeout(() => {
    guideLightbox.hidden = true;
    guideLightboxImage.removeAttribute("src");
    guideLightboxImage.classList.remove("is-changing");
    guideTrigger?.focus();
  }, guideReduceMotion ? 0 : 280);
}

guideShots.forEach((button) => {
  button.addEventListener("click", () => openGuideShot(button));
});

guideLightboxClose?.addEventListener("click", closeGuideShot);
guideLightboxPrev?.addEventListener("click", () => showGuideShot(guideShotIndex - 1));
guideLightboxNext?.addEventListener("click", () => showGuideShot(guideShotIndex + 1));
guideLightbox?.addEventListener("click", (event) => {
  if (event.target === guideLightbox) closeGuideShot();
});
guideLightbox?.addEventListener("pointerdown", (event) => {
  guideTouchX = event.clientX;
});
guideLightbox?.addEventListener("pointerup", (event) => {
  if (guideTouchX == null) return;
  const distance = event.clientX - guideTouchX;
  guideTouchX = null;
  if (Math.abs(distance) < 48) return;
  showGuideShot(guideShotIndex + (distance < 0 ? 1 : -1));
});
document.addEventListener("keydown", (event) => {
  if (guideLightbox.hidden) return;
  if (event.key === "Escape") closeGuideShot();
  if (event.key === "ArrowLeft") showGuideShot(guideShotIndex - 1);
  if (event.key === "ArrowRight") showGuideShot(guideShotIndex + 1);
});

const guideTocLinks = [...document.querySelectorAll(".guide-toc a[href^='#']")];
let guideScrollFrame = 0;

function updateGuideNav() {
  guideScrollFrame = 0;
  guideNav?.classList.toggle("is-scrolled", window.scrollY > 12);
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  const progress = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
  document.documentElement.style.setProperty("--guide-progress", progress.toFixed(4));
}

function requestGuideNavUpdate() {
  if (guideScrollFrame) return;
  guideScrollFrame = requestAnimationFrame(updateGuideNav);
}

window.addEventListener("scroll", requestGuideNavUpdate, { passive: true });
window.addEventListener("resize", requestGuideNavUpdate);
updateGuideNav();

if (guideTocLinks.length && "IntersectionObserver" in window) {
  const guideSections = guideTocLinks
    .map((link) => document.querySelector(link.getAttribute("href")))
    .filter(Boolean);
  const tocObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const link of guideTocLinks) {
        link.classList.toggle("is-active", link.getAttribute("href") === `#${entry.target.id}`);
      }
    }
  }, { rootMargin: "-22% 0px -62% 0px", threshold: 0 });
  guideSections.forEach((section) => tocObserver.observe(section));
}

const GUIDE_EN = {
  page_title: "Android Film Darkroom App｜On-Device RAW & Film Edges - ZHAOYE",
  g_back: "← Home",
  g_back_aria: "Back to Zhaoye home",
  g_brand_aria: "Zhaoye Home",
  g_brand: "ZHAOYE <b>照夜</b>",
  g_nav_gallery: "Gallery",
  g_nav_changes: "Changelog",
  g_nav_download: "Download",
  g_hero_title: "An Android Film Darkroom:<br>From RAW to Film-Edge Prints",
  g_hero_lede: "Zhaoye doesn't stamp a preset on your photo. It runs spectral film response, negative development, print paper curves, and film-edge scans right on your Android device.",
  g_qs_title: "Four steps to your first print",
  g_qs_sub: "Originals are read-only. Every adjustment and film edge applies only to the exported print.",
  g_s1_aria: "Enlarge: Open a photo or RAW",
  g_s1_t1: "Import from Gallery",
  g_s1_t2: "Or pick a RAW file",
  g_s1_title: "<b>01</b> Open Photo or RAW",
  g_s1_desc: "Tap Open to choose a JPEG/HEIF from your gallery, or browse files for camera RAW.",
  g_s2_aria: "Enlarge: Pick film stock & paper",
  g_s2_t1: "Switch to Film",
  g_s2_t2: "Choose stock & paper",
  g_s2_title: "<b>02</b> Pick Film & Paper",
  g_s2_desc: "Select film stock and paper in the Film tab. Paired paper and edge markings update automatically.",
  g_s3_aria: "Enlarge: Configure gate & film edge",
  g_s3_t1: "Switch to Edge",
  g_s3_t2: "Pick format & gate",
  g_s3_title: "<b>03</b> Frame & Film Edge",
  g_s3_desc: "Choose format, film gate, and sprockets. Preview updates live while edge text and dates stay crisp on top.",
  g_s4_aria: "Enlarge: Refine texture & export",
  g_s4_t1: "Switch to Texture",
  g_s4_t2: "Adjust grain",
  g_s4_t3: "Adjust halation",
  g_s4_title: "<b>04</b> Texture & Export",
  g_s4_desc: "Fine-tune exposure, grain, and halation in Light & Texture, then choose an export size to save.",
  g_h_diff: "How is a film darkroom different from ordinary filters?",
  g_p_diff: "Ordinary filters tweak colors on a finished RGB image. Zhaoye takes linear spectral input from RAW, models emulsion layers and negative development, then prints through paper response curves. Exposure, stock, and paper interact across highlights, shadows, grain, and color rather than relying on a single LUT.",
  g_fig_cap: "Jiuzhaigou sample developed with Zhaoye",
  g_h_fmt: "Which photo formats are supported?",
  g_p_fmt1: "Zhaoye supports JPEG, PNG, HEIF, and camera RAW files decoded by LibRaw—including Sony ARW, Nikon NEF, Canon CR2/CR3, DNG, Fujifilm RAF, Olympus ORF, and Panasonic RW2. RAWs can be exported at full source dimensions, and standard photos share the exact same film & paper pipeline.",
  g_p_fmt2: "Export tiers include 3200, 4800, 6400, and full RAW source size. High-megapixel exports automatically use overlapped tiling based on GPU memory, preserving full resolution and authentic gate proportions even with film edges enabled.",
  g_h_wf: "End-to-end darkroom workflow on Android",
  g_wf_1: "Import JPEG, HEIF, or camera RAW from your gallery or file picker.",
  g_wf_2: "Choose film stock, print paper, exposure, and color filtration.",
  g_wf_3: "Preview changes live; press-and-hold or drag the split line to compare with the original.",
  g_wf_4: "Pick format, film gate, edge lettering, date imprint, and scan texture.",
  g_wf_5: "Choose your target long-edge size and save to gallery or share.",
  g_h_dev: "Which Android phones are supported?",
  g_p_dev: "Requires Android 8.0+, arm64-v8a, and Vulkan 1.1. All spectral compute runs locally on your GPU—photos are never uploaded. Snapdragon 8-series devices handle smooth live previews; older GPUs get tailored preview hints.",
  g_h_faq: "FAQ",
  g_faq_q1: "Does Zhaoye require an internet connection?",
  g_faq_a1: "No. Developing, previewing, and exporting all run 100% on-device. Internet is only used to check for app updates.",
  g_faq_q2: "Can I edit camera RAW directly on my phone?",
  g_faq_a2: "Yes. Zhaoye decodes camera RAW via statically linked LibRaw and runs full spectral development and high-res export locally.",
  g_faq_q3: "Can it generate authentic film edges?",
  g_faq_a3: "Yes. Film edges follow your selected format, film gate, and stock, keeping lettering and date imprints sharp above the print.",
  g_cta_dl: "Download Zhaoye",
  g_cta_gal: "View All Samples",
  g_aside_eyebrow: "QUICK FACTS",
  g_dt_platform: "Platform",
  g_dt_arch: "ABI",
  g_dt_gpu: "Graphics API",
  g_dt_mode: "Processing",
  g_dd_mode: "100% On-Device",
  g_dt_ver: "Latest Version",
  g_gh_link: "View GitHub Releases ↗",
  g_toc_aria: "Guide table of contents",
  g_toc_title: "CONTENTS",
  g_toc_1: "Quick Start",
  g_toc_2: "Darkroom vs. Filters",
  g_toc_3: "Supported Formats",
  g_toc_4: "Full Workflow",
  g_toc_5: "Device Requirements",
  g_toc_6: "FAQ",
  g_footer_back: "Back to Home",
  g_lb_aria: "Guide screenshot viewer",
  g_lb_close: "Close",
  g_lb_prev: "Previous screenshot",
  g_lb_next: "Next screenshot",
};

const guideLangToggle = document.querySelector("#lang-toggle");
const guideLangCode = document.querySelector("#lang-code");
const guideZhDefaults = {
  title: document.title,
  text: new Map(),
  html: new Map(),
  aria: new Map(),
};
document.querySelectorAll("[data-i18n]").forEach((el) => guideZhDefaults.text.set(el, el.textContent));
document.querySelectorAll("[data-i18n-html]").forEach((el) => guideZhDefaults.html.set(el, el.innerHTML));
document.querySelectorAll("[data-i18n-aria]").forEach((el) => guideZhDefaults.aria.set(el, el.getAttribute("aria-label") || ""));

function readGuideLang() {
  const param = new URLSearchParams(window.location.search).get("lang");
  if (param === "en" || param === "zh") return param;
  try {
    const stored = localStorage.getItem("zhaoye_lang");
    if (stored === "en" || stored === "zh") return stored;
  } catch {
    // Ignore storage errors.
  }
  return "zh";
}

let guideLang = readGuideLang();

function applyGuideLanguage(lang, persist = true) {
  guideLang = lang === "en" ? "en" : "zh";
  document.documentElement.lang = guideLang === "en" ? "en" : "zh-CN";
  document.title = guideLang === "en" ? GUIDE_EN.page_title : guideZhDefaults.title;
  guideZhDefaults.text.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = guideLang === "en" && GUIDE_EN[key] !== undefined ? GUIDE_EN[key] : zhVal;
  });
  guideZhDefaults.html.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-html");
    el.innerHTML = guideLang === "en" && GUIDE_EN[key] !== undefined ? GUIDE_EN[key] : zhVal;
  });
  guideZhDefaults.aria.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-aria");
    el.setAttribute("aria-label", guideLang === "en" && GUIDE_EN[key] !== undefined ? GUIDE_EN[key] : zhVal);
  });
  if (guideLangCode) guideLangCode.textContent = guideLang === "en" ? "中文" : "EN";
  if (guideLangToggle) {
    guideLangToggle.setAttribute("aria-label", guideLang === "en" ? "切换为中文" : "Switch to English");
  }
  if (persist) {
    try {
      localStorage.setItem("zhaoye_lang", guideLang);
    } catch {
      // Ignore storage errors.
    }
  }
  if (guideLightbox && !guideLightbox.hidden && guideShots[guideShotIndex]) {
    guideLightboxName.textContent = guideShotTitle(guideShots[guideShotIndex]);
  }
}

guideLangToggle?.addEventListener("click", () => {
  applyGuideLanguage(guideLang === "en" ? "zh" : "en");
});

applyGuideLanguage(guideLang, false);
