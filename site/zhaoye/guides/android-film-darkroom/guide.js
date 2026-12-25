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
guideLightbox?.addEventListener("pointercancel", () => {
  guideTouchX = null;
});
guideLightbox?.addEventListener("pointerup", (event) => {
  if (guideTouchX == null) return;
  const distance = event.clientX - guideTouchX;
  guideTouchX = null;
  if (Math.abs(distance) < 48) return;
  showGuideShot(guideShotIndex + (distance < 0 ? 1 : -1));
});
document.addEventListener("keydown", (event) => {
  if (guideLightbox && !guideLightbox.hidden) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeGuideShot();
      return;
    }
    if (event.key === "ArrowLeft") showGuideShot(guideShotIndex - 1);
    if (event.key === "ArrowRight") showGuideShot(guideShotIndex + 1);
    return;
  }
  if (event.key === "Escape" && guideLangMenu && !guideLangMenu.hidden) {
    event.preventDefault();
    setGuideLangMenuOpen(false);
    guideLangToggle?.focus();
  }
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
  g_s1_alt: "Zhaoye empty state and buttons to pick from gallery or open RAW",
  g_s1_t1: "Import from Gallery",
  g_s1_t2: "Or pick a RAW file",
  g_s1_title: "<b>01</b> Open Photo or RAW",
  g_s1_desc: "Tap Open to choose a JPEG/HEIF from your gallery, or browse files for camera RAW.",
  g_s2_aria: "Enlarge: Pick film stock & paper",
  g_s2_alt: "Zhaoye film stock and print paper selection interface",
  g_s2_t1: "Switch to Film",
  g_s2_t2: "Choose stock & paper",
  g_s2_title: "<b>02</b> Pick Film & Paper",
  g_s2_desc: "Select film stock and paper in the Film tab. Paired paper and edge markings update automatically.",
  g_s3_aria: "Enlarge: Configure gate & film edge",
  g_s3_alt: "Zhaoye format and film gate settings interface",
  g_s3_t1: "Switch to Edge",
  g_s3_t2: "Pick format & gate",
  g_s3_title: "<b>03</b> Frame & Film Edge",
  g_s3_desc: "Choose format, film gate, and sprockets. Preview updates live while edge text and dates stay crisp on top.",
  g_s4_aria: "Enlarge: Refine texture & export",
  g_s4_alt: "Zhaoye grain and halation sliders interface",
  g_s4_t1: "Switch to Texture",
  g_s4_t2: "Adjust grain",
  g_s4_t3: "Adjust halation",
  g_s4_title: "<b>04</b> Texture & Export",
  g_s4_desc: "Fine-tune exposure, grain, and halation in Light & Texture, then choose an export size to save.",
  g_h_diff: "How is a film darkroom different from ordinary filters?",
  g_p_diff: "Ordinary filters tweak colors on a finished RGB image. Zhaoye takes linear spectral input from RAW, models emulsion layers and negative development, then prints through paper response curves. Exposure, stock, and paper interact across highlights, shadows, grain, and color rather than relying on a single LUT.",
  g_fig_alt: "Emerald lake in Jiuzhaigou developed with Zhaoye",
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

const GUIDE_JA = {
  page_title: "Android フィルム暗室アプリ｜スマホ RAW 現像とフィルムエッジ - 照夜",
  g_back: "← 公式サイトへ",
  g_back_aria: "照夜公式サイトへ戻る",
  g_brand_aria: "照夜ホーム",
  g_brand: "照夜 <b>ZHAOYE</b>",
  g_nav_gallery: "作例",
  g_nav_changes: "更新履歴",
  g_nav_download: "ダウンロード",
  g_hero_title: "Android の手のひら暗室：<br>RAW からフィルムエッジまで",
  g_hero_lede: "照夜はプリセットを被せるフィルターではありません。分光フィルム応答・ネガ現像・印画紙カーブ・フィルムエッジを Android 端末上でローカル実行します。",
  g_qs_title: "4 ステップで始める最初のプリント",
  g_qs_sub: "元写真は読み取り専用。すべての調整とエッジは書き出し画像のみに反映され、元ファイルを上書きしません。",
  g_s1_aria: "拡大表示：写真または RAW を開く",
  g_s1_alt: "照夜の初期画面とギャラリー選択・RAW 読み込みボタン",
  g_s1_t1: "ギャラリーから選択",
  g_s1_t2: "RAW も読み込み可能",
  g_s1_title: "<b>01</b> 写真または RAW を開く",
  g_s1_desc: "「開く」からギャラリーの JPEG/HEIF を選ぶか、ファイル選択でカメラ RAW を読み込みます。",
  g_s2_aria: "拡大表示：フィルムと印画紙を選ぶ",
  g_s2_alt: "照夜のフィルム銘柄と印画紙選択画面",
  g_s2_t1: "フィルムへ切替",
  g_s2_t2: "フィルムと印画紙を選択",
  g_s2_title: "<b>02</b> フィルムと印画紙を選ぶ",
  g_s2_desc: "「フィルム」タブで銘柄と印画紙を選択。フィルム変更に合わせて推奨印画紙とエッジ印字も自動同期します。",
  g_s3_aria: "拡大表示：フォーマットとエッジ設定",
  g_s3_alt: "照夜のフォーマットとフィルムゲート設定画面",
  g_s3_t1: "エッジへ切替",
  g_s3_t2: "画角とゲートを選択",
  g_s3_title: "<b>03</b> ゲートとエッジを設定",
  g_s3_desc: "フォーマット・フィルムゲート・パーフォレーションを選択。プレビューに即時反映され、印字と日付は常に前面に保たれます。",
  g_s4_aria: "拡大表示：質感調整と書き出し",
  g_s4_alt: "照夜の粒状とハレーション調整画面",
  g_s4_t1: "質感へ切替",
  g_s4_t2: "粒状を調整",
  g_s4_t3: "ハレーションを調整",
  g_s4_title: "<b>04</b> 質感の仕上げと書き出し",
  g_s4_desc: "「光影」「質感」で露出・粒状・ハレーションを微調整し、解像度を選んでギャラリーへ保存します。",
  g_h_diff: "暗室現像と一般的なフィルターの違いは？",
  g_p_diff: "一般的なフィルターは完成済み RGB 画像の色味を直接変えます。照夜は RAW から線形分光入力を受け取り、乳剤応答・ネガ現像を経て印画紙カーブで最終像を結びます。露出・銘柄・印画紙がハイライト・シャドウ・粒状・色再現に相互影響します。",
  g_fig_alt: "照夜アプリで現像した九寨溝のエメラルド色の湖",
  g_fig_cap: "照夜アプリで現像した九寨溝の作例",
  g_h_fmt: "対応している写真形式は？",
  g_p_fmt1: "JPEG・PNG・HEIF に加え、LibRaw が対応する各社カメラ RAW（Sony ARW、Nikon NEF、Canon CR2/CR3、DNG、Fujifilm RAF、Olympus ORF、Panasonic RW2 など）を扱えます。RAW は元画像サイズでローカル現像でき、通常写真も同じフィルム・印画紙パイプラインを通せます。",
  g_p_fmt2: "書き出しは 3200・4800・6400・RAW 原寸の 4 段階。高画素時は GPU メモリに応じてオーバーラップタイル現像へ自動切替し、エッジ有効時でも解像感と正確なゲート比率を保ちます。",
  g_h_wf: "スマホ完結の現像ワークフロー",
  g_wf_1: "ギャラリーまたはファイルピッカーから JPEG・HEIF・カメラ RAW を読み込む。",
  g_wf_2: "フィルム銘柄・印画紙・露出・カラーフィルターを選択する。",
  g_wf_3: "ライブプレビューで確認し、長押しや分割比較で元写真と見比べる。",
  g_wf_4: "フォーマット・ゲート・エッジ印字・日付・スキャン質感を設定する。",
  g_wf_5: "長辺サイズを指定してギャラリーへ保存、または共有する。",
  g_h_dev: "対応している Android 端末は？",
  g_p_dev: "Android 8.0 以上・arm64-v8a・Vulkan 1.1 対応端末が必要です。分光計算はすべて端末 GPU 上で完結し、写真はサーバーへ送信されません。Snapdragon 8 シリーズでは滑らかなライブプレビューが可能で、旧世代 GPU には最適な設定案内が表示されます。",
  g_h_faq: "よくある質問",
  g_faq_q1: "インターネット接続は必要ですか？",
  g_faq_a1: "いいえ。現像・プレビュー・書き出しはすべて端末内で完結します。通信は更新チェック時のみ使用します。",
  g_faq_q2: "カメラの RAW ファイルをそのまま編集できますか？",
  g_faq_a2: "はい。静的リンクした LibRaw で RAW をデコードし、ローカルで分光現像と高画素書き出しを実行します。",
  g_faq_q3: "フィルムエッジや日付印字も付けられますか？",
  g_faq_a3: "はい。選んだ画角・ゲート・フィルム銘柄に合わせて生成され、文字と日付は常に写真の上に鮮明に重なります。",
  g_cta_dl: "照夜をダウンロード",
  g_cta_gal: "作例をすべて見る",
  g_aside_eyebrow: "基本情報",
  g_dt_platform: "対応 OS",
  g_dt_arch: "アーキテクチャ",
  g_dt_gpu: "グラフィックス",
  g_dt_mode: "処理方式",
  g_dd_mode: "端末ローカル完結",
  g_dt_ver: "最新バージョン",
  g_gh_link: "GitHub Release を見る ↗",
  g_toc_aria: "ガイド目次",
  g_toc_title: "目次",
  g_toc_1: "4 ステップ入門",
  g_toc_2: "暗室とフィルターの違い",
  g_toc_3: "対応フォーマット",
  g_toc_4: "現像ワークフロー",
  g_toc_5: "動作環境",
  g_toc_6: "よくある質問",
  g_footer_back: "公式サイトへ戻る",
  g_lb_aria: "ガイド画像ビューア",
  g_lb_close: "閉じる",
  g_lb_prev: "前のスクリーンショット",
  g_lb_next: "次のスクリーンショット",
};

const GUIDE_DICTS = { en: GUIDE_EN, ja: GUIDE_JA };
const GUIDE_BADGE = { zh: "中文", en: "EN", ja: "日本語" };
const guideLangSwitcher = document.querySelector(".lang-switcher");
const guideLangToggle = document.querySelector("#lang-toggle");
const guideLangCode = document.querySelector("#lang-code");
const guideLangMenu = document.querySelector("#lang-menu");
const guideLangOptions = [...document.querySelectorAll("[data-lang-option]")];
const guideZhDefaults = {
  title: document.title,
  text: new Map(),
  html: new Map(),
  alt: new Map(),
  aria: new Map(),
};
document.querySelectorAll("[data-i18n]").forEach((el) => guideZhDefaults.text.set(el, el.textContent));
document.querySelectorAll("[data-i18n-html]").forEach((el) => guideZhDefaults.html.set(el, el.innerHTML));
document.querySelectorAll("[data-i18n-alt]").forEach((el) => guideZhDefaults.alt.set(el, el.getAttribute("alt") || ""));
document.querySelectorAll("[data-i18n-aria]").forEach((el) => guideZhDefaults.aria.set(el, el.getAttribute("aria-label") || ""));

function readGuideLang() {
  const param = new URLSearchParams(window.location.search).get("lang");
  if (param === "en" || param === "zh" || param === "ja") {
    return { lang: param, fromUrl: true };
  }
  try {
    const stored = localStorage.getItem("zhaoye_lang");
    if (stored === "en" || stored === "zh" || stored === "ja") {
      return { lang: stored, fromUrl: false };
    }
  } catch {
    // Ignore storage errors.
  }
  return { lang: "zh", fromUrl: false };
}

const initialGuideLang = readGuideLang();
let guideLang = initialGuideLang.lang;

function setGuideLangMenuOpen(open) {
  if (!guideLangMenu || !guideLangToggle) return;
  guideLangMenu.hidden = !open;
  guideLangToggle.setAttribute("aria-expanded", String(open));
}

function syncGuideLangUrlParam(lang) {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has("lang")) {
      url.searchParams.set("lang", lang);
      window.history.replaceState(null, "", url.toString());
    }
  } catch {
    // Ignore history errors in restricted contexts.
  }
}

function applyGuideLanguage(lang, persist = true, syncUrl = false) {
  guideLang = lang === "en" || lang === "ja" ? lang : "zh";
  const dict = GUIDE_DICTS[guideLang] || null;
  document.documentElement.lang = guideLang === "en" ? "en" : guideLang === "ja" ? "ja" : "zh-CN";
  document.title = dict ? dict.page_title : guideZhDefaults.title;
  guideZhDefaults.text.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = dict && dict[key] !== undefined ? dict[key] : zhVal;
  });
  guideZhDefaults.html.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-html");
    el.innerHTML = dict && dict[key] !== undefined ? dict[key] : zhVal;
  });
  guideZhDefaults.alt.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-alt");
    el.setAttribute("alt", dict && dict[key] !== undefined ? dict[key] : zhVal);
  });
  guideZhDefaults.aria.forEach((zhVal, el) => {
    const key = el.getAttribute("data-i18n-aria");
    el.setAttribute("aria-label", dict && dict[key] !== undefined ? dict[key] : zhVal);
  });
  if (guideLangCode) guideLangCode.textContent = GUIDE_BADGE[guideLang] || "中文";
  guideLangOptions.forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.langOption === guideLang));
  });
  if (persist) {
    try {
      localStorage.setItem("zhaoye_lang", guideLang);
    } catch {
      // Ignore storage errors.
    }
  }
  if (syncUrl) syncGuideLangUrlParam(guideLang);
  if (guideLightbox && !guideLightbox.hidden && guideShots[guideShotIndex]) {
    guideLightboxName.textContent = guideShotTitle(guideShots[guideShotIndex]);
  }
}

guideLangToggle?.addEventListener("click", (event) => {
  event.stopPropagation();
  setGuideLangMenuOpen(Boolean(guideLangMenu?.hidden));
});
guideLangOptions.forEach((btn) => {
  btn.addEventListener("click", () => {
    applyGuideLanguage(btn.dataset.langOption || "zh", true, true);
    setGuideLangMenuOpen(false);
  });
});
document.addEventListener("click", (event) => {
  if (guideLangMenu && !guideLangMenu.hidden && !guideLangSwitcher?.contains(event.target)) {
    setGuideLangMenuOpen(false);
  }
});

applyGuideLanguage(guideLang, initialGuideLang.fromUrl, false);
