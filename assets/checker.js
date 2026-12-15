/* PharmaWise — polypharmacy checker. */
(() => {
  const state = { drugs: [], conditions: [], diseases: [], pairCache: new Map(), otherCache: new Map(), results: null };
  const $ = (s) => document.querySelector(s);
  const MAX = 12;

  function drugPill(d) {
    const el = document.createElement("span");
    el.className = "drug-pill";
    el.innerHTML = `<span class="ltr"></span><button type="button" aria-label="إزالة">×</button>`;
    el.querySelector("span").textContent = d.n;
    el.querySelector("button").addEventListener("click", () => {
      state.drugs = state.drugs.filter((x) => x.i !== d.i);
      renderPills();
    });
    return el;
  }

  function renderPills() {
    const box = $("#selected-drugs");
    box.innerHTML = "";
    state.drugs.forEach((d) => box.append(drugPill(d)));
    const hint = $("#tray-hint");
    if (!state.drugs.length) hint.textContent = "لم تُضف أي دواء بعد.";
    else if (state.drugs.length === 1) hint.textContent = "أضف دواءً ثانيًا لبدء الفحص.";
    else hint.textContent = `الأدوية المختارة ${PharmaWise.num(state.drugs.length)} من أصل ${PharmaWise.num(MAX)} كحد أعلى.`;
  }

  function addDrug(d) {
    if (state.drugs.some((x) => x.i === d.i)) return;
    if (state.drugs.length >= MAX) {
      $("#tray-hint").textContent = `الحد الأعلى ${PharmaWise.num(MAX)} دواءً في الفحص الواحد.`;
      return;
    }
    state.drugs.push(d);
    renderPills();
  }

  function condChip(name) {
    const el = document.createElement("span");
    el.className = "drug-pill cond-chip";
    el.innerHTML = `<span></span><button type="button" aria-label="إزالة">×</button>`;
    el.querySelector("span").textContent = name;
    el.querySelector("button").addEventListener("click", () => {
      state.conditions = state.conditions.filter((x) => x !== name);
      el.remove();
    });
    return el;
  }

  function addCondition(name) {
    const match = state.diseases.find((d) => d.n.toLowerCase() === name.toLowerCase());
    if (!match || state.conditions.includes(match.n)) return;
    state.conditions.push(match.n);
    $("#cond-chosen").append(condChip(match.n));
    $("#cond-search").value = "";
  }

  async function loadDiseases() {
    if (state.diseases.length) return;
    try {
      state.diseases = await fetch(PharmaWise.DATA + "diseases.json").then((r) => r.json());
      const list = $("#cond-list");
      state.diseases.forEach((d) => {
        const opt = document.createElement("option");
        opt.value = d.n;
        list.append(opt);
      });
    } catch (err) { /* the picker simply stays empty */ }
  }

  async function loadPairs(id) {
    if (!state.pairCache.has(id)) {
      state.pairCache.set(id, fetch(`${PharmaWise.DATA}drugs/${id}.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []));
    }
    return state.pairCache.get(id);
  }

  async function loadOther(id) {
    if (!state.otherCache.has(id)) {
      state.otherCache.set(id, fetch(`${PharmaWise.DATA}other/${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
    }
    return state.otherCache.get(id);
  }

  async function run() {
    const box = $("#check-results");
    if (state.drugs.length < 2) {
      box.hidden = false;
      box.innerHTML = `<div class="note">أضف دواءين على الأقل لبدء الفحص.</div>`;
      return;
    }
    box.hidden = false;
    box.innerHTML = `<p class="muted">جارٍ حساب ${PharmaWise.num((state.drugs.length * (state.drugs.length - 1)) / 2)} زوجًا…</p>`;

    const [pairLists, others] = await Promise.all([
      Promise.all(state.drugs.map((d) => loadPairs(d.i))),
      Promise.all(state.drugs.map((d) => loadOther(d.i)))
    ]);

    const pairs = [];
    for (let i = 0; i < state.drugs.length; i += 1) {
      for (let j = i + 1; j < state.drugs.length; j += 1) {
        const a = state.drugs[i];
        const b = state.drugs[j];
        const forward = pairLists[i].find((row) => row[0] === b.i);
        const backward = pairLists[j].find((row) => row[0] === a.i);
        if (!forward && !backward) continue;
        const best = !forward ? backward : !backward ? forward : (forward[1] >= backward[1] ? forward : backward);
        const mask = (forward ? forward[2] : 0) | (backward ? backward[2] : 0);
        pairs.push({ a, b, level: best[1], mech: mask, hit: best });
      }
    }
    pairs.sort((x, y) => y.level - x.level);

    const byClass = new Map();
    state.drugs.forEach((d) => {
      if (!d.c) return;
      if (!byClass.has(d.c)) byClass.set(d.c, []);
      byClass.get(d.c).push(d);
    });
    const duplications = [...byClass].filter(([, list]) => list.length > 1);

    const diseaseHits = [];
    state.conditions.forEach((name) => {
      state.drugs.forEach((d, i) => {
        (others[i] && others[i].d ? others[i].d : []).forEach((row) => {
          if (row[1] === name) diseaseHits.push({ drug: d, level: row[0], text: row[2], disease: name });
        });
      });
    });

    const foodHits = [];
    state.drugs.forEach((d, i) => {
      (others[i] && others[i].f ? others[i].f : []).forEach((row) => {
        foodHits.push({ drug: d, level: row[0], food: row[1], text: row[2], action: row[3] });
      });
    });
    foodHits.sort((x, y) => y.level - x.level);

    state.results = { pairs, duplications, diseaseHits, foodHits, others };
    render();
  }

  function summaryCard(value, label) {
    return `<div class="count-card"><b class="tnum">${PharmaWise.num(value)}</b><span>${label}</span></div>`;
  }

  function render() {
    const { pairs, duplications, diseaseHits, foodHits, others } = state.results;
    const count = (level) => pairs.filter((p) => p.level === level).length;
    const box = $("#check-results");
    const majorPairs = pairs.filter((p) => p.level === 3);

    box.innerHTML = `
      <h2 class="mt0">نتيجة الفحص</h2>
      <div class="checker-summary">
        ${summaryCard(state.drugs.length, "أدوية")}
        ${summaryCard(pairs.length, "أزواج مسجّلة")}
        ${summaryCard(count(3), "شديد ▲")}
        ${summaryCard(count(2), "متوسط ◆")}
        ${summaryCard(count(1), "خفيف ●")}
        ${summaryCard(count(0), "غير محدد ○")}
        ${summaryCard(duplications.length, "أصناف مزدوجة")}
        ${summaryCard(diseaseHits.length, "تداخلات مرض")}
        ${summaryCard(foodHits.length, "تداخلات غذاء")}
      </div>

      <section class="rec-section">
        <h3>التداخلات الثنائية <span class="count">${PharmaWise.arCount(pairs.length, ["زوج واحد", "زوجان", "أزواج", "زوجًا"])}</span></h3>
        ${pairs.length ? `
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>الزوج</th><th>الشدة</th><th>الآلية</th><th>السجل</th></tr></thead>
            <tbody>
              ${pairs.map((p) => `
                <tr>
                  <td><span class="ltr">${p.a.n}</span> + <span class="ltr">${p.b.n}</span>
                    ${p.a.ar || p.b.ar ? `<span class="muted small"> · ${[p.a.ar, p.b.ar].filter(Boolean).join(" · ")}</span>` : ""}</td>
                  <td>${PharmaWise.sevChip(p.level)}</td>
                  <td>${PharmaWise.mechanisms(p.mech).map((m) => `<span class="chip" style="cursor:default;font-size:.74rem;padding:.12rem .5rem">${m.ar}</span>`).join(" ") || '<span class="muted small">—</span>'}</td>
                  <td><a class="small" href="https://ddinter2.scbdd.com/server/interact/${p.hit[3]}/" target="_blank" rel="noopener">التوثيق</a></td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>` : `<p class="rec-empty">لا يوجد أي سجل بين الأدوية المختارة في DDInter 2.0. غياب السجل لا يعني الأمان.</p>`}
      </section>

      <section class="rec-section">
        <h3>الازدواج العلاجي <span class="count">${PharmaWise.arCount(duplications.length, ["صنف واحد", "صنفان", "أصناف", "صنفًا"])}</span></h3>
        ${duplications.length ? duplications.map(([cls, list]) => `
          <p class="mt1 mb0"><strong>${cls}</strong>: ${list.map((d) => `<span class="ltr">${d.n}</span>`).join("، ")}</p>
          <p class="small muted mb0">دواءان أو أكثر من الصنف نفسه. راجع إن كان أحدهما بديلًا للآخر أو مكررًا في تركيبة.</p>
        `).join("") : `<p class="rec-empty">لا دواءين من الصنف العلاجي نفسه في القائمة.</p>`}
      </section>

      ${majorPairs.length ? `
      <section class="rec-section">
        <h3>الإجراء أو الترياق الطارئ للتداخلات الشديدة <span class="count">${PharmaWise.arCount(majorPairs.length, ["زوج واحد", "زوجان", "أزواج", "زوجًا"])}</span></h3>
        ${majorPairs.map((p) => {
          const ia = state.drugs.findIndex((d) => d.i === p.a.i);
          const ib = state.drugs.findIndex((d) => d.i === p.b.i);
          const ea = others[ia] && others[ia].y;
          const eb = others[ib] && others[ib].y;
          return PharmaWise.emergencyGroup(`${p.a.n} + ${p.b.n}`, [
            { name: p.a.n, y: ea },
            { name: p.b.n, y: eb }
          ]);
        }).join('<div style="height:.7rem"></div>')}
      </section>` : ""}

      <section class="rec-section">
        <h3>تداخلات المرض <span class="count">${PharmaWise.arCount(diseaseHits.length, ["سجل واحد", "سجلان", "سجلات", "سجلًا"])}</span></h3>
        ${state.conditions.length ? (diseaseHits.length ? `
          <ul class="data-list">
            ${diseaseHits.map((h) => `
              <li>
                <div class="dl-main">
                  <div class="dl-name"><span class="ltr">${h.drug.n}</span> · ${h.disease || ""}</div>
                  <p class="dl-text">${(h.text || "").slice(0, 300)}${(h.text || "").length > 300 ? "…" : ""}</p>
                </div>
                <div class="dl-meta">${PharmaWise.sevChip(h.level)}</div>
              </li>`).join("")}
          </ul>` : `<p class="rec-empty">لا سجل مطابق للحالات المختارة.</p>`) :
          `<p class="rec-empty">لم تُختر حالات مرضية. أضف حالة من الحقل أعلاه لكشف تداخلات المرض.</p>`}
      </section>

      <section class="rec-section">
        <h3>تداخلات الغذاء <span class="count">${PharmaWise.arCount(foodHits.length, ["سجل واحد", "سجلان", "سجلات", "سجلًا"])}</span></h3>
        ${foodHits.length ? `
          <ul class="data-list">
            ${foodHits.slice(0, 30).map((h) => `
              <li>
                <div class="dl-main">
                  <div class="dl-name">${h.food} · <span class="ltr">${h.drug.n}</span></div>
                  <p class="dl-text">${(h.text || "").slice(0, 240)}${(h.text || "").length > 240 ? "…" : ""}</p>
                  ${h.action ? `<p class="dl-text"><strong>الإجراء:</strong> ${(h.action || "").slice(0, 220)}${(h.action || "").length > 220 ? "…" : ""}</p>` : ""}
                </div>
                <div class="dl-meta">${PharmaWise.sevChip(h.level)}</div>
              </li>`).join("")}
          </ul>` : `<p class="rec-empty">لا تداخلات غذاء مسجلة لهذه الأدوية في القاعدة.</p>`}
      </section>

      <div class="pair-actions">
        <button class="btn btn-primary" id="print-check" type="button">طباعة نتيجة الفحص</button>
        <a class="btn btn-ghost btn-sm" id="report-check" href="#" target="_blank" rel="noopener">أبلغ عن خطأ</a>
      </div>
      <p class="small muted">الفحص يغطي ما سجله DDInter 2.0 حتى <span data-cutoff>2023-05</span>. غياب السجل لا يعني الأمان.</p>
    `;

    $("#print-check").addEventListener("click", printResults);
    $("#report-check").href = PharmaWise.reportUrl("خطأ في فاحص تعدد الأدوية", {
      "الأدوية": state.drugs.map((d) => d.n).join("، "),
      "الحالات": state.conditions.join("، ") || "لا شيء"
    });
  }

  function printResults() {
    const { pairs, duplications, diseaseHits, foodHits } = state.results;
    PharmaWise.printSheet(`
      <div class="ps-head">
        <p class="ps-brand">PHARMAWISE · azzubair.ly/pharmawise · فاحص تعدد الأدوية</p>
        <h1>ملخص فحص ${PharmaWise.num(state.drugs.length)} أدوية</h1>
        <p class="ps-meta">${state.drugs.map((d) => d.n).join(" · ")}</p>
      </div>
      <h2>الأزواج الدوائية</h2>
      <table>
        <thead><tr><th>الزوج</th><th>الشدة</th><th>الآلية</th></tr></thead>
        <tbody>
          ${pairs.map((p) => `<tr><td>${p.a.n} + ${p.b.n}</td><td>${PharmaWise.severity(p.level).glyph} ${PharmaWise.severity(p.level).ar}</td><td>${PharmaWise.mechanisms(p.mech).map((m) => m.ar).join("، ") || "—"}</td></tr>`).join("")}
        </tbody>
      </table>
      ${duplications.length ? `<h2>الازدواج العلاجي</h2>${duplications.map(([cls, list]) => `<p><strong>${cls}:</strong> ${list.map((d) => d.n).join("، ")}</p>`).join("")}` : ""}
      ${diseaseHits.length ? `<h2>تداخلات المرض</h2>${diseaseHits.map((h) => `<p><strong>${h.drug.n}:</strong> ${h.disease || ""} — ${String(h.text || "").slice(0, 300)}</p>`).join("")}` : ""}
      ${foodHits.length ? `<h2>تداخلات الغذاء</h2>${foodHits.slice(0, 20).map((h) => `<p><strong>${h.drug.n} · ${h.food}:</strong> ${String(h.text || "").slice(0, 240)}</p>`).join("")}` : ""}
      <p class="ps-meta">بيانات DDInter 2.0 (CC BY-NC-SA 4.0) بتغطية حتى ${(window.PW_META && window.PW_META.cutoff) || "2023-05"}. هذه الورقة أداة مساعدة وليست بديلًا عن النشرة المعتمدة.</p>
      ${PharmaWise.printFooter()}
    `);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    await PharmaWise.loadIndex();
    PharmaWise.mountSearch($("#drug-add"), $("#drug-add-results"), (d) => addDrug(d));
    $("#run-check").addEventListener("click", run);
    $("#clear-check").addEventListener("click", () => {
      state.drugs = [];
      state.conditions = [];
      state.results = null;
      renderPills();
      $("#cond-chosen").innerHTML = "";
      $("#check-results").hidden = true;
      $("#check-results").innerHTML = "";
    });
    const cond = $("#cond-search");
    cond.addEventListener("focus", loadDiseases);
    cond.addEventListener("change", () => addCondition(cond.value));
    cond.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addCondition(cond.value);
      }
    });
    renderPills();
  });
})();
