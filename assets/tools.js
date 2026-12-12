/* PharmaWise — clinical calculators. */
(() => {
  const $ = (id) => document.getElementById(id);
  const val = (id) => {
    const v = parseFloat(($(id) || {}).value);
    return Number.isFinite(v) ? v : null;
  };
  const num = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "—");
  const set = (id, html, bad = false) => {
    const box = $(id);
    if (!box) return;
    box.innerHTML = html;
    box.classList.toggle("is-bad", bad);
  };
  const listen = (ids, fn) => ids.forEach((id) => {
    const node = $(id);
    if (node) node.addEventListener("input", fn);
    if (node && node.tagName === "SELECT") node.addEventListener("change", fn);
  });

  function bmi() {
    const w = val("bmi-w"), h = val("bmi-h");
    if (!w || !h) return set("bmi-out", '<span class="muted">أدخل الوزن والطول.</span>');
    const v = w / Math.pow(h / 100, 2);
    const label = v < 18.5 ? "نقص وزن" : v < 25 ? "وزن طبيعي" : v < 30 ? "زيادة وزن" : v < 35 ? "سمنة درجة أولى" : v < 40 ? "سمنة درجة ثانية" : "سمنة درجة ثالثة";
    set("bmi-out", `<b class="calc-value">${num(v)}</b> <span class="calc-unit">kg/m²</span><span class="calc-tag">${label}</span>`);
  }

  function bsa() {
    const w = val("bsa-w"), h = val("bsa-h");
    if (!w || !h) return set("bsa-out", '<span class="muted">أدخل الوزن والطول.</span>');
    set("bsa-out", `<b class="calc-value">${num(Math.sqrt((h * w) / 3600), 2)}</b> <span class="calc-unit">m²</span>`);
  }

  function ibw() {
    const h = val("ibw-h"), sex = $("ibw-sex").value;
    if (!h) return set("ibw-out", '<span class="muted">أدخل الطول.</span>');
    const inches = h / 2.54;
    const base = sex === "f" ? 45.5 : 50;
    const v = base + 2.3 * Math.max(0, inches - 60);
    set("ibw-out", `<b class="calc-value">${num(v)}</b> <span class="calc-unit">kg</span><span class="calc-note">صيغة Devine. تُستخدم لتقدير الوزن المثالي، لا كهدف علاجي.</span>`);
  }

  function crcl() {
    const age = val("crcl-age"), wt = val("crcl-w"), scr = val("crcl-scr");
    const sex = $("crcl-sex").value, basis = $("crcl-basis").value;
    if (!age || !wt || !scr || age < 18) return set("crcl-out", '<span class="muted">أدخل العمر (18 سنة أو أكثر) والوزن والكرياتينين.</span>');
    let w = wt;
    let note = "الوزن الفعلي";
    if (basis !== "actual") {
      const inches = val("crcl-h") ? val("crcl-h") / 2.54 : null;
      if (!inches) return set("crcl-out", '<span class="muted">أدخل الطول لحساب الوزن المثالي أو المعدل.</span>');
      const ibwv = (sex === "f" ? 45.5 : 50) + 2.3 * Math.max(0, inches - 60);
      w = basis === "ideal" ? ibwv : ibwv + 0.4 * (wt - ibwv);
      note = basis === "ideal" ? "الوزن المثالي (Devine)" : "الوزن المعدل (0.4 × الفرق)";
      if (w <= 0) return set("crcl-out", '<span class="muted">الوزن المحسوب غير صالح؛ راجع القيم.</span>');
    }
    const v = ((140 - age) * w * (sex === "f" ? 0.85 : 1)) / (72 * scr);
    const stage = v >= 90 ? "طبيعي أو مرتفع" : v >= 60 ? "قصور خفيف" : v >= 30 ? "قصور متوسط" : v >= 15 ? "قصور شديد" : "فشل كلوي";
    set("crcl-out", `<b class="calc-value">${num(v)}</b> <span class="calc-unit">mL/min</span><span class="calc-tag">${stage}</span><span class="calc-note">الوزن المستخدم: ${note} (${num(w)} kg).</span>`);
  }

  function egfr() {
    const age = val("egfr-age"), scr = val("egfr-scr"), sex = $("egfr-sex").value;
    if (!age || !scr || age < 18) return set("egfr-out", '<span class="muted">أدخل العمر (18 سنة أو أكثر) والكرياتينين.</span>');
    const k = sex === "f" ? 0.7 : 0.9;
    const a = sex === "f" ? -0.241 : -0.302;
    const ratio = scr / k;
    const v = 142 * Math.pow(Math.min(ratio, 1), a) * Math.pow(Math.max(ratio, 1), -1.2) * Math.pow(0.9938, age) * (sex === "f" ? 1.012 : 1);
    const g = v >= 90 ? "G1" : v >= 60 ? "G2" : v >= 45 ? "G3a" : v >= 30 ? "G3b" : v >= 15 ? "G4" : "G5";
    set("egfr-out", `<b class="calc-value">${num(v, 0)}</b> <span class="calc-unit">mL/min/1.73m²</span><span class="calc-tag">${g}</span><span class="calc-note">معادلة CKD-EPI 2021 بلا معامل العرق.</span>`);
  }

  function ag() {
    const na = val("ag-na"), cl = val("ag-cl"), hco3 = val("ag-hco3"), alb = val("ag-alb");
    if (!na || !cl || !hco3) return set("ag-out", '<span class="muted">أدخل الصوديوم والكلور والبيكربونات.</span>');
    let v = na - (cl + hco3);
    let extra = "";
    if (alb) {
      const corr = v + 2.5 * (4 - alb);
      extra = `<span class="calc-note">مصحح للألبومين: ${num(corr)} mmol/L</span>`;
      v = corr;
    }
    set("ag-out", `<b class="calc-value">${num(v)}</b> <span class="calc-unit">mmol/L</span><span class="calc-tag">${v > 12 ? "مرتفعة" : "داخل المدى المعتاد"}</span>${extra}`);
  }

  function ca() {
    const c = val("ca-ca"), alb = val("ca-alb");
    if (!c || !alb) return set("ca-out", '<span class="muted">أدخل الكالسيوم والألبومين.</span>');
    const v = c + 0.8 * (4 - alb);
    set("ca-out", `<b class="calc-value">${num(v, 2)}</b> <span class="calc-unit">mg/dL</span><span class="calc-tag">مصحح للألبومين</span>`);
  }

  const CONV = {
    "glucose-mg": [0.0555, "mg/dL", "mmol/L"],
    "glucose-mmol": [18.018, "mmol/L", "mg/dL"],
    "creat-mg": [88.4, "mg/dL", "µmol/L"],
    "creat-umol": [0.0113, "µmol/L", "mg/dL"],
    "chol-mg": [0.02586, "mg/dL", "mmol/L"],
    "chol-mmol": [38.67, "mmol/L", "mg/dL"],
    "tg-mg": [0.01129, "mg/dL", "mmol/L"],
    "tg-mmol": [88.57, "mmol/L", "mg/dL"],
    "bili-mg": [17.1, "mg/dL", "µmol/L"],
    "bili-umol": [0.0585, "µmol/L", "mg/dL"],
    "weight-lb": [0.4536, "lb", "kg"],
    "weight-kg": [2.2046, "kg", "lb"],
    "temp-f": [5 / 9, "°F", "°C"],
    "temp-c": [9 / 5, "°C", "°F"]
  };
  function conv() {
    const key = $("conv-type").value;
    const v = val("conv-value");
    const [f, from, to] = CONV[key];
    if (v === null) return set("conv-out", '<span class="muted">أدخل القيمة.</span>');
    let outv = v * f;
    if (key === "temp-f") outv = (v - 32) * 5 / 9;
    if (key === "temp-c") outv = v * 9 / 5 + 32;
    set("conv-out", `<b class="calc-value">${num(outv, key.startsWith("temp") ? 1 : 2)}</b> <span class="calc-unit">${to}</span><span class="calc-note">من ${from}</span>`);
  }

  function drip() {
    const vol = val("drip-vol"), hours = val("drip-h"), factor = val("drip-factor");
    if (!vol || !hours || hours <= 0) return set("drip-out", '<span class="muted">أدخل الحجم والمدة.</span>');
    const mlh = vol / hours;
    const gtt = factor ? (vol * factor) / (hours * 60) : null;
    set("drip-out", `<b class="calc-value">${num(mlh)}</b> <span class="calc-unit">mL/h</span>${gtt ? `<span class="calc-tag">${num(gtt)} gtt/min</span>` : ""}<span class="calc-note">${factor ? `عامل التنقيط ${factor} gtt/mL.` : "أضف عامل التنقيط لحساب القطرات."}</span>`);
  }

  function peds() {
    const mgkg = val("peds-mgkg"), w = val("peds-w"), freq = val("peds-freq"), max = val("peds-max");
    if (!mgkg || !w) return set("peds-out", '<span class="muted">أدخل الجرعة لكل كيلوغرام والوزن.</span>');
    let dose = mgkg * w;
    let capped = false;
    if (max && dose > max) { dose = max; capped = true; }
    const daily = freq ? dose * freq : null;
    set("peds-out", `<b class="calc-value">${num(dose)}</b> <span class="calc-unit">mg/جرعة</span>${daily ? `<span class="calc-tag">${num(daily)} mg/يوم</span>` : ""}${capped ? '<span class="calc-note">طُبّق الحد الأعلى للجرعة.</span>' : ""}`);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const all = ["bmi-w", "bmi-h"];
    listen(all, bmi);
    listen(["bsa-w", "bsa-h"], bsa);
    listen(["ibw-h", "ibw-sex"], ibw);
    listen(["crcl-age", "crcl-w", "crcl-h", "crcl-scr", "crcl-sex", "crcl-basis"], crcl);
    listen(["egfr-age", "egfr-scr", "egfr-sex"], egfr);
    listen(["ag-na", "ag-cl", "ag-hco3", "ag-alb"], ag);
    listen(["ca-ca", "ca-alb"], ca);
    listen(["conv-type", "conv-value"], conv);
    listen(["drip-vol", "drip-h", "drip-factor"], drip);
    listen(["peds-mgkg", "peds-w", "peds-freq", "peds-max"], peds);
  });
})();
