/* PharmaWise — interactions page. */
(() => {
  const state = {
    drugs: [],
    byId: new Map(),
    byName: new Map(),
    drug: null,
    rows: [],
    filters: { levels: new Set([3, 2, 1, 0]), mech: new Set(), text: "" },
    shown: 120,
    pairA: null,
    pairB: null,
    extras: null,
    eml: null
  };

  let emlPromise = null;
  function loadEml() {
    if (!emlPromise) {
      emlPromise = fetch(`${PharmaWise.DATA}eml.json`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    return emlPromise;
  }

  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const drugPlain = (d) => (d && d.ar ? `${d.ar} (${d.n})` : (d ? d.n : ""));

  const LEVEL_NAME = { 3: "شديد", 2: "متوسط", 1: "خفيف", 0: "غير محدد" };
  const LEVEL_CLASS = { 3: "major", 2: "moderate", 1: "minor", 0: "unknown" };

  function sevBadge(level) {
    return PharmaWise.sevChip(level);
  }

  function mechBadges(mask) {
    return PharmaWise.mechanisms(mask)
      .map((m) => `<span class="chip" style="cursor:default;font-size:.74rem;padding:.12rem .5rem">${m.ar}</span>`)
      .join(" ");
  }

  async function boot() {
    const [rows, , emlDoc] = await Promise.all([PharmaWise.loadIndex(), PharmaWise.loadClasses(), loadEml()]);
    state.drugs = rows;
    state.eml = (emlDoc && emlDoc.entries) || null;
    rows.forEach((d, i) => {
      state.byId.set(d.i, d);
      if (i === 0) window.PW_BY_ID = state.byId;
      state.byName.set(d.n.toLowerCase(), d);
      if (d.ar) state.byName.set(d.ar, d);
      (d.s || []).forEach((alias) => state.byName.set(alias, d));
    });

    wireTabs();
    wireFilters();
    wirePair();
    wireDrugSearch();

    const params = new URLSearchParams(location.search);
    if (params.get("tab") === "pair") switchTab("pair");
    if (params.get("a") && params.get("b")) {
      switchTab("pair");
      setPairSide("a", state.byName.get(params.get("a").toLowerCase()) || findByText(params.get("a")));
      setPairSide("b", state.byName.get(params.get("b").toLowerCase()) || findByText(params.get("b")));
    }
    const target = params.get("id")
      ? state.byId.get(params.get("id"))
      : (params.get("drug") && (state.byName.get(params.get("drug").toLowerCase()) || findByText(params.get("drug"))));
    if (target) showDrug(target);
    else renderEmpty();
  }

  function findByText(text) {
    const q = PharmaWise.normalizeEn(text);
    if (!q) return null;
    return state.drugs.find((d) => PharmaWise.normalizeEn(d.n).includes(q)) || null;
  }

  function switchTab(name) {
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name ? "true" : "false"));
    document.querySelectorAll("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== name));
  }

  function wireTabs() {
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });
  }

  function wireDrugSearch() {
    const input = $("#drug-search");
    const panel = $("#drug-results");
    PharmaWise.mountSearch(input, panel, (d) => {
      switchTab("single");
      showDrug(d);
    });
  }

  function renderEmpty() {
    $("#drug-view").hidden = true;
    const ph = $("#drug-placeholder");
    ph.hidden = false;
    const raw = (new URLSearchParams(location.search).get("drug") || "").trim();
    if (raw) {
      ph.innerHTML = `<strong>لا يظهر دواء باسم «${esc(raw)}» في فهرس الأدوية.</strong>
        <p>هذا يعني أن الاسم غير مفهرس في PharmaWise، وليس أن الدواء بلا تداخلات أو غير موجود في السوق. قد يكون الدواء خارج نطاق DDInter 2.0، أو مكتوبًا باسم آخر. جرّب الاسم الدولي بالإنجليزية أو جزءًا منه. <a href="../sources/#limits">حدود التغطية</a>.</p>`;
    }
  }

  async function showDrug(drug) {
    state.drug = drug;
    state.shown = 120;
    $("#drug-placeholder").hidden = true;
    $("#drug-view").hidden = false;
    $("#drug-search").value = drug.n;

    const url = new URL(location.href);
    url.searchParams.set("drug", drug.n);
    url.searchParams.delete("id");
    history.replaceState(null, "", url);

    $("#drug-title").textContent = drug.n;
    $("#drug-ar").textContent = drug.ar || "";
    $("#drug-ar").hidden = !drug.ar;
    $("#drug-atc").textContent = drug.a || "غير مصنف";
    $("#drug-class").textContent = PharmaWise.classAr(drug.c) || drug.c || "غير محدد";
    $("#drug-class").title = drug.c || "";
    $("#drug-count").textContent = PharmaWise.num(drug.k[0] + drug.k[1] + drug.k[2] + drug.k[3]);
    const pairLink = $("#drug-pair-link");
    if (pairLink) pairLink.href = `${PharmaWise.ROOT}interactions/?tab=pair&a=${encodeURIComponent(drug.n)}`;
    const srcLink = $("#drug-source-link");
    if (srcLink) srcLink.href = `https://ddinter2.scbdd.com/server/drug-detail/${drug.i}/`;
    $("#drug-counts").innerHTML =
      PharmaWise.sevChip(3, PharmaWise.num(drug.k[0])) + " " +
      PharmaWise.sevChip(2, PharmaWise.num(drug.k[1])) + " " +
      PharmaWise.sevChip(1, PharmaWise.num(drug.k[2])) + " " +
      PharmaWise.sevChip(0, PharmaWise.num(drug.k[3]));

    // header counters
    $("#f-major").textContent = PharmaWise.num(drug.k[0]);
    $("#f-moderate").textContent = PharmaWise.num(drug.k[1]);
    $("#f-minor").textContent = PharmaWise.num(drug.k[2]);
    $("#f-unknown").textContent = PharmaWise.num(drug.k[3]);

    const extrasBox = $("#drug-extras");
    if (extrasBox) { extrasBox.innerHTML = ""; extrasBox.hidden = true; }
    const coverageBox = $("#drug-coverage");
    if (coverageBox) { coverageBox.innerHTML = ""; coverageBox.hidden = true; }
    const reportFields = { "الدواء": drug.n, "المعرّف": drug.i };
    const report = $("#drug-report");
    if (report) {
      report.href = PharmaWise.reportUrl("خطأ في بيانات دواء", reportFields);
      report.target = "_blank";
      report.rel = "noopener";
    }
    const reportMail = $("#drug-report-mail");
    if (reportMail) reportMail.href = PharmaWise.mailtoReport("خطأ في بيانات دواء", reportFields);
    const printBtn = $("#drug-print");
    if (printBtn) {
      printBtn.disabled = true;
      printBtn.onclick = () => PharmaWise.printDrugList(drug, state.rows, state.extras);
    }

    $("#drug-body").innerHTML = `<tr><td colspan="4" class="muted">جارٍ تحميل التداخلات…</td></tr>`;
    try {
      const [rows, extras] = await Promise.all([
        fetch(`${PharmaWise.DATA}drugs/${drug.i}.json`).then((r) => r.json()),
        fetch(`${PharmaWise.DATA}other/${drug.i}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      ]);
      state.rows = rows;
      state.extras = extras;
      if (printBtn) printBtn.disabled = false;
      drawRows();
      const hasLnfBrands = !!(extras && extras.x && extras.x.b && extras.x.b.length);
      if (coverageBox && extras && !hasLnfBrands) {
        coverageBox.hidden = false;
        coverageBox.innerHTML = `<p><strong>لا يظهر لهذا الدواء اسم تجاري ليبي في البيانات الحالية.</strong> الأسماء التجارية الليبية مستخرجة من الدليل الوطني حتى الحرف E فقط (285 دواءً و455 اسمًا)، بسبب حاجز آلي في الدليل. غياب الاسم هنا لا يعني أن الدواء غير متوفر في السوق الليبي؛ الاسم الدولي هو المرجع، وقد تظهر أسماء تجارية أميركية من ملصقات FDA. <a href="${PharmaWise.ROOT}sources/#lnf">حدود التغطية</a>.</p>`;
      }
      if (extrasBox) {
        const emlEntries = (state.eml && state.eml[drug.i]) || [];
        const html = PharmaWise.renderDrugExtras(drug, extras, emlEntries);
        extrasBox.innerHTML = html;
        extrasBox.hidden = !html;
      }
    } catch (err) {
      $("#drug-body").innerHTML = `<tr><td colspan="4">تعذر تحميل بيانات هذا الدواء. أعد المحاولة.</td></tr>`;
    }
  }

  function wireFilters() {
    document.querySelectorAll("[data-level]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lvl = Number(btn.dataset.level);
        if (state.filters.levels.has(lvl)) state.filters.levels.delete(lvl);
        else state.filters.levels.add(lvl);
        btn.setAttribute("aria-pressed", state.filters.levels.has(lvl) ? "true" : "false");
        state.shown = 120;
        drawRows();
      });
    });
    document.querySelectorAll("[data-mech]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const bit = Number(btn.dataset.mech);
        if (state.filters.mech.has(bit)) state.filters.mech.delete(bit);
        else state.filters.mech.add(bit);
        btn.setAttribute("aria-pressed", state.filters.mech.has(bit) ? "true" : "false");
        state.shown = 120;
        drawRows();
      });
    });
    const text = $("#filter-text");
    if (text) {
      text.addEventListener("input", () => {
        state.filters.text = PharmaWise.normalizeEn(text.value);
        state.shown = 120;
        drawRows();
      });
    }
    const more = $("#show-more");
    if (more) more.addEventListener("click", () => { state.shown += 160; drawRows(); });
  }

  function filtered() {
    const { levels, mech, text } = state.filters;
    return state.rows.filter((row) => {
      if (!levels.has(row[1])) return false;
      if (mech.size && ![...mech].every((bit) => (row[2] & bit) === bit)) return false;
      if (text) {
        const other = state.byId.get(row[0]);
        if (!other) return false;
        const hay = PharmaWise.normalizeEn(other.n) + " " + PharmaWise.normalizeAr(other.ar);
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }

  function drawRows() {
    const body = $("#drug-body");
    if (!body) return;
    const list = filtered();
    const slice = list.slice(0, state.shown);
    if (!state.rows.length) {
      body.innerHTML = `<tr><td colspan="4" class="muted">لا يوجد تداخل مسجل لهذا الدواء في DDInter 2.0 ضمن التغطية الحالية (حتى مايو 2023). غياب السجل لا يعني الأمان، ولا يعني أن الدواء بلا تداخلات خارج نطاق هذا المصدر.</td></tr>`;
    } else if (!slice.length) {
      body.innerHTML = `<tr><td colspan="4" class="muted">لا توجد نتائج مطابقة للمرشحات الحالية.</td></tr>`;
    } else {
      body.innerHTML = slice.map((row) => {
        const other = state.byId.get(row[0]);
        if (!other) return "";
        return `<tr>
          <td><a href="#" data-goto="${other.i}">${other.n}</a>${other.ar ? `<span class="muted small"><span class="sep"> · </span>${other.ar}</span>` : ""}</td>
          <td>${sevBadge(row[1])}</td>
          <td>${mechBadges(row[2]) || '<span class="muted small">—</span>'}</td>
          <td><a class="small" href="https://ddinter2.scbdd.com/server/interact/${row[3]}/" target="_blank" rel="noopener">المصدر</a></td>
        </tr>`;
      }).join("");
    }
    $("#result-count").textContent = `${PharmaWise.num(list.length)} تداخلًا`;
    const more = $("#show-more");
    more.hidden = list.length <= state.shown;
    more.textContent = `عرض المزيد (${PharmaWise.num(Math.min(160, list.length - state.shown))} متبقٍ)`;

    body.querySelectorAll("[data-goto]").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const d = state.byId.get(a.dataset.goto);
        if (d) {
          showDrug(d);
          window.scrollTo({ top: $("#drug-view").offsetTop - 90, behavior: "smooth" });
        }
      });
    });
  }

  function wirePair() {
    ["a", "b"].forEach((side) => {
      const input = $(`#pair-${side}`);
      const panel = $(`#pair-${side}-results`);
      if (!input || !panel) return;
      PharmaWise.mountSearch(input, panel, (d) => setPairSide(side, d));
    });
  }

  function setPairSide(side, drug) {
    if (!drug) return;
    state[side === "a" ? "pairA" : "pairB"] = drug;
    $(`#pair-${side}`).value = drug.n;
    if (state.pairA && state.pairB) checkPair();
  }

  async function checkPair() {
    const a = state.pairA;
    const b = state.pairB;
    const box = $("#pair-result");
    box.hidden = false;
    box.innerHTML = `<p class="muted">جارٍ الفحص…</p>`;
    try {
      const [ra, rb, xa, xb] = await Promise.all([
        fetch(`${PharmaWise.DATA}drugs/${a.i}.json`).then((r) => r.json()),
        fetch(`${PharmaWise.DATA}drugs/${b.i}.json`).then((r) => r.json()),
        fetch(`${PharmaWise.DATA}other/${a.i}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`${PharmaWise.DATA}other/${b.i}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      ]);
      const hit = ra.find((row) => row[0] === b.i) || rb.find((row) => row[0] === a.i);
      if (!hit) {
        box.innerHTML = `
          <div class="pair-head"><span class="sev sev-unknown">لا يوجد سجل</span></div>
          <h3>لا يوجد تداخل مسجل بين ${esc(drugPlain(a))} و${esc(drugPlain(b))} في هذه القاعدة.</h3>
          <p class="mb0">غياب التداخل من القاعدة لا يعني الأمان. راجع نشرة الدواء المعتمدة واسأل الصيدلي عن حالة المريض.</p>`;
        return;
      }
      box.innerHTML = PharmaWise.renderPair(a, b, hit, xa, xb);
      PharmaWise.wirePairActions(box, a, b, hit, xa, xb);
    } catch (err) {
      box.innerHTML = `<p>تعذر إتمام الفحص. أعد المحاولة.</p>`;
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
