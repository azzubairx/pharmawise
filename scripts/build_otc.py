#!/usr/bin/env python3
"""Build the OTC directory from the openFDA NDC export.

The site's interaction base is DDInter 2.0, which covers prescription and
selected non-prescription substances but not the full US OTC catalogue. This
script adds every product listed in openFDA as HUMAN OTC DRUG as a separate
directory with an explicit note that DDInter does not provide interactions for
these entries.

Inputs
------
data/raw/otc/drug-ndc-0001-of-0001.json   openFDA NDC bulk export (not in git)
data/drugs.json                           DDInter index, for cross-links
scripts/otc_ar.json                       Arabic catalogue (optional)
data/raw/otc/labels/*.json                cached openFDA label excerpts (optional)

Outputs
-------
data/otc.json           grouped OTC directory
data/otc_labels/*.json  label excerpts keyed by group slug, sharded (optional)
"""

from __future__ import annotations

import json
import re
import hashlib
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW_OTC = ROOT / "data" / "raw" / "otc"
NDC_FILE = RAW_OTC / "drug-ndc-0001-of-0001.json"
DRUGS_FILE = ROOT / "data" / "drugs.json"
AR_FILE = ROOT / "scripts" / "otc_ar.json"
OUT_FILE = ROOT / "data" / "otc.json"
LABELS_OUT_DIR = ROOT / "data" / "otc_labels"
LABELS_RAW = RAW_OTC / "labels"

# Buckets used by the filter chips. Exact FDA categories stay in the data.
BUCKETS = {
    "monograph": ["OTC MONOGRAPH DRUG", "OTC MONOGRAPH FINAL", "OTC MONOGRAPH NOT FINAL"],
    "approved": ["ANDA", "NDA", "NDA AUTHORIZED GENERIC", "BLA"],
    "homeopathic": ["UNAPPROVED HOMEOPATHIC"],
}
BUCKET_OF = {}
for key, cats in BUCKETS.items():
    for cat in cats:
        BUCKET_OF[cat] = key

BUCKET_ORDER = ["monograph", "approved", "homeopathic", "other"]

# Small words and symbols that should not be title-cased inside INN names.
KEEP_CASE = {
    "DNA", "RNA", "UV", "USP", "HCL", "HBR", "SPF", "PABA", "DHA", "EPA", "ALA",
    "BHA", "BHT", "DEET", "PEG", "PVP", "FD&C", "D&C", "DL", "L", "D", "C", "B",
    "A", "E", "K", "P", "N", "H", "S", "X", "IR", "ER", "XR", "XL", "COQ10",
}

# Common INN/USAN bridges to DDInter names. Only entries verified against
# data/drugs.json are listed; a missing bridge simply means no cross-link.
SYNONYMS = {
    "aspirin": "acetylsalicylic acid",
    "alcohol": "ethanol",
    "vitamin c": "ascorbic acid",
    "sennosides": "senna leaf",
    "hyoscine": "scopolamine",
    "polyethylene glycol 3350": "polyethylene glycol (3350)",
    "povidone iodine": "povidone iodine",
    "ferrous sulfate": "ferrous sulfate",
    "cholecalciferol": "cholecalciferol",
    "vitamin d3": "cholecalciferol",
    "vitamin d2": "ergocalciferol",
    "vitamin b12": "cyanocobalamin",
    "vitamin b6": "pyridoxine",
    "vitamin b1": "thiamine",
    "vitamin b2": "riboflavin",
    "vitamin b3": "niacin",
    "vitamin e": "vitamin e",
    "vitamin a": "vitamin a",
}

# Salt suffixes that may follow a base INN on an OTC label.
SALT_SUFFIX = (
    "hydrochloride|hydrobromide|sulfate|sulphate|tartrate|maleate|fumarate|"
    "succinate|citrate|mesylate|besylate|besilate|phosphate|acetate|"
    "dihydrate|monohydrate|hydrate|gluconate|nitrate|bromide|sodium|"
    "potassium|calcium|zinc"
)


def clean_ing(value: str) -> str:
    text = re.sub(r"\s+", " ", (value or "").strip()).upper()
    return text


def norm_en(value: str) -> str:
    text = (value or "").lower()
    text = re.sub(r"\([^)]*\)", " ", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def title_en(value: str) -> str:
    def repl(match: re.Match[str]) -> str:
        word = match.group(0)
        upper = word.upper()
        if upper in KEEP_CASE or len(upper) <= 2:
            return upper
        return word[:1].upper() + word[1:].lower()

    return re.sub(r"[A-Za-z]+", repl, value or "").strip()


def slug_for(key: str, primary: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", (primary or "otc").lower()).strip("-")[:42].strip("-")
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:7]
    return f"{base or 'otc'}-{digest}"


def group_key(product: dict) -> tuple[str, list[str]]:
    """Return the grouping key and cleaned active ingredients for one NDC product."""
    raw_ings = []
    for ai in product.get("active_ingredients") or []:
        name = clean_ing(ai.get("name") or "")
        if name:
            raw_ings.append(name)
    ings = sorted(set(raw_ings))
    if ings:
        return "|".join(ings), ings
    generic = re.sub(r"\s+", " ", (product.get("generic_name") or "").strip())
    brand = re.sub(r"\s+", " ", (product.get("brand_name") or "").strip())
    if generic:
        return "gen|" + generic.lower(), ings
    if brand:
        return "brand|" + brand.lower(), ings
    return "other|" + str(product.get("product_ndc") or ""), ings


def drug_lookup(rows: list[dict]) -> tuple[dict[str, dict], dict[str, dict]]:
    """Index DDInter names by exact normalised form and by salt-stripped form."""
    exact: dict[str, dict] = {}
    base: dict[str, dict] = {}
    for row in rows:
        name = row.get("n") or ""
        n = norm_en(name)
        if not n:
            continue
        # Prefer the plain non-route-qualified entry when both exist.
        if n not in exact or ("(" not in name and "(" in exact[n]["n"]):
            exact[n] = row
        stripped = re.sub(rf"\s+({SALT_SUFFIX})$", "", n).strip()
        stripped = SYNONYMS.get(stripped, stripped)
        if stripped and stripped not in base:
            base[stripped] = row
    for alias, target in SYNONYMS.items():
        t = norm_en(target)
        if t in exact and alias not in exact:
            exact[alias] = exact[t]
        if t in base:
            base[alias] = base[t]
    return exact, base


def match_drug(ingredient: str, exact: dict[str, dict], base: dict[str, dict]) -> dict | None:
    n = norm_en(ingredient)
    if not n:
        return None
    for candidate in (n, SYNONYMS.get(n, ""), re.sub(rf"\s+({SALT_SUFFIX})$", "", n).strip()):
        if candidate and candidate in exact:
            return exact[candidate]
    stripped = re.sub(rf"\s+({SALT_SUFFIX})$", "", n).strip()
    stripped = SYNONYMS.get(stripped, stripped)
    if stripped in base:
        return base[stripped]
    return None


def main() -> None:
    if not NDC_FILE.exists():
        raise SystemExit(f"Missing {NDC_FILE}. Run scripts/fetch_otc.py first.")
    ar = json.loads(AR_FILE.read_text(encoding="utf-8")) if AR_FILE.exists() else {}
    cat_ar = ar.get("cats", {})
    form_ar = ar.get("forms", {})
    route_ar = ar.get("routes", {})
    ing_ar = ar.get("ings", {})

    export = json.loads(NDC_FILE.read_text(encoding="utf-8"))
    results = export.get("results", [])
    otc = [r for r in results if r.get("product_type") == "HUMAN OTC DRUG"]

    drugs = json.loads(DRUGS_FILE.read_text(encoding="utf-8")) if DRUGS_FILE.exists() else []
    exact_drug, base_drug = drug_lookup(drugs)

    groups: dict[str, dict] = {}
    cat_counts: Counter[str] = Counter()
    form_counts: Counter[str] = Counter()
    route_counts: Counter[str] = Counter()
    ing_counts: Counter[str] = Counter()

    for product in otc:
        key, ings = group_key(product)
        ings = tuple(ings)
        generic = re.sub(r"\s+", " ", (product.get("generic_name") or "").strip())
        brand = re.sub(r"\s+", " ", (product.get("brand_name") or "").strip())

        form = re.sub(r"\s+", " ", (product.get("dosage_form") or "").strip().upper())
        route = "/".join(sorted(set(r.strip().upper() for r in (product.get("route") or []) if r and r.strip())))
        cat = (product.get("marketing_category") or "").strip()
        bucket = BUCKET_OF.get(cat, "other")

        group = groups.get(key)
        if group is None:
            group = {
                "key": key,
                "ings": list(ings),
                "gen": generic,
                "brands": Counter(),
                "forms": Counter(),
                "routes": Counter(),
                "cats": Counter(),
                "buckets": Counter(),
                "n": 0,
            }
            groups[key] = group

        group["n"] += 1
        if brand:
            group["brands"][brand] += 1
        if form:
            group["forms"][form] += 1
            form_counts[form] += 1
        if route:
            group["routes"][route] += 1
            route_counts[route] += 1
        if cat:
            group["cats"][cat] += 1
            cat_counts[cat] += 1
        group["buckets"][bucket] += 1
        if not group["gen"] and generic:
            group["gen"] = generic
        for ing in ings:
            ing_counts[ing] += 1

    # ---- Ingredient dictionary with DDInter cross-links -----------------
    ing_rows = []
    ing_index: dict[str, int] = {}
    matched_ings = 0
    for name in sorted(ing_counts, key=lambda k: (-ing_counts[k], k)):
        idx = len(ing_rows)
        ing_index[name] = idx
        drug = match_drug(name, exact_drug, base_drug)
        row = {
            "k": name,
            "en": title_en(name),
            "ar": ing_ar.get(name, "") or (drug.get("ar") if drug and drug.get("ar") else ""),
            "n": ing_counts[name],
        }
        if drug:
            matched_ings += 1
            row["m"] = drug.get("i", "")
            row["mn"] = drug.get("n", "")
            row["ma"] = drug.get("ar", "")
        ing_rows.append(row)

    # ---- Category, form and route dictionaries ---------------------------
    cat_rows = [
        {
            "k": k,
            "ar": cat_ar.get(k, ""),
            "n": v,
            "bucket": BUCKET_OF.get(k, "other"),
        }
        for k, v in sorted(cat_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    form_rows = [
        {"k": k, "ar": form_ar.get(k, ""), "n": v}
        for k, v in sorted(form_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    route_rows = [
        {"k": k, "ar": route_ar.get(k, ""), "n": v}
        for k, v in sorted(route_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    form_index = {r["k"]: i for i, r in enumerate(form_rows)}
    route_index = {r["k"]: i for i, r in enumerate(route_rows)}
    cat_index = {r["k"]: i for i, r in enumerate(cat_rows)}
    bucket_index = {k: i for i, k in enumerate(BUCKET_ORDER)}

    # ---- Groups ----------------------------------------------------------
    label_files = {}
    if LABELS_RAW.exists():
        for path in LABELS_RAW.glob("*.json"):
            try:
                label_files[path.stem] = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                pass

    out_groups = []
    label_shards: dict[str, dict] = {}
    matched_groups = 0
    link_groups = 0
    label_groups = 0
    homeo_bucket = bucket_index.get("homeopathic")
    for g in sorted(groups.values(), key=lambda x: (-x["n"], x["key"])):
        primary = g["ings"][0] if g["ings"] else (g["gen"] or "otc")
        slug = slug_for(g["key"], primary)
        ing_ids = [ing_index[i] for i in g["ings"]]
        has_match = any("m" in ing_rows[i] for i in ing_ids)
        buckets = [bucket_index[k] for k in BUCKET_ORDER if g["buckets"].get(k)]
        is_homeo_only = bool(buckets) and buckets == [homeo_bucket]
        if has_match:
            matched_groups += 1
            if not is_homeo_only:
                link_groups += 1
        brands = [
            [name, count]
            for name, count in sorted(g["brands"].items(), key=lambda kv: (-kv[1], kv[0]))
        ]
        brand_total = len(g["brands"])
        forms = [form_index[k] for k in sorted(g["forms"], key=lambda k: (-g["forms"][k], k))]
        routes = [route_index[k] for k in sorted(g["routes"], key=lambda k: (-g["routes"][k], k))]
        cats = [cat_index[k] for k in sorted(g["cats"], key=lambda k: (-g["cats"][k], k))]
        title = " + ".join(title_en(i) for i in g["ings"]) if g["ings"] else (g["gen"] or "منتج بدون مكونات مسجلة")
        row = {
            "s": slug,
            "t": title[:240],
            "g": g["gen"][:240],
            "i": ing_ids,
            "n": g["n"],
            "f": forms,
            "r": routes,
            "c": cats,
            "b": buckets,
            "br": brands,
            "bt": brand_total,
        }
        out_groups.append(row)
        cached = label_files.get(slug)
        if cached and (cached.get("p") or cached.get("i") or cached.get("w")):
            label_groups += 1
            shard = slug[-1]
            label_shards.setdefault(shard, {})[slug] = cached

    link_ing_ids = set()
    for row in out_groups:
        if row["b"] != [homeo_bucket]:
            link_ing_ids.update(row["i"])
    link_ings = sum(1 for i in link_ing_ids if "m" in ing_rows[i])

    meta = {
        "source": "openFDA NDC",
        "export": export.get("meta", {}).get("last_updated") or "",
        "sourceUrl": "https://open.fda.gov/apis/drug/ndc/",
        "license": "Public domain (US FDA)",
        "productType": "HUMAN OTC DRUG",
        "products": len(otc),
        "groups": len(out_groups),
        "ingredients": len(ing_rows),
        "brands": len(set(b for g in groups.values() for b in g["brands"])),
        "matchedIngredients": matched_ings,
        "matchedGroups": matched_groups,
        "linkIngredients": link_ings,
        "linkGroups": link_groups,
        "labelGroups": label_groups,
        "buckets": [
            {"k": k, "n": sum(1 for x in out_groups if bucket_index[k] in x["b"])}
            for k in BUCKET_ORDER
        ],
        "generated": date.today().isoformat(),
    }

    payload = {
        "meta": meta,
        "cats": cat_rows,
        "forms": form_rows,
        "routes": route_rows,
        "ings": ing_rows,
        "groups": out_groups,
    }
    OUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    if LABELS_OUT_DIR.exists():
        for old in LABELS_OUT_DIR.glob("*.json"):
            old.unlink()
    if label_shards:
        LABELS_OUT_DIR.mkdir(parents=True, exist_ok=True)
        for shard, rows in sorted(label_shards.items()):
            (LABELS_OUT_DIR / f"{shard}.json").write_text(
                json.dumps(rows, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
            )

    print(f"OTC products: {len(otc)}")
    print(f"Groups: {len(out_groups)} (matched DDInter: {matched_groups}, linked in UI: {link_groups})")
    print(f"Ingredients: {len(ing_rows)} (matched DDInter: {matched_ings}, linked in UI: {link_ings})")
    print(f"Brands: {meta['brands']}")
    print(f"Labels: {label_groups} groups")
    print(f"Wrote {OUT_FILE} ({OUT_FILE.stat().st_size / 1e6:.2f} MB)")
    if label_shards:
        total = sum(p.stat().st_size for p in LABELS_OUT_DIR.glob("*.json"))
        print(f"Wrote {len(label_shards)} label shards ({total / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
