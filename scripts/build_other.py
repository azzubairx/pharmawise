#!/usr/bin/env python3
"""Build the published extras dataset from cached DDInter, LNF and openFDA data.

Outputs
-------
data/other/<drugId>.json   food, disease, duplication and label records for one drug
data/diseases.json         disease picker for the polypharmacy checker
data/foods.json            food names present in the DFI records
data/brands.json           brand name index (LNF Libyan products + openFDA brands)
data/lnf.json              matched Libyan formulary entries (audit copy)
data/labels.json           matched openFDA label entries (audit copy)

Run after scripts/fetch_other.py, scripts/fetch_lnf.py and scripts/fetch_labels.py.
"""

from __future__ import annotations

import difflib
import html
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data"
OTHER = OUT / "other"
OTHER.mkdir(exist_ok=True)


# INN and USAN often differ by more than a salt suffix: paracetamol against
# acetaminophen, salbutamol against albuterol. Without this bridge the Libyan
# formulary, which uses INN, would match almost nothing in DDInter.
ALIASES = {
    "paracetamol": "acetaminophen",
    "adrenaline": "epinephrine",
    "noradrenaline": "norepinephrine",
    "salbutamol": "albuterol",
    "frusemide": "furosemide",
    "lignocaine": "lidocaine",
    "rifampicin": "rifampin",
    "amoxycillin": "amoxicillin",
    "pethidine": "meperidine",
    "hyoscine": "scopolamine",
    "chlorphenamine": "chlorpheniramine",
    "colestyramine": "cholestyramine",
    "oestradiol": "estradiol",
    "glyceryl trinitrate": "nitroglycerin",
    "thyroxine": "levothyroxine",
    "phytomenadione": "phytonadione",
    "colecalciferol": "cholecalciferol",
    "ciclosporin": "cyclosporine",
    "cefalexin": "cephalexin",
    "cefalotin": "cephalothin",
    "cefuroxime axetil": "cefuroxime",
    "cefpodoxime proxetil": "cefpodoxime",
    "beclometasone": "beclomethasone",
    "clomifene": "clomiphene",
    "sulphadiazine": "sulfadiazine",
    "sulphasalazine": "sulfasalazine",
    "suxamethonium": "succinylcholine",
    "benzylpenicillin": "penicillin g",
    "phenoxymethylpenicillin": "penicillin v",
    "aluminium hydroxide": "aluminum hydroxide",
    "sodium cromoglicate": "cromolyn sodium",
    "ispaghula": "psyllium",
    "levonorgestrel": "levonorgestrel",
    "ethinylestradiol": "ethinyl estradiol",
    "medroxyprogesterone": "medroxyprogesterone",
    "sodium valproate": "valproic acid",
    "valproate sodium": "valproic acid",
    "amlodipine": "amlodipine",
    "folic acid": "folic acid",
    "cyanocobalamin": "cyanocobalamin",
    "hydroxocobalamin": "hydroxocobalamin",
    "vitamin b12": "cyanocobalamin",
    "cholecalciferol": "cholecalciferol",
}

SALT = (
    r"hydrochloride|hydrobromide|sodium|potassium|calcium|magnesium|sulfate|sulphate|"
    r"tartrate|maleate|fumarate|succinate|citrate|mesylate|besylate|besilate|"
    r"phosphate|acetate|dihydrate|monohydrate|hydrate|axetil|proxetil|propionate|"
    r"dipropionate|valerate|furoate|olamine|tromethamine|gluconate|nitrate|"
    r"hydrobromide|bitartrate|pamoate|embonate|stearate|as|the|and"
)


def norm(name: str) -> str:
    name = name.split("(")[0]
    name = name.lower()
    name = re.sub(r"[^a-z0-9]+", " ", name)
    name = re.sub(rf"\b({SALT})\b", " ", name)
    name = re.sub(r"\s+", " ", name).strip()
    return ALIASES.get(name, name)


# The formulary's Type column, rendered in Arabic; unknown values pass through.
PRODUCT_TYPES = {
    "generic": "مثيل",
    "reference": "مرجعي",
    "originator": "مبتكر",
    "reference (originator)": "مرجعي مبتكر",
    "generic (biosimilar)": "مثيل حيوي",
    "biosimilar": "حيوي مثيل",
    "combination": "مركب",
    "cosmetic": "تجميلي",
}


def load_json(path: Path, default):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def tidy_label(text: str) -> str:
    """Drop the label's own section numbering, which reads as noise in a record."""
    text = re.sub(r"\s+", " ", (text or "").strip())
    headings = (
        "use in specific populations", "pregnancy and lactation", "usage in pregnancy",
        "use in pregnancy", "pregnancy", "lactation", "nursing mothers",
        "overdosage", "risk summary",
    )
    for _ in range(4):
        before = text
        text = re.sub(r"^\d+(?:\.\d+)*\s+", "", text)
        for head in headings:
            m = re.match(rf"^{re.escape(head)}\s*:?\s*", text, re.I)
            if m:
                text = text[m.end():]
                break
        if text == before:
            break
    text = re.sub(r"\s+([.,;:])", r"\1", text)
    return text.strip()


# ---- Arabic rendering ------------------------------------------------------
# Extra Arabic fields are produced with DeepL Free and reviewed for script and
# tanwin placement. They are display aids only; the English source stays the
# clinical reference. See scripts/extra_ar.json and scripts/README.md.
TRANSLATIONS = load_json(ROOT / "scripts" / "extra_ar.json", {})


def norm_space(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def cut_source(text: str, limit: int) -> str:
    """Mirror the cut() helper in assets/record.js for lookup keys."""
    t = norm_space(text)
    if len(t) <= limit:
        return t
    head = t[:limit]
    stop = max(head.rfind(". "), head.rfind("; "))
    return (head[:stop + 1] if stop > limit * 0.55 else head) + "…"


def tr(bucket: str, text: str) -> str:
    return TRANSLATIONS.get(bucket, {}).get(norm_space(text), "")


def main() -> None:
    drugs = json.loads((OUT / "drugs.json").read_text(encoding="utf-8"))
    by_name = {}
    for d in drugs:
        by_name.setdefault(norm(d["n"]), d["i"])

    # ---- Libyan National Formulary -------------------------------------
    keys = list(by_name)

    def match_lnf(raw_name: str) -> str | None:
        # A fixed combination maps to its first ingredient: a product that
        # contains amoxicillin is still found by searching amoxicillin.
        first = re.split(r"\s*(?:/|\+|;|,)\s*", raw_name.split("(")[0])[0]
        n = norm(first)
        if not n:
            return None
        if n in by_name:
            return by_name[n]
        best = None
        for candidate, did in by_name.items():
            if len(candidate) < 5:
                continue
            if n.startswith(candidate) or candidate.startswith(n):
                if best is None or len(candidate) > len(best[0]):
                    best = (candidate, did)
        if best:
            return best[1]
        # Alendronate against alendronic acid, valproate against valproic acid:
        # the same salt written as the acid and as the base.
        if n.endswith("ate"):
            acid = norm(n[:-3] + "ic acid")
            if acid in by_name:
                return by_name[acid]
        if n.endswith("ic acid"):
            salt = norm(n[:-8] + "ate")
            if salt in by_name:
                return by_name[salt]
        # A salt or ester prefix in front of the parent name, as in
        # "benzathine benzylpenicillin" or "betamethasone valerate".
        for token in sorted(n.split(), key=len, reverse=True):
            if len(token) >= 6 and token in by_name:
                return by_name[token]
        close = difflib.get_close_matches(n, keys, n=1, cutoff=0.9)
        return by_name[close[0]] if close else None

    lnf_items: dict[str, dict] = {}
    lnf_unmatched: list[str] = []
    lnf_parsed = 0
    lnf_blocked = 0
    for path in sorted((RAW / "lnf").glob("*.html")):
        page = path.read_text(encoding="utf-8", errors="replace")
        # The formulary started serving a browser check mid-crawl; those pages
        # carry the site header instead of a monograph and must be skipped.
        if 'id="site"' in page[:4000] or "browser-check" in page[:800]:
            lnf_blocked += 1
            continue
        lnf_parsed += 1
        title = re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S)
        name = re.sub(r"<[^>]+>", " ", title.group(1)).strip() if title else path.stem
        name = re.sub(r"\s+", " ", name)
        # The site truncates long headings mid-parenthesis: "Adrenaline (Epinephrine".
        if "(" in name and ")" not in name.split("(")[-1]:
            name = name.split("(")[0].strip()

        preg = ""
        m = re.search(r'id="pregnancy_lactation".*?<div class="body[^"]*">(.*?)</div>', page, re.S)
        if m:
            preg = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", m.group(1))).strip()

        brands = []
        m = re.search(r"Available Products.*?</table>", page, re.S)
        if m:
            for row in re.findall(r"<tr>(.*?)</tr>", m.group(0), re.S):
                cells = [
                    html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c))).strip()
                    for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
                ]
                if len(cells) >= 6 and cells[3] and "no generic" not in cells[3].lower():
                    kind = PRODUCT_TYPES.get(cells[2].strip().lower(), cells[2].strip())
                    brands.append(
                        {"t": kind, "b": cells[3], "m": cells[4], "s": cells[5], "c": cells[6] if len(cells) > 6 else ""}
                    )

        did = match_lnf(name)
        if not did:
            lnf_unmatched.append(name)
            continue
        cat = ""
        cm = re.search(r"Pregnancy:\s*Category\s*([A-DX])", preg)
        if cm:
            cat = cm.group(1)
        entry = lnf_items.setdefault(
            did, {"n": name, "p": preg, "cat": cat, "u": f"https://www.lnf.ly/drugs/{path.stem}", "b": []}
        )
        for brand in brands:
            if brand["b"].lower() not in {x["b"].lower() for x in entry["b"]}:
                entry["b"].append(brand)

    # ---- openFDA labels -------------------------------------------------
    labels: dict[str, dict] = {}
    for path in (RAW / "labels").glob("*.json"):
        data = load_json(path, {})
        if data.get("pregnancy") or data.get("lactation") or data.get("overdosage"):
            labels[path.stem] = data
    label_sections = load_json(RAW / "label_sections.json", {})

    def clean_brand(name: str) -> str:
        name = html.unescape(name or "")
        name = re.sub(r"[®™©]", "", name)
        name = re.sub(r"\s+", " ", name).strip(" -–—.")
        return name

    def usable_brand(name: str, generic: str) -> bool:
        if not name or len(name) < 3 or len(name) > 24:
            return False
        if not re.search(r"[A-Za-z]", name):
            return False
        # A combination brand is a product, not a synonym for one ingredient,
        # and homeopathic potencies or kit packs carry no single active drug.
        if re.search(r"[/,&+]|\band\b|\bwith\b|\bplus\b", name, re.I):
            return False
        if re.search(r"\b\d+\s?[XC]\b", name):
            return False
        if re.search(r"\b(kit|pak|pack)\b", name, re.I):
            return False
        if len(name.split()) > 3:
            return False
        return norm(name) != norm(generic)

    # ---- per-drug extras -------------------------------------------------
    stats = Counter()
    foods: set[str] = set()
    diseases: dict[str, dict] = {}
    brand_rows: list[list[str]] = []
    seen_brands: set[tuple[str, str]] = set()

    for drug in drugs:
        did = drug["i"]
        raw = load_json(RAW / "other" / f"{did}.json", {})
        food = []
        for r in raw.get("food", []):
            name = r.get("foodName", "")
            text = r.get("newInteraction", "")
            action = r.get("newManagement", "")
            food.append([
                int(r.get("level") or 0), name, text, action,
                len([x for x in (r.get("references") or "").split("|") if x.strip()]),
                r.get("interaction_id"),
                tr("foodNames", name),
                tr("foodTexts", cut_source(text, 420)),
                tr("foodActions", cut_source(action, 420)) if action else "",
            ])
        dis = []
        for r in raw.get("dis", []):
            name = r.get("diseaseName", "")
            text = r.get("text", "")
            dis.append([
                int(r.get("level") or 0), name, text,
                len([x for x in (r.get("references") or "").split("|") if x.strip()]),
                r.get("interaction_id"),
                tr("diseaseNames", name),
                tr("diseaseTexts", cut_source(text, 420)),
            ])
        dup = [
            {"t": r.get("drugmulti_trade", ""), "i": r.get("drugmulti", ""),
             "c": r.get("drugtype", ""), "ca": tr("dupClasses", r.get("drugtype", "")),
             "w": r.get("warning", ""), "n": r.get("note", "")}
            for r in raw.get("multi", [])
        ]
        for row in food:
            foods.add(row[1])
        for row in dis:
            diseases.setdefault(row[1], {"n": row[1], "a": tr("diseaseNames", row[1]), "c": 0})["c"] += 1

        lnf = lnf_items.get(did)
        label = labels.get(did)
        payload: dict = {}
        if food:
            payload["f"] = food
            stats["dfi"] += len(food)
            stats["dfi_drugs"] += 1
        if dis:
            payload["d"] = dis
            stats["ddsi"] += len(dis)
            stats["ddsi_drugs"] += 1
        if dup:
            payload["m"] = dup
            stats["dup"] += len(dup)
            stats["dup_drugs"] += 1
        if lnf:
            lnf_out = dict(lnf)
            preg_ar = tr("xPreg", lnf.get("p", ""))
            if preg_ar:
                lnf_out["pa"] = preg_ar
            payload["x"] = lnf_out
            stats["lnf"] += 1
            for brand in lnf["b"]:
                name = clean_brand(brand["b"])
                if not usable_brand(name, drug["n"]):
                    continue
                key = (name.lower(), did)
                if key not in seen_brands:
                    seen_brands.add(key)
                    brand_rows.append([name, did, "lnf", brand.get("m", ""), brand.get("s", ""), brand.get("c", "")])
        if label:
            overdose = tidy_label(label.get("overdosage", ""))
            y_out = {
                "p": tidy_label(label.get("pregnancy", "")),
                "l": tidy_label(label.get("lactation", "")),
                "o": overdose,
                "s": label.get("set_id", ""),
                "d": label.get("effective_time", ""),
            }
            overdose_ar = tr("yOverdose", cut_source(overdose, 520))
            if overdose_ar:
                y_out["oa"] = overdose_ar
            extra = label_sections.get(label.get("set_id", ""), {})
            extra_keys = [k for k in ("bw", "iu", "da", "ct", "wc", "di") if extra.get(k)]
            if extra_keys:
                for key in extra_keys:
                    y_out[key] = extra[key]
                stats["label_sections"] += 1
            payload["y"] = y_out
            stats["labels"] += 1
            for brand in label.get("brands", [])[:8]:
                name = clean_brand(brand)
                if not usable_brand(name, drug["n"]):
                    continue
                key = (name.lower(), did)
                if key not in seen_brands:
                    seen_brands.add(key)
                    brand_rows.append([name, did, "fda", "", "", ""])
        if payload:
            (OTHER / f"{did}.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    (OUT / "diseases.json").write_text(
        json.dumps(sorted(({"n": k, "a": v.get("a", ""), "c": v["c"]} for k, v in diseases.items()), key=lambda x: x["n"]),
                   ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "foods.json").write_text(json.dumps(sorted(foods), ensure_ascii=False), encoding="utf-8")
    class_ar = {
        c: ar
        for c, ar in (
            (norm_space(d.get("c", "")), TRANSLATIONS.get("drugClasses", {}).get(norm_space(d.get("c", "")), ""))
            for d in drugs if d.get("c")
        )
        if ar
    }
    (OUT / "classes_ar.json").write_text(json.dumps(class_ar, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "brands.json").write_text(json.dumps(brand_rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "lnf.json").write_text(json.dumps({"matched": lnf_items, "unmatched": lnf_unmatched},
                                             ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "labels.json").write_text(json.dumps(labels, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    meta_path = OUT / "meta.json"
    meta = load_json(meta_path, {})
    meta.update({
        "edition": "2026-12-15",
        "siteUpdated": "2026-12-21",
        "cutoff": "2023-05",
        "snapshot": "2026-12-15",
        "lnfParsed": lnf_parsed,
        "lnfBlocked": lnf_blocked,
        "lnfUnmatched": len(lnf_unmatched),
        "labelSectionCovered": stats["label_sections"],
        "dfiCount": stats["dfi"],
        "dfiDrugs": stats["dfi_drugs"],
        "ddsiCount": stats["ddsi"],
        "ddsiDrugs": stats["ddsi_drugs"],
        "dupCount": stats["dup"],
        "dupDrugs": stats["dup_drugs"],
        "brandCount": len(brand_rows),
        "lnfBrands": sum(1 for r in brand_rows if r[2] == "lnf"),
        "fdaBrands": sum(1 for r in brand_rows if r[2] == "fda"),
        "lnfCovered": stats["lnf"],
        "labelCovered": stats["labels"],
        "foodCount": len(foods),
        "diseaseCount": len(diseases),
    })
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(dict(stats), ensure_ascii=False))
    print("brands", len(brand_rows), "foods", len(foods), "diseases", len(diseases), "lnf unmatched", len(lnf_unmatched))


if __name__ == "__main__":
    main()
