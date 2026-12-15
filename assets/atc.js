/* PharmaWise — ATC browser. */
(() => {
  const AR = {
    A: "الجهاز الهضمي والاستقلاب",
    B: "الدم والأعضاء المكونة للدم",
    C: "الجهاز القلبي الوعائي",
    D: "الأدوية الجلدية",
    G: "الجهاز البولي التناسلي والهرمونات الجنسية",
    H: "مستحضرات هرمونية جهازية",
    J: "مضادات العدوى الجهازية",
    L: "مضادات الأورام ومعدلات المناعة",
    M: "الجهاز العضلي الهيكلي",
    N: "الجهاز العصبي",
    P: "مضادات الطفيليات ومبيدات الحشرات",
    R: "الجهاز التنفسي",
    S: "أعضاء الحس",
    V: "متنوعات",
    U: "غير مصنفة"
  };

  let tree = {};
  let drugs = [];
  let byId = new Map();
  let filter = "";

  const $ = (s) => document.querySelector(s);

  function count(node) {
    let n = node.drugs.length;
    for (const key in node.children) n += count(node.children[key]);
    return n;
  }

  function drugLink(id) {
    const d = byId.get(id);
    if (!d) return "";
    const hay = (d.n + " " + (d.ar || "") + " " + (d.s || []).join(" ")).toLowerCase();
    if (filter && !hay.includes(filter)) return "";
    return `<a class="atc-drug" href="${PharmaWise.ROOT}interactions/?drug=${encodeURIComponent(d.n)}">
      <span class="ltr">${d.n}</span>${d.ar ? `<span class="atc-ar">${d.ar}</span>` : ""}
    </a>`;
  }

  function renderNode(node, depth, openDefault) {
    const kids = Object.values(node.children).sort((a, b) => a.code.localeCompare(b.code));
    const links = node.drugs.map(drugLink).filter(Boolean).join("");
    const hasMatchingDrug = filter ? linkCount(node) > 0 : true;
    if (filter && !hasMatchingDrug) return "";

    if (depth <= 2 && kids.length) {
      const total = count(node);
      const summary = depth === 0
        ? `<span class="atc-code mono">${node.code}</span>
           <span class="atc-title"><span class="atc-ar-name">${AR[node.code] || node.name}</span><span class="atc-name">${node.name}</span></span>
           <span class="atc-count tnum">${PharmaWise.num(total)} دواء</span>`
        : `<span class="atc-code mono">${node.code}</span>
           <span class="atc-name">${node.name}</span>
           <span class="atc-count tnum">${PharmaWise.num(total)} دواء</span>`;
      return `<details class="atc-node atc-l${depth}" ${openDefault ? "open" : ""}>
        <summary>
          ${summary}
        </summary>
        <div class="atc-children">
          ${kids.map((k) => renderNode(k, depth + 1, false)).join("")}
          ${links ? `<div class="atc-drugs">${links}</div>` : ""}
        </div>
      </details>`;
    }

    const list = links ? `<div class="atc-drugs">${links}</div>` : "";
    return `<details class="atc-node atc-l${depth}" ${openDefault ? "open" : ""}>
      <summary>
        <span class="atc-code mono">${node.code}</span>
        <span class="atc-name">${node.name}</span>
        <span class="atc-count tnum">${node.drugs.length}</span>
      </summary>
      ${list}
      ${kids.map((k) => renderNode(k, depth + 1, false)).join("")}
    </details>`;
  }

  function linkCount(node) {
    let n = 0;
    for (const id of node.drugs) {
      const d = byId.get(id);
      if (d && (d.n + " " + (d.ar || "") + " " + (d.s || []).join(" ")).toLowerCase().includes(filter)) n++;
    }
    for (const key in node.children) n += linkCount(node.children[key]);
    return n;
  }

  function render() {
    const root = Object.values(tree).sort((a, b) => a.code.localeCompare(b.code));
    $("#atc-tree").innerHTML = root.map((node, i) => renderNode(node, 0, i === 2)).join("");
    $("#atc-empty").hidden = !filter || $("#atc-tree").textContent.trim() !== "";
  }

  async function boot() {
    [tree, drugs] = await Promise.all([
      fetch(`${PharmaWise.DATA}atc.json`).then((r) => r.json()),
      PharmaWise.loadIndex()
    ]);
    byId = new Map(drugs.map((d) => [d.i, d]));
    render();

    const input = $("#atc-filter");
    input.addEventListener("input", () => {
      filter = input.value.trim().toLowerCase();
      render();
    });

    const search = $("#atc-search");
    const panel = $("#atc-search-results");
    PharmaWise.mountSearch(search, panel, (d) => {
      location.href = `${PharmaWise.ROOT}interactions/?drug=${encodeURIComponent(d.n)}`;
    });

    $("#expand-all").addEventListener("click", () => document.querySelectorAll("#atc-tree details").forEach((d) => (d.open = true)));
    $("#collapse-all").addEventListener("click", () => document.querySelectorAll("#atc-tree details").forEach((d) => (d.open = false)));
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
