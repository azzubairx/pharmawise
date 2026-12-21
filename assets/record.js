/* PharmaWise — interaction record renderer (pair sheet, drug extras, print). */
(() => {
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  const cut = (s, n) => {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    if (t.length <= n) return t;
    const slice = t.slice(0, n);
    const stop = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("; "));
    return (stop > n * 0.55 ? slice.slice(0, stop + 1) : slice) + "…";
  };

  function sev(level) { return PharmaWise.severity(level); }

  function pregStatus(preg, cat) {
    const t = String(preg || "").toLowerCase();
    if (cat === "X") return { label: "مضاد استطباب في الحمل", key: "major" };
    if (/contraindicat/.test(t)) return { label: "مضاد استطباب في الحمل", key: "major" };
    if (cat === "D") return { label: "دليل على خطر جنيني", key: "major" };
    if (/avoid|not recommended/.test(t) || cat === "C") return { label: "يُستعمل بحذر أو يُتجنب", key: "moderate" };
    if (/no data|insufficient|not known|unknown/.test(t)) return { label: "بيانات غير كافية", key: "unknown" };
    return { label: "تحذير موثق", key: "minor" };
  }

  function lactationStatus(lact) {
    const t = String(lact || "").toLowerCase();
    if (!t) return null;
    if (/contraindicat/.test(t)) return { label: "مضاد استطباب في الإرضاع", key: "major" };
    if (/not recommended|avoid|discontinue/.test(t)) return { label: "غير موصى به في الإرضاع", key: "moderate" };
    if (/no data|insufficient|not known|unknown/.test(t)) return { label: "بيانات غير كافية", key: "unknown" };
    return { label: "راجع بيانات الإرضاع", key: "minor" };
  }

  function sourceTag(x, y) {
    const parts = [];
    if (x && x.u) parts.push(`<a href="${esc(x.u)}" target="_blank" rel="noopener">الدليل الوطني الليبي للأدوية</a>`);
    if (y && y.s) parts.push(`<a href="https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${esc(y.s)}" target="_blank" rel="noopener">ملصق FDA على DailyMed</a>`);
    return parts.join(" · ");
  }

  const EN_NOTE = "العربية ترجمة آلية لمقتطف من المصدر الإنجليزي عند توفرها، وإلا يُعرض النص الإنجليزي. النص الإنجليزي هو المرجع.";

  function drugName(d) {
    if (!d) return "";
    return d.ar
      ? `${esc(d.ar)} <span class="ltr muted small">${esc(d.n)}</span>`
      : `<span class="ltr" dir="ltr">${esc(d.n)}</span>`;
  }

  function drugNamePlain(d) {
    if (!d) return "";
    return d.ar ? `${d.ar} (${d.n})` : d.n;
  }

  // ---- Pregnancy and lactation block -----------------------------------
  function pregnancyBlock(x, y) {
    const pregnancyEn = (x && x.p) || (y && y.p) || "";
    if (!pregnancyEn) return "";
    const pregnancyAr = (x && x.pa) || "";
    const cat = x && x.cat ? x.cat : "";
    const status = pregStatus(pregnancyEn, cat);
    const lactation = (y && y.l) || "";
    const lact = lactationStatus(lactation);
    const tag = (x && x.p) ? (cat ? `فئة LNF ${esc(cat)}` : "الدليل الوطني الليبي") : "ملصق FDA";
    const body = pregnancyAr
      ? `<div class="ar-quote">${esc(cut(pregnancyAr, 360))}</div>`
      : `<div class="en-quote"><span class="en-tag">نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(cut(pregnancyEn, 320))}</span></div>`;
    const lactBody = lactation
      ? `<div class="en-quote"><span class="en-tag">الإرضاع، نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(cut(lactation, 220))}</span></div>`
      : "";
    return `
      <section class="rec-section" id="rec-pregnancy">
        <h3>الحمل والرضاعة <span class="preg-tag">${tag}</span></h3>
        <div class="preg-card ${status.key === "major" ? "is-caution" : ""}">
          <p><strong>${status.label}.</strong> ${lact ? `${lact.label}.` : ""}</p>
          ${body}
          ${lactBody}
          <p class="src">${sourceTag(x, y)}</p>
        </div>
      </section>`;
  }

  // ---- Emergency action / antidote -------------------------------------
  function emergencyGroup(title, items) {
    const usable = items.filter((p) => p.y && p.y.o);
    if (!usable.length) return "";
    return `
      <div class="emergency">
        <h3><span aria-hidden="true">▲</span> ${esc(title)}</h3>
        ${usable.map((p) => {
          const ar = p.y.oa || "";
          const body = ar
            ? `<div class="ar-quote">${esc(cut(ar, 420))}</div>`
            : `<div class="en-quote"><span class="en-tag">نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(cut(p.y.o, 420))}</span></div>`;
          return `
          <div class="em-drug">${esc(p.name)}</div>
          ${body}
          <p class="src">${sourceTag(null, p.y)}${p.y.d ? ` · نسخة الملصق ${esc(p.y.d)}` : ""}</p>`;
        }).join("")}
        <p class="small">العربية ترجمة آلية لمقتطف من ملصق FDA عند توفرها، وإلا فالنص الإنجليزي. الملصق الأصلي هو المرجع، والقرار السريري يعتمد على الحالة والمكان.</p>
      </div>`;
  }

  function emergencyBlock(pairs) {
    if (!pairs.some((p) => p.y && p.y.o)) return "";
    return `
      <section class="rec-section" id="rec-emergency">
        <h3>ماذا تفعل في الطوارئ <span class="count">ما تفعله عند ظهور أعراض التسمم، من ملصق FDA</span></h3>
        ${emergencyGroup("عند ظهور سميّة هذا التداخل", pairs)}
      </section>`;
  }

  // ---- Lists -----------------------------------------------------------
  function dfiList(rows) {
    if (!rows || !rows.length) return "";
    return `
      <section class="rec-section" id="rec-food">
        <h3>مع الطعام والشراب <span class="count">${PharmaWise.arCount(rows.length, ["سجل واحد", "سجلان", "سجلات", "سجلًا"])}</span></h3>
        <p class="lede-sm">أطعمة أو مشروبات قد تغيّر مفعول الدواء أو طريقة امتصاصه. ${EN_NOTE}</p>
        <ul class="data-list">
          ${rows.map((r) => {
            const nameAr = r[6] || "";
            const textAr = r[7] || "";
            const actionAr = r[8] || "";
            const name = nameAr
              ? `${esc(nameAr)}${r[1] ? ` <span class="ltr muted small">${esc(r[1])}</span>` : ""}`
              : `<span class="ltr" lang="en" dir="ltr">${esc(r[1])}</span>`;
            const text = textAr
              ? `<p class="dl-text">${esc(textAr)}</p>`
              : `<p class="dl-text"><span class="en-tag">نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(cut(r[2], 300))}</span></p>`;
            const action = actionAr
              ? `<p class="dl-text"><strong>ماذا تفعل:</strong> ${esc(actionAr)}</p>`
              : (r[3] ? `<p class="dl-text"><strong>ماذا تفعل:</strong> <span class="ltr" lang="en" dir="ltr">${esc(cut(r[3], 300))}</span></p>` : "");
            return `
            <li>
              <div class="dl-main">
                <div class="dl-name">${PharmaWise.sevChip(r[0])} ${name}</div>
                ${text}
                ${action}
                ${r[4] ? `<p class="dl-refs">${PharmaWise.arCount(r[4], ["مرجع واحد", "مرجعان", "مراجع", "مرجعًا"])}</p>` : ""}
              </div>
            </li>`;
          }).join("")}
        </ul>
      </section>`;
  }

  function ddsiList(rows) {
    if (!rows || !rows.length) return "";
    return `
      <section class="rec-section" id="rec-disease">
        <h3>مع الحالات المرضية <span class="count">${PharmaWise.arCount(rows.length, ["سجل واحد", "سجلان", "سجلات", "سجلًا"])}</span></h3>
        <p class="lede-sm">حالات مرضية قد تزيد خطر الدواء أو تُضعف مفعوله. ${EN_NOTE}</p>
        <ul class="data-list">
          ${rows.map((r) => {
            const nameAr = r[5] || "";
            const textAr = r[6] || "";
            const name = nameAr
              ? `${esc(nameAr)}${r[1] ? ` <span class="ltr muted small">${esc(r[1])}</span>` : ""}`
              : `<span class="ltr" lang="en" dir="ltr">${esc(r[1])}</span>`;
            const text = textAr
              ? `<p class="dl-text">${esc(textAr)}</p>`
              : `<p class="dl-text"><span class="en-tag">نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(cut(r[2], 320))}</span></p>`;
            return `
            <li>
              <div class="dl-main">
                <div class="dl-name">${PharmaWise.sevChip(r[0])} ${name}</div>
                ${text}
                ${r[3] ? `<p class="dl-refs">${PharmaWise.arCount(r[3], ["مرجع واحد", "مرجعان", "مراجع", "مرجعًا"])}</p>` : ""}
              </div>
            </li>`;
          }).join("")}
        </ul>
      </section>`;
  }

  function dupList(rows) {
    if (!rows || !rows.length) return "";
    const byClass = new Map();
    rows.forEach((r) => {
      const key = r.c || "";
      if (!byClass.has(key)) byClass.set(key, []);
      byClass.get(key).push(r);
    });
    const CLASS_CAP = 8;
    const ITEM_CAP = 6;
    const shown = [...byClass].slice(0, CLASS_CAP);
    const hiddenItems = [...byClass.values()].reduce((n, list) => n + Math.max(0, list.length - ITEM_CAP), 0);
    const hiddenClasses = Math.max(0, byClass.size - CLASS_CAP);
    return `
      <section class="rec-section" id="rec-dup">
        <h3>أدوية من الصنف نفسه <span class="count">${PharmaWise.arCount(rows.length, ["منتج واحد", "منتجان", "منتجات", "منتجًا"])} في ${PharmaWise.arCount(byClass.size, ["صنف واحد", "صنفين", "أصناف", "صنفًا"])}</span></h3>
        <p class="lede-sm">منتجات تحتوي المادة نفسها أو دواءً من العائلة نفسها. لا تُجمع مع هذا الدواء دون مراجعة الصيدلي.</p>
        ${shown.map(([cls, list]) => {
          const clsAr = (list[0] && list[0].ca) || "";
          const clsLabel = clsAr
            ? `${esc(clsAr)}${cls ? ` <span class="ltr muted small">${esc(cls)}</span>` : ""}`
            : esc(cls || "صنف غير مسمى");
          return `
          <p class="dup-class">${clsLabel} <span class="dup-n">${PharmaWise.num(list.length)}</span></p>
          <ul class="data-list">
            ${list.slice(0, ITEM_CAP).map((r) => `
              <li>
                <div class="dl-main">
                  <div class="dl-name ltr">${esc(r.t)}</div>
                  ${r.i && r.i !== r.t ? `<p class="dl-text ltr">${esc(r.i)}</p>` : ""}
                </div>
              </li>`).join("")}
          </ul>`;
        }).join("")}
        ${hiddenItems || hiddenClasses
          ? `<p class="dup-more">${[
              hiddenItems ? `${PharmaWise.arCount(hiddenItems, ["منتج واحد لم يُعرض", "منتجان لم يُعرضا", "منتجات لم تُعرض", "منتجًا لم يُعرض"])}` : "",
              hiddenClasses ? `${PharmaWise.arCount(hiddenClasses, ["صنف واحد لم يُعرض", "صنفان لم يُعرضا", "أصناف لم تُعرض", "صنفًا لم يُعرض"])}` : ""
            ].filter(Boolean).join("، ")}. السجل الكامل في مصدر البيانات.</p>`
          : ""}
      </section>`;
  }

  // ---- Label sections and WHO EML --------------------------------------
  const LABEL_SECTIONS = [
    ["bw", "تحذير الصندوق الأسود"],
    ["iu", "الاستطبابات والاستخدام"],
    ["ct", "موانع الاستعمال"],
    ["wc", "التحذيرات والاحتياطات"],
    ["di", "التداخلات الدوائية في النشرة"],
    ["da", "الجرعة وطريقة الإعطاء"]
  ];

  function labelSectionsBlock(y) {
    if (!y) return "";
    const present = LABEL_SECTIONS.filter(([key]) => y[key]);
    if (!present.length) return "";
    return `
      <section class="rec-section" id="rec-label">
        <h3>ملصق الدواء الوصفي <span class="preg-tag">openFDA · DailyMed</span></h3>
        <p class="lede-sm">مقتطفات إنجليزية من ملصق الدواء الوصفي المحفوظ في openFDA والمنشور على DailyMed. النشرة المعتمدة في بلدك هي المرجع، وهذه المقتطفات لا تغني عن قراءة النشرة الكاملة ولا تُعد توصية علاجية.${y.d ? ` نسخة الملصق: ${esc(y.d)}.` : ""}</p>
        <ul class="data-list">
          ${present.map(([key, title]) => `
            <li>
              <div class="dl-main">
                <div class="dl-name">${esc(title)} <span class="en-tag">نص إنجليزي</span></div>
                <p class="dl-text ltr" lang="en" dir="ltr">${esc(y[key])}</p>
              </div>
            </li>`).join("")}
        </ul>
        <p class="src small">${sourceTag(null, y)}</p>
      </section>`;
  }

  function emlBlock(entries) {
    if (!entries || !entries.length) return "";
    return `
      <section class="rec-section" id="rec-eml">
        <h3>قائمة الأدوية الأساسية لمنظمة الصحة العالمية <span class="count">${PharmaWise.arCount(entries.length, ["قيد واحد", "قيدان", "قيود", "قيدًا"])} · نسخة 2025</span></h3>
        <p class="lede-sm">مطابقة آلية بالاسم الدولي مع القائمة النموذجية (النسخة 24، 2025). الإدراج هنا يعني أن المادة مدرجة في القائمة فقط، وليس اعتمادًا سريريًا ولا درجة شدة ولا توصية باستخدامها لحالة بعينها؛ بعض القيود لا تحمل قسمًا في القائمة. المسميات والأقسام أدناه بالإنجليزية كما وردت. <a href="https://doi.org/10.2471/B09474" target="_blank" rel="noopener">المصدر</a>، رخصة CC BY-NC-SA 3.0 IGO.</p>
        <ul class="data-list">
          ${entries.map((e) => `
            <li>
              <div class="dl-main">
                <div class="dl-name"><span class="ltr" lang="en" dir="ltr">${esc(e.n)}</span></div>
                ${e.s
                  ? `<p class="dl-text"><span class="en-tag">نص إنجليزي</span> <span class="ltr" lang="en" dir="ltr">${esc(e.s)}${e.sub ? ` · ${esc(e.sub)}` : ""}</span></p>`
                  : `<p class="dl-text muted">لم يُربط هذا القيد بقسم في القائمة.</p>`}
              </div>
            </li>`).join("")}
        </ul>
      </section>`;
  }

  // ---- Drug page extras ------------------------------------------------
  function renderDrugExtras(drug, extras, emlEntries) {
    if (!extras) return "";
    const x = extras.x || null;
    const y = extras.y || null;
    const brands = (x && x.b) || [];
    return [
      brands.length ? `
        <section class="rec-section" id="rec-brands">
          <h3>الأسماء التجارية في ليبيا <span class="count">${PharmaWise.arCount(brands.length, ["اسم واحد", "اسمان", "أسماء", "اسمًا"])}</span></h3>
          <p class="lede-sm">أسماء المنتجات المتاحة في الدليل الوطني الليبي للأدوية. الاسم الدولي هو المرجع. التغطية الحالية للأسماء الليبية تقتصر على الأدوية من A إلى E، وقد لا يتضمن جدول المنتجات كل أشكال الدواء.</p>
          <ul class="data-list">
            ${brands.map((b) => `
              <li>
                <div class="dl-main">
                  <div class="dl-name">${esc(b.b)}</div>
                  <p class="dl-text">${esc(b.m || "")}${b.s ? ` · ${esc(b.s)}` : ""}${b.c ? ` · ${esc(b.c)}` : ""}</p>
                </div>
                <div class="dl-meta"><span class="brand-badge">${esc(b.t || "منتج")}</span></div>
              </li>`).join("")}
          </ul>
        </section>` : "",
      pregnancyBlock(x, y),
      labelSectionsBlock(y),
      emlBlock(emlEntries),
      dfiList(extras.f),
      ddsiList(extras.d),
      dupList(extras.m)
    ].join("");
  }

  // ---- Pair record -----------------------------------------------------
  function renderPair(a, b, hit, xa, xb) {
    const level = hit ? hit[1] : 0;
    const s = sev(level);
    const mech = hit ? PharmaWise.mechanisms(hit[2]) : [];
    const anyMajor = level === 3;
    return `
      <div class="pair-sheet">
        <div>
          <p class="breadcrumb mb0">سجل تداخل بين دواءين</p>
          <div class="pair-head">${PharmaWise.sevChip(level)}</div>
          <h3>${s.ar}: ${drugName(a)} مع ${drugName(b)}</h3>
          <p class="mb0"><strong>ماذا يعني ذلك؟</strong> ${s.action}</p>
          <p class="mt1 small"><strong>طريقة التداخل:</strong> ${mech.length ? mech.map((m) => `${m.ar} (${m.en})`).join("، ") : "غير محددة في السجل"}.</p>
          ${hit ? `<p class="small mb0"><a href="https://ddinter2.scbdd.com/server/interact/${hit[3]}/" target="_blank" rel="noopener">التفاصيل الكاملة بالإنجليزية في المصدر</a></p>` :
            `<p class="small mb0">لا يوجد تداخل مسجل بين هذين الدواءين في القاعدة. غياب السجل لا يعني الأمان.</p>`}
        </div>
        ${anyMajor ? emergencyBlock([
          { name: drugNamePlain(a), y: xa && xa.y },
          { name: drugNamePlain(b), y: xb && xb.y }
        ]) : ""}
        ${pregnancyBlock(xa && xa.x, xa && xa.y)}
        ${pregnancyBlock(xb && xb.x, xb && xb.y)}
        <div class="pair-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-print-pair>طباعة السجل</button>
          <a class="btn btn-ghost btn-sm" data-report-pair href="#" target="_blank" rel="noopener">أبلغ عن خطأ</a>
          <a class="btn btn-ghost btn-sm" data-report-mail href="#">أو بالبريد</a>
        </div>
        <p class="small muted mb0">درجة الخطر كما وردت في المصدر. راجع النشرة المعتمدة قبل القرار.</p>
      </div>`;
  }

  function printPair(a, b, hit, xa, xb) {
    const level = hit ? hit[1] : 0;
    const s = sev(level);
    const mech = hit ? PharmaWise.mechanisms(hit[2]) : [];
    const x = (xa && xa.x) || (xb && xb.x) || null;
    const y = (xa && xa.y) || (xb && xb.y) || null;
    const pregEn = (x && x.p) || (y && y.p) || "";
    const pregAr = (x && x.pa) || "";
    const status = pregEn ? pregStatus(pregEn, x && x.cat) : null;
    const emergency = [xa, xb].map((e, i) => ({ name: drugNamePlain(i ? b : a), y: e && e.y })).filter((e) => e.y && e.y.o);
    PharmaWise.printSheet(`
      <div class="ps-head">
        <p class="ps-brand">PHARMAWISE · azzubair.ly/pharmawise</p>
        <h1>سجل تداخل دوائي</h1>
        <p class="ps-meta">${esc(drugNamePlain(a))} مع ${esc(drugNamePlain(b))}</p>
      </div>
      <p><strong>درجة الخطر:</strong> ${s.glyph} ${s.ar} (${s.en})</p>
      <p><strong>ماذا تفعل:</strong> ${s.action}</p>
      <p><strong>طريقة التداخل:</strong> ${mech.length ? mech.map((m) => m.ar + " / " + m.en).join("، ") : "غير محددة في السجل"}</p>
      ${status ? `<h2>الحمل والرضاعة</h2><p><strong>${status.label}${x && x.cat ? ` (فئة LNF ${esc(x.cat)})` : ""}.</strong> ${pregAr ? esc(cut(pregAr, 600)) : `${esc(cut(pregEn, 600))} <span class="ps-meta">(نص إنجليزي)</span>`}</p>` : ""}
      ${emergency.length ? `<h2>ماذا تفعل في الطوارئ</h2>${emergency.map((e) => {
        const body = e.y.oa ? cut(e.y.oa, 700) : `${cut(e.y.o, 700)} (نص إنجليزي)`;
        return `<p><strong>${esc(e.name)}:</strong> ${esc(body)}</p>`;
      }).join("")}` : ""}
      <h2>المصادر</h2>
      <p>DDInter 2.0 (CC BY-NC-SA 4.0)، الوثيقة: https://ddinter2.scbdd.com/server/interact/${hit ? hit[3] : ""}/<br>
      ${x && x.u ? `الدليل الوطني الليبي للأدوية: ${esc(x.u)}<br>` : ""}
      ${y && y.s ? `ملصق FDA: https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${esc(y.s)}<br>` : ""}
      تاريخ البيانات: تغطية حتى ${esc((window.PW_META && window.PW_META.cutoff) || "2023-05")}.</p>
      <p class="ps-meta">العربية ترجمة آلية لمقتطفات المصدر الإنجليزي عند توفرها؛ النص الإنجليزي هو المرجع. هذه الورقة أداة مساعدة وليست بديلًا عن النشرة المعتمدة أو الحكم الصيدلاني.</p>
      ${PharmaWise.printFooter()}
    `);
  }

  function wirePairActions(root, a, b, hit, xa, xb) {
    const print = root.querySelector("[data-print-pair]");
    if (print) print.addEventListener("click", () => printPair(a, b, hit, xa, xb));
    const fields = {
      "الدواء الأول": a.n,
      "الدواء الثاني": b.n,
      "الشدة": sev(hit ? hit[1] : 0).ar,
      "معرّف السجل": hit ? hit[3] : "لا يوجد"
    };
    const report = root.querySelector("[data-report-pair]");
    if (report) report.href = PharmaWise.reportUrl("خطأ في تداخل دوائي", fields);
    const mail = root.querySelector("[data-report-mail]");
    if (mail) mail.href = PharmaWise.mailtoReport("خطأ في تداخل دوائي", fields);
  }

  // ---- Printable drug interaction list ---------------------------------
  function printDrugList(drug, rows, extras) {
    const levelRows = (l) => rows.filter((r) => r[1] === l);
    const order = [3, 2, 1, 0];
    const nameOf = (row) => {
      const partner = window.PW_BY_ID && window.PW_BY_ID.get(row[0]);
      return partner ? drugNamePlain(partner) : row[0];
    };
    const labels = { 3: "شديد", 2: "متوسط", 1: "خفيف", 0: "غير محدد" };
    const drugTitle = drug.ar ? `${drug.ar} (${drug.n})` : drug.n;
    const clsAr = PharmaWise.classAr ? PharmaWise.classAr(drug.c) : "";
    const clsLabel = clsAr ? `${clsAr} (${drug.c})` : (drug.cls || drug.c || "");
    PharmaWise.printSheet(`
      <div class="ps-head">
        <p class="ps-brand">PHARMAWISE · azzubair.ly/pharmawise</p>
        <h1>تداخلات ${esc(drugTitle)}</h1>
        <p class="ps-meta">${PharmaWise.num(rows.length)} تداخلًا مسجلًا · ${drug.atc ? esc(drug.atc) : ""} ${clsLabel ? `· ${esc(clsLabel)}` : ""}</p>
      </div>
      ${order.filter((l) => levelRows(l).length).map((l) => `
        <h2>${sev(l).glyph} ${labels[l]} (${PharmaWise.num(levelRows(l).length)})</h2>
        <p>${levelRows(l).map((r) => `${esc(nameOf(r))}${PharmaWise.mechanisms(r[2]).length ? ` · ${PharmaWise.mechanisms(r[2]).map((m) => m.ar).join("، ")}` : ""}`).join(" · ")}</p>`).join("")}
      ${extras && extras.f && extras.f.length ? `<h2>مع الطعام والشراب</h2>${extras.f.map((r) => {
        const name = r[6] || r[1];
        const text = r[7] || `${cut(r[2], 260)} (نص إنجليزي)`;
        const action = r[8] || (r[3] ? `${cut(r[3], 220)} (نص إنجليزي)` : "");
        return `<p><strong>${esc(name)}:</strong> ${esc(text)}${action ? ` <strong>ماذا تفعل:</strong> ${esc(action)}` : ""}</p>`;
      }).join("")}` : ""}
      ${extras && extras.d && extras.d.length ? `<h2>مع الحالات المرضية</h2>${extras.d.map((r) => {
        const name = r[5] || r[1];
        const text = r[6] || `${cut(r[2], 260)} (نص إنجليزي)`;
        return `<p><strong>${esc(name)}:</strong> ${esc(text)}</p>`;
      }).join("")}` : ""}
      <p class="ps-meta">العربية ترجمة آلية للعناصر المعروضة عند توفرها، وإلا فالنص الإنجليزي. بيانات DDInter 2.0 (CC BY-NC-SA 4.0) بتغطية حتى ${esc((window.PW_META && window.PW_META.cutoff) || "2023-05")}. ورقة مساعدة، لا تغني عن النشرة المعتمدة.</p>
      ${PharmaWise.printFooter()}
    `);
  }

  Object.assign(PharmaWise, {
    renderDrugExtras, renderPair, wirePairActions, printPair,
    pregnancyBlock, pregStatus, emergencyGroup, printDrugList
  });
})();
