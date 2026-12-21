/* PharmaWise — OTC directory built from the openFDA NDC export. */
(() => {
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const tr = (s) => (s == null ? "" : String(s));
  const num = (n) => PharmaWise.num(n || 0);

  const BUCKET_LABEL = {
    monograph: "مونوغراف OTC",
    approved: "موافقة دواء",
    homeopathic: "هوميوباثي غير معتمد",
    other: "أخرى"
  };
  // Common English synonyms that patients use for openFDA ingredient names.
  // Keys and values are compared after PharmaWise.normalizeEn.
  const EN_SYNONYMS = {
    paracetamol: "acetaminophen",
    adrenaline: "epinephrine",
    salbutamol: "albuterol",
    frusemide: "furosemide",
    lignocaine: "lidocaine",
    hyoscine: "scopolamine",
    chlorphenamine: "chlorpheniramine",
    meclozine: "meclizine",
    "vitamin c": "ascorbic acid",
    "vitamin b12": "cyanocobalamin",
    "vitamin b6": "pyridoxine",
    "vitamin b1": "thiamine",
    "vitamin b2": "riboflavin",
    "folic acid": "folate"
  };
  const EN_ALIAS_INDEX = {};
  for (const [alias, canonical] of Object.entries(EN_SYNONYMS)) {
    if (!EN_ALIAS_INDEX[canonical]) EN_ALIAS_INDEX[canonical] = [];
    EN_ALIAS_INDEX[canonical].push(alias);
  }
  const LABEL_SECTIONS = [
    ["p", "الغرض"],
    ["i", "الاستطبابات والاستخدام"],
    ["w", "التحذيرات"],
    ["d", "الجرعة وطريقة الإعطاء"]
  ];
  const PAGE_SIZE = 24;
  const BRAND_PREVIEW = 36;

  const state = {
    data: null,
    rows: [],
    bySlug: new Map(),
    buckets: [],
    homeoIndex: -1,
    bucket: "all",
    query: "",
    page: 1,
    filtered: [],
    selected: null,
    labelShards: new Map(),
    labelToken: 0
  };

  function arFallback(en) {
    return `<span class="ltr" lang="en" dir="ltr">${esc(en)}</span> <span class="en-tag">(نص إنجليزي)</span>`;
  }

  function prepare(data) {
    state.data = data;
    state.buckets = data.meta.buckets || [];
    state.homeoIndex = state.buckets.findIndex((b) => b.k === "homeopathic");
    const ings = data.ings;
    const forms = data.forms;
    const routes = data.routes;
    const cats = data.cats;

    state.rows = data.groups.map((g, order) => {
      const gIngs = g.i.map((idx) => ings[idx]).filter(Boolean);
      const allAr = gIngs.length > 0 && gIngs.every((ing) => ing.ar);
      const ingEn = gIngs.map((ing) => ing.en).join(" ");
      const ingAr = gIngs.map((ing) => ing.ar).filter(Boolean).join(" ");
      const brandNorms = (g.br || []).map((b) => PharmaWise.normalizeEn(b[0])).filter(Boolean);
      const aliases = gIngs
        .map((ing) => (EN_ALIAS_INDEX[PharmaWise.normalizeEn(ing.en)] || []).join(" "))
        .filter(Boolean)
        .join(" ");
      const searchEn = PharmaWise.normalizeEn([
        g.t, g.g, ingEn, aliases, ...(g.br || []).map((b) => b[0])
      ].join(" "));
      const searchAr = PharmaWise.normalizeAr([ingAr, g.g].filter(Boolean).join(" "));
      const isHomeoOnly = state.homeoIndex >= 0 && g.b.length === 1 && g.b[0] === state.homeoIndex;
      const hasMatch = !isHomeoOnly && gIngs.some((ing) => ing.m);
      const titleEnNorm = PharmaWise.normalizeEn(g.t);
      const genericEnNorm = PharmaWise.normalizeEn(g.g);
      const ingEnNorm = PharmaWise.normalizeEn(ingEn);
      const arNorm = PharmaWise.normalizeAr(ingAr);
      return {
        g, order, ings: gIngs, allAr, ingEn, ingAr, brandNorms,
        searchEn, searchAr, titleEnNorm, genericEnNorm, ingEnNorm, arNorm,
        isHomeoOnly, hasMatch,
        formLabels: g.f.map((idx) => forms[idx]).filter(Boolean),
        routeLabels: g.r.map((idx) => routes[idx]).filter(Boolean),
        catLabels: g.c.map((idx) => cats[idx]).filter(Boolean)
      };
    });
    state.bySlug = new Map(state.rows.map((row) => [row.g.s, row]));
  }

  function titleHtml(row) {
    if (!row.ings.length) {
      return `${arFallback(row.g.t)}`;
    }
    const parts = row.ings.map((ing) => {
      if (ing.ar) return esc(ing.ar);
      return `<span class="ltr" lang="en" dir="ltr">${esc(ing.en)}</span>`;
    });
    return parts.join(" + ") + (row.allAr ? "" : ' <span class="en-tag">(نص إنجليزي)</span>');
  }

  function bucketBadges(g) {
    return g.b.map((idx) => {
      const b = state.buckets[idx];
      if (!b) return "";
      return `<span class="otc-badge b-${esc(b.k)}">${esc(BUCKET_LABEL[b.k] || b.k)}</span>`;
    }).join("");
  }

  function labelFor(collection, idx) {
    const item = state.data[collection][idx];
    if (!item) return "";
    if (item.ar) return esc(item.ar);
    return arFallback(item.k);
  }

  function matchRow(row, raw) {
    const qEn = PharmaWise.normalizeEn(raw);
    const qAr = PharmaWise.normalizeAr(raw);
    const hasAr = /[\u0600-\u06FF]/.test(raw);
    const hasEn = /[A-Za-z0-9]/.test(raw);
    let score = 0;
    let brand = "";

    if (hasAr && qAr) {
      if (row.arNorm === qAr) score = Math.max(score, 98);
      else if (row.arNorm.startsWith(qAr)) score = Math.max(score, 86);
      else if (row.arNorm.includes(qAr)) score = Math.max(score, 64);
      else if (row.searchAr.includes(qAr)) score = Math.max(score, 52);
    }
    if (hasEn && qEn) {
      const tokens = qEn.split(" ").filter(Boolean);
      if (tokens.length && tokens.every((t) => row.searchEn.includes(t))) {
        let s = 20;
        if (row.titleEnNorm === qEn) s = Math.max(s, 100);
        else if (row.titleEnNorm.startsWith(qEn)) s = Math.max(s, 88);
        else if (row.titleEnNorm.includes(" " + qEn)) s = Math.max(s, 76);
        else if (row.titleEnNorm.includes(qEn)) s = Math.max(s, 60);
        if (row.genericEnNorm === qEn) s = Math.max(s, 92);
        else if (row.genericEnNorm.startsWith(qEn)) s = Math.max(s, 74);
        else if (row.genericEnNorm.includes(qEn)) s = Math.max(s, 48);
        if (row.ingEnNorm === qEn) s = Math.max(s, 96);
        else if (row.ingEnNorm.startsWith(qEn)) s = Math.max(s, 80);
        else if (row.ingEnNorm.includes(qEn)) s = Math.max(s, 62);
        const brandNames = row.g.br || [];
        for (let i = 0; i < brandNames.length; i += 1) {
          const norm = row.brandNorms[i];
          if (!norm) continue;
          if (norm === qEn) { s = Math.max(s, 94); brand = brandNames[i][0]; break; }
          if (norm.startsWith(qEn) || norm.includes(" " + qEn)) {
            if (s < 78) { s = 78; brand = brandNames[i][0]; }
          } else if (norm.includes(qEn) && s < 56 && !brand) {
            s = 56; brand = brandNames[i][0];
          }
        }
        score = Math.max(score, s);
      }
    }
    return score > 0 ? { score, brand } : null;
  }

  function computeResults() {
    const raw = state.query.trim();
    let base;
    if (!raw || raw.length < 2) {
      base = state.rows.map((row) => ({ row, score: 0, brand: "" }));
    } else {
      base = [];
      for (const row of state.rows) {
        const hit = matchRow(row, raw);
        if (hit) base.push({ row, score: hit.score, brand: hit.brand });
      }
      base.sort((a, b) => b.score - a.score || b.row.g.n - a.row.g.n || a.row.g.t.localeCompare(b.row.g.t));
    }
    const counts = new Map();
    for (const b of state.buckets) counts.set(b.k, 0);
    counts.__all = base.length;
    for (const item of base) {
      for (const idx of item.row.g.b) {
        const b = state.buckets[idx];
        if (b) counts.set(b.k, (counts.get(b.k) || 0) + 1);
      }
    }
    const activeBucket = state.bucket === "all"
      ? -1
      : state.buckets.findIndex((b) => b.k === state.bucket);
    const filtered = activeBucket < 0
      ? base
      : base.filter((item) => item.row.g.b.includes(activeBucket));
    state.filtered = filtered;
    return { baseCount: base.length, counts };
  }

  function renderFilters(counts) {
    const box = $("#otc-filters");
    if (!box) return;
    const chips = [{
      key: "all",
      label: "الكل",
      count: counts.__all || 0,
      active: state.bucket === "all"
    }].concat(state.buckets.map((b) => ({
      key: b.k,
      label: BUCKET_LABEL[b.k] || b.k,
      count: counts.get(b.k) || 0,
      active: state.bucket === b.k
    })));
    box.innerHTML = chips.map((chip) => `
      <button class="chip otc-chip" type="button" data-bucket="${esc(chip.key)}"
        aria-pressed="${chip.active ? "true" : "false"}"
        ${chip.count === 0 && !chip.active ? "disabled" : ""}>
        ${esc(chip.label)} <b class="tnum">${num(chip.count)}</b>
      </button>`).join("");
    box.querySelectorAll("[data-bucket]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bucket = btn.dataset.bucket;
        state.page = 1;
        applyFilters();
      });
    });
  }

  function renderList() {
    const results = $("#otc-results");
    const pager = $("#otc-pager");
    if (!results) return;
    const total = state.filtered.length;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    const start = (state.page - 1) * PAGE_SIZE;
    const slice = state.filtered.slice(start, start + PAGE_SIZE);
    if (!slice.length) {
      const raw = state.query.trim();
      const message = raw.length >= 2
        ? `لا توجد مجموعة مطابقة لـ«${esc(raw)}» في دليل OTC ضمن الفئة المختارة. جرّب اسم المكوّن بالإنجليزية أو العربية، أو اسمًا تجاريًا، أو اختر «الكل». غياب النتيجة هنا يعني عدم فهرسة المنتج في دليل OTC المستند إلى FDA، ولا يعني أن مكوناته بلا تداخلات؛ الدليل لا يحسب تداخلات أصلًا.`
        : "لا توجد مجموعات في هذه الفئة.";
      results.innerHTML = `<div class="otc-empty"><p class="mb0">${message}</p></div>`;
    } else {
      results.innerHTML = slice.map(({ row, brand }) => {
        const g = row.g;
        const formPreview = row.formLabels.slice(0, 2).map((f) => f.ar ? esc(f.ar) : arFallback(f.k));
        const metaBits = [
          bucketBadges(g),
          row.hasMatch ? '<span class="otc-badge b-match">مكوّن في DDInter</span>' : "",
          brand ? `<span class="otc-row-brand">اسم تجاري: ${esc(brand)}</span>` : "",
          formPreview.length ? `<span class="otc-row-forms">${formPreview.join("، ")}</span>` : ""
        ].filter(Boolean);
        const secondary = row.allAr && g.t ? `<p class="otc-row-en ltr" lang="en" dir="ltr">${esc(g.t)}</p>` : (g.g && PharmaWise.normalizeEn(g.g) !== row.titleEnNorm && g.g.toLowerCase() !== g.t.toLowerCase() ? `<p class="otc-row-en ltr" lang="en" dir="ltr">${esc(g.g)}</p>` : "");
        return `
          <a class="otc-row${state.selected === g.s ? " is-active" : ""}" href="#${esc(g.s)}" data-slug="${esc(g.s)}">
            <span class="otc-row-main">
              <span class="otc-row-title">${titleHtml(row)}</span>
              ${secondary}
              <span class="otc-row-meta">${metaBits.join('<span class="otc-dot" aria-hidden="true">·</span>')}</span>
            </span>
            <span class="otc-row-count tnum">${num(g.n)}<span>منتج</span></span>
          </a>`;
      }).join("");
      results.querySelectorAll(".otc-row").forEach((link) => {
        link.addEventListener("click", (event) => {
          event.preventDefault();
          const slug = link.dataset.slug;
          if (!slug) return;
          openDetail(slug, { updateHash: true, scroll: true });
        });
      });
    }
    if (pager) {
      pager.hidden = total <= PAGE_SIZE;
      const info = $("#otc-page-info");
      if (info) info.textContent = `صفحة ${num(state.page)} من ${num(pages)}`;
      const prev = $("#otc-prev");
      const next = $("#otc-next");
      if (prev) prev.disabled = state.page <= 1;
      if (next) next.disabled = state.page >= pages;
    }
  }

  function renderSummary(baseCount) {
    const el = $("#otc-summary");
    if (!el) return;
    const raw = state.query.trim();
    const total = state.data.meta.groups;
    if (raw.length < 2) {
      el.textContent = `${num(total)} مجموعة من ${num(state.data.meta.products)} منتجًا مسجلًا لدى FDA. مرتبة حسب عدد المنتجات في كل مجموعة.`;
    } else if (!baseCount) {
      el.textContent = `لا نتائج لـ«${raw}» في دليل OTC. غياب النتيجة يعني عدم فهرسة المنتج هنا، لا أن مكوناته بلا تداخلات.`;
    } else {
      el.textContent = `${num(state.filtered.length)} نتيجة من أصل ${num(baseCount)} مجموعة مطابقة للبحث «${raw}». مرتبة حسب الصلة ثم عدد المنتجات.`;
    }
  }

  function applyFilters() {
    if (!state.data) return;
    const { baseCount, counts } = computeResults();
    renderFilters(counts);
    renderSummary(baseCount);
    renderList();
  }

  function formatEff(value) {
    const s = tr(value);
    if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    return s;
  }

  function syncActiveRow() {
    document.querySelectorAll(".otc-row").forEach((link) => {
      link.classList.toggle("is-active", link.dataset.slug === state.selected);
    });
  }

  function detailWarning(row) {
    if (row.isHomeoOnly) {
      return `هذه المجموعة مصنفة لدى FDA ضمن <strong>هوميوباثي غير معتمد</strong>. لا تُعرض لها روابط تداخلات من DDInter، ولم نُنشئ أي أزواج تداخل تقديرية.`;
    }
    if (row.hasMatch) {
      return `قاعدة DDInter 2.0 لا تغطي هذا المنتج بتركيبته واسمه التجاري، وقد لا توجد له أسماء تجارية ليبية ضمن التغطية الحالية. الروابط الظاهرة تشير إلى صفحات مكونات منفردة مطابقة في DDInter، وهي للاستكشاف فقط وقد لا تنطبق على المنتج كما هو. لم نُنشئ أي أزواج تداخل غير موجودة في المصدر، وغياب التداخل لا يعني الأمان.`;
    }
    return `لا يوجد بين مكونات هذا المنتج مكوّن مطابق مسجل في قاعدة DDInter 2.0، وهذا يعني أن المكونات غير مفهرسة في القاعدة، لا أن المنتج بلا تداخلات. لم نُنشئ أي أزواج تداخل تقديرية، وغياب التداخل لا يعني الأمان.`;
  }

  function ingredientHtml(row) {
    const parts = row.ings.map((ing) => {
      let name;
      if (ing.ar) {
        name = `<span class="otc-ing-ar">${esc(ing.ar)}</span>
          <span class="otc-ing-en ltr" lang="en" dir="ltr">${esc(ing.en)}</span>`;
      } else {
        name = `<span class="otc-ing-ar">${arFallback(ing.en)}</span>`;
      }
      const link = !row.isHomeoOnly && ing.m
        ? `<a href="../interactions/?id=${encodeURIComponent(ing.m)}">فتح صفحة ${esc(ing.ma || ing.mn || ing.en)} في قاعدة التداخلات</a>`
        : "";
      return `<li>${name}
        <div class="otc-ing-links">
          <span class="muted">عدد المنتجات: ${num(ing.n)}</span>
          ${link ? `<span class="otc-muted-dot" aria-hidden="true">·</span>${link}` : ""}
        </div>
      </li>`;
    }).join("");
    return parts || '<li class="muted">لم تُسجل مكونات نشطة لهذه المجموعة في بيانات NDC.</li>';
  }

  function brandsHtml(brands) {
    return brands.map(([name, count]) => `<li>${esc(name)}${count ? ` <b class="tnum">${num(count)}</b>` : ""}</li>`).join("");
  }

  function openDetail(slug, opts = {}) {
    const row = state.bySlug.get(slug);
    if (!row) return;
    const g = row.g;
    const layout = $("#otc-layout");
    const body = $("#otc-detail-body");
    const empty = $("#otc-detail-empty");
    if (!layout || !body) return;
    state.selected = slug;
    state.labelToken += 1;
    const token = state.labelToken;
    layout.classList.add("has-detail");
    if (empty) empty.hidden = true;
    body.hidden = false;

    const forms = g.f.map((idx) => `<span class="otc-badge">${labelFor("forms", idx)}</span>`).join("");
    const routes = g.r.map((idx) => `<span class="otc-badge">${labelFor("routes", idx)}</span>`).join("");
    const cats = g.c.map((idx) => {
      const item = state.data.cats[idx];
      const label = item ? (item.ar ? esc(item.ar) : arFallback(item.k)) : "";
      return `<span class="otc-badge b-other" title="${item ? esc(item.k) : ""}">${label}</span>`;
    }).join("");
    const matchNote = !row.isHomeoOnly && row.hasMatch
      ? `<p class="small muted mt1 mb0">الروابط أعلاه تشير إلى صفحات المكونات المطابقة في DDInter، وليست تداخلات لهذا المنتج المركب. للتحقق من التداخلات السريرية راجع الصيدلي أو نشرة الدواء.</p>`
      : "";
    const moreBrands = g.br.length > BRAND_PREVIEW
      ? `<button class="btn btn-ghost btn-sm otc-more-btn" type="button" id="otc-brands-more">عرض جميع الأسماء التجارية (${num(g.br.length)})</button>`
      : "";

    body.innerHTML = `
      <div class="otc-detail-head">
        <div>
          <h2 class="otc-detail-title" tabindex="-1">${titleHtml(row)}</h2>
          <p class="otc-detail-en ltr" lang="en" dir="ltr">${esc(g.t)}</p>
          <div class="otc-row-meta">${bucketBadges(g)}</div>
        </div>
        <div class="otc-detail-head-actions">
          <button class="btn btn-ghost btn-sm otc-back" type="button" data-otc-close>رجوع إلى النتائج</button>
        </div>
      </div>
      <div class="note otc-warn">
        <strong>حدود التداخلات.</strong>
        <p>${detailWarning(row)}</p>
      </div>
      <section class="otc-detail-section">
        <h3>المكونات النشطة</h3>
        <ul class="otc-ing-list">${ingredientHtml(row)}</ul>
        ${matchNote}
      </section>
      <section class="otc-detail-section">
        <h3>أشكال الاستخدام وطرقه</h3>
        <div class="otc-tag-list">${forms}${routes || ""}${!forms && !routes ? '<span class="muted small">غير مسجلة في بيانات NDC.</span>' : ""}</div>
      </section>
      <section class="otc-detail-section">
        <h3>فئة التسويق لدى FDA</h3>
        <div class="otc-tag-list">${cats || '<span class="muted small">غير مسجلة</span>'}</div>
      </section>
      <section class="otc-detail-section">
        <h3>العلامات التجارية <span class="muted small">(${num(g.bt)} اسماً تجارياً)</span></h3>
        <ul class="otc-brands" id="otc-brands-list">${brandsHtml(g.br.slice(0, BRAND_PREVIEW))}</ul>
        ${moreBrands}
      </section>
      <section class="otc-detail-section" id="otc-label-section">
        <h3>مقتطفات من نشرة الدواء</h3>
        <div id="otc-label-box" aria-live="polite"><p class="small muted mb0">جارٍ تحميل المقتطفات…</p></div>
      </section>
      <section class="otc-detail-section otc-source">
        <h3>المصدر</h3>
        <p class="small muted mb0">بيانات المنتجات من <a href="https://open.fda.gov/apis/drug/ndc/" target="_blank" rel="noopener">تصدير openFDA NDC</a> بتاريخ ${esc(state.data.meta.export || "")} (ملك عام). الترجمة العربية آلية والمصدر الإنجليزي هو المرجع.</p>
      </section>`;

    const closeBtn = body.querySelector("[data-otc-close]");
    if (closeBtn) closeBtn.addEventListener("click", () => closeDetail(true));
    const moreBtn = $("#otc-brands-more");
    if (moreBtn) {
      moreBtn.addEventListener("click", () => {
        const list = $("#otc-brands-list");
        if (list) list.innerHTML = brandsHtml(g.br);
        moreBtn.remove();
      });
    }
    syncActiveRow();
    if (opts.updateHash && location.hash !== `#${slug}`) {
      history.pushState(null, "", `#${encodeURIComponent(slug)}`);
    }
    loadLabel(row, token);
    if (opts.scroll) {
      const target = $("#otc-layout");
      const mobile = window.matchMedia("(max-width: 900px)").matches;
      const rect = target ? target.getBoundingClientRect() : null;
      // On desktop the two columns begin below the introduction, so a click on
      // the first page of results can leave the detail panel under the fold.
      if (target && (mobile || (rect && rect.top > window.innerHeight * 0.35))) {
        target.scrollIntoView({ block: "start", behavior: "smooth" });
        const heading = body.querySelector(".otc-detail-title");
        if (heading) heading.focus({ preventScroll: true });
      }
    }
  }

  function closeDetail(clearHash = true) {
    state.selected = null;
    state.labelToken += 1;
    const layout = $("#otc-layout");
    const body = $("#otc-detail-body");
    const empty = $("#otc-detail-empty");
    if (layout) layout.classList.remove("has-detail");
    if (body) {
      body.hidden = true;
      body.innerHTML = "";
    }
    if (empty) empty.hidden = false;
    if (clearHash && location.hash) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    syncActiveRow();
  }

  async function loadLabel(row, token) {
    const slug = row.g.s;
    const box = () => $("#otc-label-box");
    if (!box()) return;
    try {
      const shardKey = slug.slice(-1);
      let shardPromise = state.labelShards.get(shardKey);
      if (!shardPromise) {
        shardPromise = fetch(`${PharmaWise.DATA}otc_labels/${shardKey}.json`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        state.labelShards.set(shardKey, shardPromise);
      }
      const shard = await shardPromise;
      if (state.selected !== slug || state.labelToken !== token) return;
      const target = box();
      if (!target) return;
      if (!shard || Array.isArray(shard)) {
        target.innerHTML = '<p class="small muted mb0">تعذر تحميل مقتطفات النشرة الآن. تحقق من الاتصال ثم أعد فتح المجموعة.</p>';
        return;
      }
      const entry = shard[slug];
      const hasExcerpt = entry && (entry.p || entry.i || entry.w || entry.d);
      if (!hasExcerpt) {
        target.innerHTML = `<p class="small muted mb0">لا توجد مقتطفات نشرة محفوظة لهذه المجموعة في بيانات openFDA.
          <a href="https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&amp;query=${encodeURIComponent(row.g.t)}" target="_blank" rel="noopener">البحث في DailyMed</a>.</p>`;
        return;
      }
      const metaBits = [];
      if (entry.br) metaBits.push(`الاسم في النشرة: <span class="ltr" lang="en" dir="ltr">${esc(entry.br)}</span>`);
      if (entry.man) metaBits.push(`الجهة المصنعة: <span class="ltr" lang="en" dir="ltr">${esc(entry.man)}</span>`);
      if (entry.eff) metaBits.push(`تاريخ النشرة: <span class="ltr">${esc(formatEff(entry.eff))}</span>`);
      const blocks = LABEL_SECTIONS.filter(([key]) => entry[key]).map(([key, title]) => `
        <div class="otc-label-block">
          <h4>${title} <span class="en-tag">(نص إنجليزي)</span></h4>
          <p class="otc-label-text ltr" lang="en" dir="ltr">${esc(entry[key])}</p>
        </div>`).join("");
      const fullLink = entry.sid
        ? `<p class="small mt1 mb0"><a href="https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(entry.sid)}" target="_blank" rel="noopener">قراءة النشرة الكاملة على DailyMed</a></p>`
        : `<p class="small mt1 mb0"><a href="https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&amp;query=${encodeURIComponent(row.g.t)}" target="_blank" rel="noopener">البحث في DailyMed</a></p>`;
      target.innerHTML = `
        ${metaBits.length ? `<p class="otc-label-meta">${metaBits.join(" · ")}</p>` : ""}
        <p class="small muted mb0">المقتطفات أدناه بالإنجليزية كما وردت من openFDA ولم تُترجم. <span class="en-tag">(نص إنجليزي)</span></p>
        ${blocks}
        ${fullLink}`;
    } catch (err) {
      if (state.selected !== slug || state.labelToken !== token) return;
      const target = box();
      if (target) target.innerHTML = '<p class="small muted mb0">تعذر تحميل مقتطفات النشرة الآن.</p>';
    }
  }

  function handleLocation() {
    if (!state.data) return;
    const raw = (location.hash || "").replace(/^#/, "");
    let slug = "";
    try { slug = decodeURIComponent(raw); } catch (err) { slug = raw; }
    if (slug && state.bySlug.has(slug)) {
      openDetail(slug, { updateHash: false, scroll: false });
    } else if (!slug) {
      closeDetail(false);
    }
  }

  function wireControls() {
    const input = $("#otc-search");
    if (input) {
      let timer = null;
      const run = () => {
        state.query = input.value || "";
        state.page = 1;
        applyFilters();
      };
      input.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(run, 140);
      });
      input.addEventListener("search", run);
    }
    const prev = $("#otc-prev");
    const next = $("#otc-next");
    if (prev) prev.addEventListener("click", () => {
      if (state.page > 1) {
        state.page -= 1;
        renderList();
        const results = $("#otc-results");
        if (results) results.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    });
    if (next) next.addEventListener("click", () => {
      const pages = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
      if (state.page < pages) {
        state.page += 1;
        renderList();
        const results = $("#otc-results");
        if (results) results.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    });
    window.addEventListener("popstate", handleLocation);
    window.addEventListener("hashchange", handleLocation);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.selected && window.matchMedia("(max-width: 900px)").matches) {
        closeDetail(true);
      }
    });
  }

  function fillStats() {
    const meta = state.data.meta;
    const set = (id, value) => {
      const node = document.getElementById(id);
      if (node) node.textContent = num(value);
    };
    set("otc-stat-products", meta.products);
    set("otc-stat-groups", meta.groups);
    set("otc-stat-brands", meta.brands);
    set("otc-stat-labels", meta.labelGroups);
    const total = meta.groups;
    const summary = $("#otc-summary");
    if (summary) summary.textContent = `${num(total)} مجموعة جاهزة للبحث.`;
  }

  async function boot() {
    wireControls();
    const summary = $("#otc-summary");
    if (summary) summary.textContent = "جارٍ تحميل دليل OTC…";
    try {
      const res = await fetch(`${PharmaWise.DATA}otc.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      prepare(data);
      fillStats();
      const params = new URLSearchParams(location.search);
      const q = params.get("q");
      const input = $("#otc-search");
      if (q && input) {
        input.value = q;
        state.query = q;
      }
      applyFilters();
      handleLocation();
    } catch (err) {
      if (summary) {
        summary.textContent = "تعذر تحميل دليل OTC. تحقق من الاتصال ثم أعد تحميل الصفحة.";
        summary.setAttribute("role", "alert");
      }
      const results = $("#otc-results");
      if (results) {
        results.innerHTML = '<div class="otc-empty"><p class="mb0">تعذر تحميل البيانات. تحقق من الاتصال ثم أعد المحاولة.</p></div>';
      }
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
