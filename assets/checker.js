/* PharmaWise — polypharmacy checker. */
(() => {
  const state = { drugs: [], conditions: [], diseases: [], pairCache: new Map(), otherCache: new Map(), results: null };
  const $ = (s) => document.querySelector(s);
  const MAX = 12;
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const drugName = (d) => d && d.ar
    ? `${esc(d.ar)} <span class="ltr muted small">${esc(d.n)}</span>`
    : `<span class="ltr" dir="ltr">${esc(d && d.n)}</span>`;
  const drugNamePlain = (d) => (d && d.ar ? `${d.ar} (${d.n})` : (d ? d.n : ""));
  const enText = (text, n) => {
    const t = String(text || "");
    const slice = t.length > n ? `${t.slice(0, n)}…` : t;
    return `<span class="en-tag">نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(slice)}</span>`;
  };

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

  function diseaseLabel(d) {
    if (!d) return "";
    if (!d.a) return d.n;
    const shared = state.diseases.some((x) => x !== d && x.a === d.a);
    return shared ? `${d.a} (${d.n})` : d.a;
  }

  function findDisease(text) {
    const q = String(text || "").trim().toLowerCase();
    if (!q) return null;
    return state.diseases.find((d) =>
      d.n.toLowerCase() === q ||
      (d.a && d.a.toLowerCase() === q) ||
      diseaseLabel(d).toLowerCase() === q
    ) || null;
  }

  function diseaseAr(name) {
    const d = state.diseases.find((x) => x.n === name);
    return (d && d.a) || "";
  }

  function condChip(name) {
    const el = document.createElement("span");
    el.className = "drug-pill cond-chip";
    el.innerHTML = `<span></span><button type="button" aria-label="إزالة">×</button>`;
    const ar = diseaseAr(name);
    el.querySelector("span").textContent = ar || name;
    if (ar) el.title = name;
    el.querySelector("button").addEventListener("click", () => {
      state.conditions = state.conditions.filter((x) => x !== name);
      el.remove();
    });
    return el;
  }

  function addCondition(name) {
    const match = findDisease(name);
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
        opt.value = diseaseLabel(d);
        opt.label = d.a ? `${d.a} (${d.n})` : d.n;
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
          if (row[1] === name) {
            diseaseHits.push({
              drug: d, level: row[0], text: row[2], disease: name,
              diseaseAr: row[5] || "", textAr: row[6] || ""
            });
          }
        });
      });
    });

    const foodHits = [];
    state.drugs.forEach((d, i) => {
      (others[i] && others[i].f ? others[i].f : []).forEach((row) => {
        foodHits.push({
          drug: d, level: row[0], food: row[1], text: row[2], action: row[3],
          foodAr: row[6] || "", textAr: row[7] || "", actionAr: row[8] || ""
        });
      });
    });
    foodHits.sort((x, y) => y.level - x.level);

    state.results = { pairs, duplications, diseaseHits, foodHits, others };
    render();
  }

  function summaryCard(value, label) {
    if (!value) return "";
    return `<div class="count-card"><b class="tnum">${PharmaWise.num(value)}</b><span>${label}</span></div>`;
  }

  function render() {
    const { pairs, duplications, diseaseHits, foodHits, others } = state.results;
    const count = (level) => pairs.filter((p) => p.level === level).length;
    const box = $("#check-results");
    const majorPairs = pairs.filter((p) => p.level === 3);
    const noLnf = state.drugs.filter((d, i) => {
      const o = others[i];
      return o && !(o.x && o.x.b && o.x.b.length);
    });

    box.innerHTML = `
      <h2 class="mt0">النتيجة</h2>
      <div class="checker-summary">
        ${summaryCard(state.drugs.length, "أدوية")}
        ${summaryCard(pairs.length, "تداخلات مسجلة")}
        ${summaryCard(count(3), "شديد ▲")}
        ${summaryCard(count(2), "متوسط ◆")}
        ${summaryCard(count(1), "خفيف ●")}
        ${summaryCard(count(0), "غير محدد ○")}
        ${summaryCard(duplications.length, "أدوية مكررة")}
        ${summaryCard(diseaseHits.length, "مع الحالات")}
        ${summaryCard(foodHits.length, "مع الطعام")}
      </div>
      ${noLnf.length ? `<p class="coverage-note"><strong>أدوية بلا اسم تجاري ليبي ظاهر في البيانات الحالية:</strong> ${noLnf.map((d) => drugName(d)).join("، ")}. تغطية الأسماء الليبية تقتصر حاليًا على الأدوية من A إلى E (285 دواءً و455 اسمًا) بسبب حاجز آلي في الدليل الوطني؛ غياب الاسم لا يعني أن الدواء غير متوفر في السوق الليبي. <a href="../sources/#lnf">حدود التغطية</a>.</p>` : ""}

      <section class="rec-section">
        <h3>التداخلات بين الأدوية <span class="count">${PharmaWise.arCount(pairs.length, ["زوج واحد", "زوجان", "أزواج", "زوجًا"])}</span></h3>
        ${pairs.length ? `
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>الدواءان</th><th>درجة الخطر</th><th>طريقة التداخل</th><th>المصدر</th></tr></thead>
            <tbody>
              ${pairs.map((p) => `
                <tr>
                  <td>${drugName(p.a)} + ${drugName(p.b)}</td>
                  <td>${PharmaWise.sevChip(p.level)}</td>
                  <td>${PharmaWise.mechanisms(p.mech).map((m) => `<span class="chip" style="cursor:default;font-size:.74rem;padding:.12rem .5rem">${m.ar}</span>`).join(" ") || '<span class="muted small">غير محدد</span>'}</td>
                  <td><a class="small" href="https://ddinter2.scbdd.com/server/interact/${p.hit[3]}/" target="_blank" rel="noopener">المصدر</a></td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>` : `<p class="rec-empty">لا يوجد تداخل مسجل بين الأدوية المختارة في DDInter 2.0 حتى مايو 2023. غياب السجل لا يعني الأمان، ولا يعني أن التداخل غير موجود خارج نطاق هذا المصدر.</p>`}
      </section>

      <section class="rec-section">
        <h3>أدوية من الصنف نفسه <span class="count">${PharmaWise.arCount(duplications.length, ["صنف واحد", "صنفان", "أصناف", "صنفًا"])}</span></h3>
        ${duplications.length ? duplications.map(([cls, list]) => {
          const clsAr = PharmaWise.classAr(cls);
          const clsHtml = clsAr
            ? `${esc(clsAr)}${cls ? ` <span class="ltr muted small">${esc(cls)}</span>` : ""}`
            : esc(cls);
          return `
          <p class="mt1 mb0"><strong>${clsHtml}</strong>: ${list.map((d) => drugName(d)).join("، ")}</p>
          <p class="small muted mb0">هذه الأدوية من العائلة نفسها. راجع مع الصيدلي إن كان أحدها يغني عن الآخر أو كان مكررًا.</p>`;
        }).join("") : `<p class="rec-empty">لا توجد أدوية من الصنف نفسه في القائمة.</p>`}
      </section>

      ${majorPairs.length ? `
      <section class="rec-section">
        <h3>ماذا تفعل عند التداخل الشديد <span class="count">${PharmaWise.arCount(majorPairs.length, ["زوج واحد", "زوجان", "أزواج", "زوجًا"])}</span></h3>
        ${majorPairs.map((p) => {
          const ia = state.drugs.findIndex((d) => d.i === p.a.i);
          const ib = state.drugs.findIndex((d) => d.i === p.b.i);
          const ea = others[ia] && others[ia].y;
          const eb = others[ib] && others[ib].y;
          return PharmaWise.emergencyGroup(`${drugNamePlain(p.a)} + ${drugNamePlain(p.b)}`, [
            { name: drugNamePlain(p.a), y: ea },
            { name: drugNamePlain(p.b), y: eb }
          ]);
        }).join('<div style="height:.7rem"></div>')}
      </section>` : ""}

      <section class="rec-section">
        <h3>مع الحالات المرضية <span class="count">${PharmaWise.arCount(diseaseHits.length, ["سجل واحد", "سجلان", "سجلات", "سجلًا"])}</span></h3>
        ${state.conditions.length ? (diseaseHits.length ? `
          <ul class="data-list">
            ${diseaseHits.map((h) => {
              const name = h.diseaseAr
                ? `${esc(h.diseaseAr)}${h.disease ? ` <span class="ltr muted small">${esc(h.disease)}</span>` : ""}`
                : esc(h.disease || "");
              const text = h.textAr ? esc(h.textAr) : enText(h.text, 300);
              return `
              <li>
                <div class="dl-main">
                  <div class="dl-name">${drugName(h.drug)} · ${name}</div>
                  <p class="dl-text">${text}</p>
                </div>
                <div class="dl-meta">${PharmaWise.sevChip(h.level)}</div>
              </li>`;
            }).join("")}
          </ul>` : `<p class="rec-empty">لا توجد تداخلات مسجلة مع الحالات المختارة.</p>`) :
          `<p class="rec-empty">لم تختر حالات مرضية. أضف حالة من الحقل أعلاه.</p>`}
      </section>

      <section class="rec-section">
        <h3>مع الطعام والشراب <span class="count">${PharmaWise.arCount(foodHits.length, ["سجل واحد", "سجلان", "سجلات", "سجلًا"])}</span></h3>
        ${foodHits.length ? `
          <ul class="data-list">
            ${foodHits.slice(0, 30).map((h) => {
              const name = h.foodAr
                ? `${esc(h.foodAr)}${h.food ? ` <span class="ltr muted small">${esc(h.food)}</span>` : ""}`
                : esc(h.food || "");
              const text = h.textAr ? esc(h.textAr) : enText(h.text, 240);
              const action = h.actionAr
                ? esc(h.actionAr)
                : (h.action ? enText(h.action, 220) : "");
              return `
              <li>
                <div class="dl-main">
                  <div class="dl-name">${name} · ${drugName(h.drug)}</div>
                  <p class="dl-text">${text}</p>
                  ${action ? `<p class="dl-text"><strong>الإجراء:</strong> ${action}</p>` : ""}
                </div>
                <div class="dl-meta">${PharmaWise.sevChip(h.level)}</div>
              </li>`;
            }).join("")}
          </ul>` : `<p class="rec-empty">لا توجد تداخلات مسجلة مع الطعام لهذه الأدوية.</p>`}
      </section>

      <div class="pair-actions">
        <button class="btn btn-primary" id="print-check" type="button">طباعة النتيجة</button>
        <a class="btn btn-ghost btn-sm" id="report-check" href="#" target="_blank" rel="noopener">أبلغ عن خطأ</a>
      </div>
      <p class="small muted">العربية ترجمة آلية لمقتطفات المصدر الإنجليزي عند توفرها، وإلا فالنص الإنجليزي. الفحص يغطي ما سجله DDInter 2.0 حتى <span data-cutoff>2023-05</span>. غياب السجل لا يعني الأمان.</p>
    `;

    $("#print-check").addEventListener("click", printResults);
    $("#report-check").href = PharmaWise.reportUrl("خطأ في الفاحص", {
      "الأدوية": state.drugs.map(drugNamePlain).join("، "),
      "الحالات": state.conditions.map((c) => diseaseAr(c) || c).join("، ") || "لا شيء"
    });
  }

  function printResults() {
    const { pairs, duplications, diseaseHits, foodHits } = state.results;
    const plain = (d) => esc(drugNamePlain(d));
    const en = (text, n) => `${esc(String(text || "").slice(0, n))} (نص إنجليزي)`;
    PharmaWise.printSheet(`
      <div class="ps-head">
        <p class="ps-brand">PHARMAWISE · azzubair.ly/pharmawise · الفاحص</p>
        <h1>ملخص فحص ${PharmaWise.num(state.drugs.length)} أدوية</h1>
        <p class="ps-meta">${state.drugs.map(plain).join(" · ")}</p>
      </div>
      <h2>التداخلات بين الأدوية</h2>
      <table>
        <thead><tr><th>الدواءان</th><th>درجة الخطر</th><th>طريقة التداخل</th></tr></thead>
        <tbody>
          ${pairs.map((p) => `<tr><td>${plain(p.a)} + ${plain(p.b)}</td><td>${PharmaWise.severity(p.level).glyph} ${PharmaWise.severity(p.level).ar}</td><td>${PharmaWise.mechanisms(p.mech).map((m) => m.ar).join("، ") || "غير محدد"}</td></tr>`).join("")}
        </tbody>
      </table>
      ${duplications.length ? `<h2>أدوية من الصنف نفسه</h2>${duplications.map(([cls, list]) => {
        const ar = PharmaWise.classAr(cls);
        const label = ar ? (cls ? `${ar} (${cls})` : ar) : cls;
        return `<p><strong>${esc(label)}:</strong> ${list.map(plain).join("، ")}</p>`;
      }).join("")}` : ""}
      ${diseaseHits.length ? `<h2>مع الحالات المرضية</h2>${diseaseHits.map((h) => {
        const name = h.diseaseAr ? `${h.diseaseAr}${h.disease && h.diseaseAr !== h.disease ? ` (${h.disease})` : ""}` : (h.disease || "");
        const text = h.textAr ? esc(h.textAr) : en(h.text, 300);
        return `<p><strong>${plain(h.drug)} · ${esc(name)}:</strong> ${text}</p>`;
      }).join("")}` : ""}
      ${foodHits.length ? `<h2>مع الطعام والشراب</h2>${foodHits.slice(0, 20).map((h) => {
        const name = h.foodAr ? `${h.foodAr}${h.food && h.foodAr !== h.food ? ` (${h.food})` : ""}` : (h.food || "");
        const text = h.textAr ? esc(h.textAr) : en(h.text, 240);
        const action = h.actionAr ? esc(h.actionAr) : (h.action ? en(h.action, 220) : "");
        return `<p><strong>${plain(h.drug)} · ${esc(name)}:</strong> ${text}${action ? ` <strong>ماذا تفعل:</strong> ${action}` : ""}</p>`;
      }).join("")}` : ""}
      <p class="ps-meta">العربية ترجمة آلية لمقتطفات المصدر الإنجليزي عند توفرها، وإلا فالنص الإنجليزي، وهو المرجع. بيانات DDInter 2.0 (CC BY-NC-SA 4.0) بتغطية حتى ${(window.PW_META && window.PW_META.cutoff) || "2023-05"}. هذه الورقة أداة مساعدة وليست بديلًا عن النشرة المعتمدة.</p>
      ${PharmaWise.printFooter()}
    `);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    await Promise.all([PharmaWise.loadIndex(), PharmaWise.loadClasses()]);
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
