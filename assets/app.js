/* PharmaWise — shared helpers, drug index search and page wiring. */

const PharmaWise = (() => {
  // Pages live one level below the site root (clean URLs), so every page sets
  // window.PW_ROOT to "../" or "" in the head. All data and links build from it.
  const ROOT = typeof window !== "undefined" && window.PW_ROOT ? window.PW_ROOT : "";
  const DATA = ROOT + "data/";
  let indexPromise = null;
  let index = null;
  let brandMap = null;
  let classMap = {};
  let classPromise = null;

  const AR_MAP = {
    "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا",
    "ى": "ي", "ئ": "ي", "ؤ": "و", "ة": "ه", "ﻻ": "لا"
  };

  function normalizeAr(value) {
    return (value || "")
      .toString()
      .toLowerCase()
      .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ؤ/g, "و")
      .replace(/ئ/g, "ي")
      .replace(/ة/g, "ه")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeEn(value) {
    return (value || "")
      .toString()
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06FF\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Arabic counts do not take a bare number: one and two have their own words,
  // three to ten take the plural, eleven and above return to the singular.
  function arCount(n, forms) {
    const [one, two, few, many] = forms;
    if (!n) return "لا " + few;
    if (n === 1) return one;
    if (n === 2) return two;
    if (n <= 10) return num(n) + " " + few;
    return num(n) + " " + many;
  }

  function num(value) {
    return new Intl.NumberFormat("en-GB").format(value || 0);
  }

  const LEVELS = {
    3: { key: "major", ar: "شديد", en: "Major", glyph: "▲", action: "خطر كبير. تجنّب الجمع بينهما عادةً، أو اطلب تدخلًا طبيًا فوريًا." },
    2: { key: "moderate", ar: "متوسط", en: "Moderate", glyph: "◆", action: "يحتاج انتباهًا. قد يلزم تعديل الجرعة أو دواء بديل أو مراقبة المريض." },
    1: { key: "minor", ar: "خفيف", en: "Minor", glyph: "●", action: "أثر بسيط. لا يستدعي عادةً تغيير العلاج، ويكفي الانتباه للأعراض." },
    0: { key: "unknown", ar: "غير محدد", en: "Unknown", glyph: "○", action: "مسجّل دون درجة خطر في المصدر. تعامل معه بحذر." }
  };

  function severity(level) {
    return LEVELS[level] || LEVELS[0];
  }

  // Severity is never colour alone: a shape plus the Arabic word always travel together.
  function sevChip(level, extra = "") {
    const s = severity(level);
    return `<span class="sev sev-${s.key}"><span class="glyph" aria-hidden="true">${s.glyph}</span>${s.ar}${extra ? ` <b class="tnum">${extra}</b>` : ""}</span>`;
  }

  const MECH = [
    [1, "تضاد", "Antagonism"],
    [2, "تآزر", "Synergy"],
    [4, "امتصاص", "Absorption"],
    [8, "توزيع", "Distribution"],
    [16, "استقلاب", "Metabolism"],
    [32, "إطراح", "Excretion"],
    [64, "أخرى", "Others"]
  ];

  function mechanisms(mask) {
    return MECH.filter(([bit]) => (mask & bit) === bit).map(([, ar, en]) => ({ ar, en }));
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "html") node.innerHTML = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) node.setAttribute(k, v);
    }
    for (const child of children) {
      if (child == null) continue;
      node.append(child.nodeType ? child : document.createTextNode(child));
    }
    return node;
  }

  async function loadBrands() {
    if (brandMap) return brandMap;
    brandMap = new Map();
    try {
      const rows = await fetch(DATA + "brands.json").then((r) => (r.ok ? r.json() : []));
      for (const [brand, id, src, maker, strength, country] of rows) {
        // One entry per brand and drug: a shared brand name such as a prenatal
        // multivitamin legitimately points at every ingredient it contains.
        const key = normalizeEn(brand) + "|" + id;
        if (!brandMap.has(key)) brandMap.set(key, { id, brand, src, maker, strength, country });
      }
    } catch (err) {
      brandMap = new Map();
    }
    return brandMap;
  }

  async function loadClasses() {
    if (!classPromise) {
      classPromise = fetch(DATA + "classes_ar.json")
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    classMap = await classPromise;
    return classMap;
  }

  function classAr(name) {
    return (classMap[name]) || "";
  }

  async function loadIndex() {
    if (index) return index;
    if (!indexPromise) {
      indexPromise = Promise.all([
        fetch(DATA + "drugs.json").then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        }),
        loadBrands()
      ]).then(([rows, brands]) => {
        const byBrand = new Map();
        for (const entry of brands.values()) {
          if (!byBrand.has(entry.id)) byBrand.set(entry.id, []);
          byBrand.get(entry.id).push(entry.brand);
        }
        index = rows.map((d) => ({
          ...d,
          i: d.i,
          n: d.n,
          ar: d.ar || "",
          s: d.s || [],
          a: d.a || "",
          c: d.c || "",
          k: d.k || [0, 0, 0, 0],
          brands: byBrand.get(d.i) || [],
          name: d.n,
          atc: d.a || "",
          cls: d.c || "",
          counts: d.k || [0, 0, 0, 0],
          search: normalizeEn(d.n) + " " + normalizeAr(d.ar || "")
        }));
        return index;
      });
    }
    return indexPromise;
  }

  function search(query, limit = 8) {
    const raw = (query || "").toString().trim();
    if (raw.length < 2) return [];
    const q = normalizeEn(raw);
    const qa = normalizeAr(raw);
    const hasAr = /[\u0600-\u06FF]/.test(raw);
    const out = [];
    for (const d of index || []) {
      const nameL = d.name.toLowerCase();
      const arNames = [d.ar, ...(d.s || [])].filter(Boolean).map(normalizeAr);
      let score = -1;
      let brand = "";
      if (hasAr) {
        for (const arN of arNames) {
          if (arN === qa) score = Math.max(score, 98);
          else if (arN.startsWith(qa)) score = Math.max(score, 78);
          else if (arN.includes(qa)) score = Math.max(score, 52);
        }
      } else {
        if (nameL === q) score = 100;
        else if (nameL.startsWith(q)) score = 80;
        else if (nameL.includes(" " + q)) score = 60;
        else if (nameL.includes(q)) score = 45;
      }
      if (score < 60) {
        for (const b of d.brands) {
          const nb = normalizeEn(b);
          if (nb === q) { score = Math.max(score, 96); brand = b; break; }
          if (nb.startsWith(q) || nb.includes(" " + q)) { score = Math.max(score, 74); brand = b; }
        }
      }
      if (score > 0) out.push([score, d, brand]);
    }
    out.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
    return out.slice(0, limit).map(([, d, brand]) => ({ drug: d, brand }));
  }

  function mountSearch(input, panel, onSelect) {
    let items = [];
    let active = -1;
    let lastQuery = "";

    function render() {
      panel.innerHTML = "";
      if (!items.length) {
        // Silence looks like a broken box. Say that nothing matched, and say
        // what usually does.
        if (lastQuery.trim().length >= 2) {
          const empty = el("p", { class: "result-empty", role: "status" });
          empty.append(`لا نتيجة لـ«${lastQuery.trim()}» في فهرس الأدوية. `);
          const strong = document.createElement("strong");
          strong.textContent = "عدم ظهور النتيجة يعني أن الاسم غير مفهرس هنا، وليس أن الدواء بلا تداخلات.";
          empty.append(strong);
          empty.append(" جرّب الاسم الدولي بالإنجليزية أو جزءًا منه، أو راجع ");
          empty.append(el("a", { href: ROOT + "sources/#limits" }, "حدود التغطية"));
          empty.append(".");
          panel.append(empty);
          panel.hidden = false;
        } else {
          panel.hidden = true;
        }
        return;
      }
      items.forEach((item, i) => {
        const d = item.drug;
        const row = el("a", {
          class: "result-row" + (i === active ? " is-active" : ""),
          href: "#",
          onclick: (e) => {
            e.preventDefault();
            choose(item);
          }
        },
          el("span", { class: "rn" }, d.name, d.ar ? ` · ${d.ar}` : ""),
          el("span", { class: "rc" },
            item.brand
              ? `اسم تجاري: ${item.brand}`
              : (d.atc ? d.atc : `${num(d.counts[0])} شديد`))
        );
        if (item.brand) row.classList.add("is-brand");
        panel.append(row);
      });
      panel.hidden = false;
    }

    function choose(item) {
      const d = item.drug;
      input.value = d.name;
      panel.hidden = true;
      if (onSelect) onSelect(d, item.brand || "");
    }

    input.addEventListener("input", async () => {
      await loadIndex();
      lastQuery = input.value;
      items = search(input.value, 10);
      active = -1;
      render();
    });

    input.addEventListener("keydown", (e) => {
      if (panel.hidden || !items.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        active = (active + 1) % items.length;
        render();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        active = active <= 0 ? items.length - 1 : active - 1;
        render();
      } else if (e.key === "Enter") {
        e.preventDefault();
        choose(items[active >= 0 ? active : 0]);
      } else if (e.key === "Escape") {
        panel.hidden = true;
      }
    });

    document.addEventListener("click", (e) => {
      if (!input.contains(e.target) && !panel.contains(e.target)) panel.hidden = true;
    });
  }

  function queryParam(name) {
    return new URLSearchParams(location.search).get(name);
  }

  function pageKey() {
    const parts = location.pathname.split("/").filter(Boolean);
    if (parts[parts.length - 1] === "pharmawise") return "index";
    if (parts[parts.length - 1] && parts[parts.length - 1] !== "pharmawise") {
      const last = parts[parts.length - 1];
      if (last.endsWith(".html")) return last.replace(/\.html$/, "");
      return last;
    }
    return "index";
  }

  function highlightNav() {
    const key = pageKey();
    document.querySelectorAll(".site-nav a").forEach((a) => {
      const href = (a.getAttribute("href") || "").replace(/^\.\.\//, "").replace(/\/$/, "");
      if (href === key || (key === "index" && href === "")) a.setAttribute("aria-current", "page");
    });
  }

  function toggleNav() {
    const btn = document.querySelector("[data-nav-toggle]");
    const nav = document.querySelector(".site-nav");
    if (!btn || !nav) return;
    btn.addEventListener("click", () => {
      const open = nav.classList.toggle("is-open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  function fillCounts() {
    Promise.all([
      loadIndex(),
      fetch(DATA + "meta.json").then((r) => (r.ok ? r.json() : null)).catch(() => null)
    ]).then(([rows, meta]) => {
      const total = meta && meta.pairCount ? meta.pairCount : Math.round(rows.reduce((s, d) => s + d.counts[0] + d.counts[1] + d.counts[2] + d.counts[3], 0) / 2);
      const major = meta && meta.levels ? meta.levels.major : Math.round(rows.reduce((s, d) => s + d.counts[0], 0) / 2);
      document.querySelectorAll("[data-count='drugs']").forEach((n) => (n.textContent = num(rows.length)));
      document.querySelectorAll("[data-count='pairs']").forEach((n) => (n.textContent = num(total)));
      document.querySelectorAll("[data-count='major']").forEach((n) => (n.textContent = num(major)));
      if (meta) {
        const set = (key, value) => document.querySelectorAll(`[data-count='${key}']`).forEach((n) => {
          if (value) { n.textContent = num(value); } else { const host = n.closest("[data-optional]"); if (host) host.hidden = true; }
        });
        set("dfi", meta.dfiCount);
        set("dfiDrugs", meta.dfiDrugs);
        set("ddsi", meta.ddsiCount);
        set("ddsiDrugs", meta.ddsiDrugs);
        set("dup", meta.dupCount);
        set("dupDrugs", meta.dupDrugs);
        set("brands", meta.brandCount);
        set("lnfBrands", meta.lnfBrands);
        set("lnfCovered", meta.lnfCovered);
        set("foods", meta.foodCount);
        set("diseases", meta.diseaseCount);
        set("emlCovered", meta.emlCovered);
        set("emlEntries", meta.emlEntries);
        set("labelSectionCovered", meta.labelSectionCovered);
        document.querySelectorAll("[data-cutoff]").forEach((n) => (n.textContent = meta.cutoff || "—"));
        document.querySelectorAll("[data-snapshot]").forEach((n) => (n.textContent = meta.snapshot || meta.edition || "—"));
        document.querySelectorAll("[data-site-updated]").forEach((n) => (n.textContent = meta.siteUpdated || "—"));
      }
    }).catch(() => {});
  }

  // ---- Error reporting -------------------------------------------------
  function reportUrl(kind, fields) {
    const lines = Object.entries(fields || {}).map(([k, v]) => `- ${k}: ${v}`);
    const title = encodeURIComponent(`[بيانات] ${kind}`);
    const body = encodeURIComponent(
      `**ما هو الخطأ؟**\n\n\n**المرجع أو الدليل**\n\n\n---\n${lines.join("\n")}\n- الصفحة: ${location.href}\n- التاريخ: ${new Date().toISOString().slice(0, 10)}\n`
    );
    return `https://github.com/azzubairx/pharmawise/issues/new?title=${title}&body=${body}&labels=data-error`;
  }

  function mailtoReport(kind, fields) {
    const lines = Object.entries(fields || {}).map(([k, v]) => `${k}: ${v}`);
    const subject = encodeURIComponent(`[بيانات PharmaWise] ${kind}`);
    const body = encodeURIComponent(`${lines.join("\n")}\n\nالصفحة: ${location.href}\nالتاريخ: ${new Date().toISOString().slice(0, 10)}\n\nما هو الخطأ؟\n\n\nالمرجع أو الدليل:\n`);
    return `mailto:contact@azzubair.ly?subject=${subject}&body=${body}`;
  }

  function wireReportLinks() {
    document.querySelectorAll("[data-report]").forEach((a) => {
      const kind = a.dataset.report || "خطأ في البيانات";
      a.href = reportUrl(kind, {});
      a.target = "_blank";
      a.rel = "noopener";
    });
  }

  // ---- Print -----------------------------------------------------------
  function printSheet(html) {
    let sheet = document.getElementById("print-sheet");
    if (!sheet) {
      sheet = document.createElement("section");
      sheet.id = "print-sheet";
      sheet.className = "print-sheet";
      document.body.append(sheet);
    }
    sheet.innerHTML = html;
    window.print();
  }

  function printFooter() {
    return `<footer class="ps-foot"><span>PharmaWise · azzubair.ly/pharmawise</span><span>طُبع في ${new Date().toLocaleDateString("en-GB")}</span></footer>`;
  }

  // ---- Offline shell ---------------------------------------------------
  const ONLINE_CHIP = "أنت دون اتصال. الصفحات والأدوية المحفوظة تعمل، والجديد يحتاج اتصالًا.";

  function chip(text, actionLabel, action) {
    const node = document.createElement("div");
    node.className = "offline-chip";
    node.setAttribute("role", "status");
    const label = document.createElement("span");
    label.textContent = text;
    node.append(label);
    if (actionLabel && action) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip-action";
      button.textContent = actionLabel;
      button.addEventListener("click", action);
      node.append(button);
    }
    document.body.append(node);
    return node;
  }

  let offlineChip = null;
  function syncNetworkState() {
    if (!navigator.onLine) {
      if (!offlineChip) offlineChip = chip(ONLINE_CHIP);
    } else if (offlineChip) {
      offlineChip.remove();
      offlineChip = null;
    }
  }

  let updateChip = null;
  function offerUpdate(worker) {
    if (updateChip) return;
    updateChip = chip("تحديث جديد متاح.", "تحديث", () => {
      if (worker) worker.postMessage("skip-waiting");
      else location.reload();
    });
  }

  function registerSW() {
    if (!("serviceWorker" in navigator)) return;
    if (location.protocol !== "https:" && location.hostname !== "127.0.0.1" && location.hostname !== "localhost") return;
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker
      .register(ROOT + "sw.js")
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              offerUpdate(installing);
            }
          });
        });
      })
      .catch(() => {});
    window.addEventListener("online", syncNetworkState);
    window.addEventListener("offline", syncNetworkState);
    syncNetworkState();
  }

  document.addEventListener("DOMContentLoaded", () => {
    highlightNav();
    toggleNav();
    fillCounts();
    wireReportLinks();
    registerSW();
  });

  return {
    ROOT, DATA, loadIndex, loadBrands, loadClasses, classAr, search, mountSearch, normalizeAr, normalizeEn,
    num, arCount, severity, sevChip, mechanisms, el, queryParam, pageKey, reportUrl, mailtoReport,
    printSheet, printFooter
  };
})();
