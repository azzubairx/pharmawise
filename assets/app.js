/* PharmaWise — shared helpers, drug index search and page wiring. */

const PharmaWise = (() => {
  const DATA = "data/";
  let indexPromise = null;
  let index = null;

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

  function num(value) {
    return new Intl.NumberFormat("en-GB").format(value || 0);
  }

  function severity(level) {
    return {
      3: { key: "major", ar: "شديد", en: "Major" },
      2: { key: "moderate", ar: "متوسط", en: "Moderate" },
      1: { key: "minor", ar: "خفيف", en: "Minor" },
      0: { key: "unknown", ar: "غير محدد", en: "Unknown" }
    }[level] || { key: "unknown", ar: "غير محدد", en: "Unknown" };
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

  async function loadIndex() {
    if (index) return index;
    if (!indexPromise) {
      indexPromise = fetch(DATA + "drugs.json")
        .then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then((rows) => {
          index = rows.map((d) => ({
            ...d,
            i: d.i,
            n: d.n,
            ar: d.ar || "",
            s: d.s || [],
            a: d.a || "",
            c: d.c || "",
            k: d.k || [0, 0, 0, 0],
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
      if (score > 0) out.push([score, d]);
    }
    out.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
    return out.slice(0, limit).map(([, d]) => d);
  }

  function mountSearch(input, panel, onSelect) {
    let items = [];
    let active = -1;

    function render() {
      panel.innerHTML = "";
      if (!items.length) {
        panel.hidden = true;
        return;
      }
      items.forEach((d, i) => {
        const row = el("a", {
          class: "result-row" + (i === active ? " is-active" : ""),
          href: "#",
          onclick: (e) => {
            e.preventDefault();
            choose(d);
          }
        },
          el("span", { class: "rn" }, d.name, d.ar ? ` · ${d.ar}` : ""),
          el("span", { class: "rc" }, d.atc ? d.atc : `${num(d.counts[0])} شديد`)
        );
        panel.append(row);
      });
      panel.hidden = false;
    }

    function choose(d) {
      input.value = d.name;
      panel.hidden = true;
      if (onSelect) onSelect(d);
    }

    input.addEventListener("input", async () => {
      await loadIndex();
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

  function highlightNav() {
    const path = location.pathname.split("/").pop() || "index.html";
    document.querySelectorAll(".site-nav a").forEach((a) => {
      const href = a.getAttribute("href");
      if (href === path) a.setAttribute("aria-current", "page");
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
    }).catch(() => {});
  }

  document.addEventListener("DOMContentLoaded", () => {
    highlightNav();
    toggleNav();
    fillCounts();
  });

  return {
    DATA, loadIndex, search, mountSearch, normalizeAr, normalizeEn,
    num, severity, mechanisms, el, queryParam
  };
})();
