#!/usr/bin/env python3
"""Match DDInter drug names against the WHO Model List of Essential Medicines (2025).

The 24th WHO Model List (2025) is published under CC BY-NC-SA 3.0 IGO:
The selection and use of essential medicines, 2025: WHO Model List of
Essential Medicines, 24th list. Geneva: World Health Organization; 2025.
https://doi.org/10.2471/B09474

This script reads a local PDF (or its pdftotext -layout output), extracts the
alphabetical index and the section of each listed medicine, then matches the
list against DDInter's INN names with a small, explicit synonym table. It is
a membership aid only: inclusion in the WHO list is not a clinical review,
not a DDInter severity, and not an endorsement by WHO.

Usage:
  python3 scripts/build_eml.py --pdf /path/to/eml2025.pdf
  python3 scripts/build_eml.py --text /tmp/eml2025.txt
"""

from __future__ import annotations

import argparse
import collections
import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "eml.json"
META = ROOT / "data" / "meta.json"

SOURCE_TITLE = "The selection and use of essential medicines, 2025: WHO Model List of Essential Medicines, 24th list"
SOURCE_URL = "https://doi.org/10.2471/B09474"
SOURCE_LICENSE = "CC BY-NC-SA 3.0 IGO"
RETRIEVED = "2026-12-21"

# INN/BNF/USAN spelling differences between the WHO list and DDInter.
SYNONYMS = {
    "aciclovir": "acyclovir",
    "amoxycillin": "amoxicillin",
    "adrenaline": "epinephrine",
    "noradrenaline": "norepinephrine",
    "beclometasone": "beclomethasone",
    "benzylpenicillin": "penicillin g",
    "phenoxymethylpenicillin": "penicillin v",
    "cefalexin": "cephalexin",
    "cefuroxime axetil": "cefuroxime",
    "chlorphenamine": "chlorpheniramine",
    "ciclosporin": "cyclosporine",
    "clomifene": "clomiphene",
    "colecalciferol": "cholecalciferol",
    "colestyramine": "cholestyramine",
    "epinephrine": "epinephrine",
    "ethinylestradiol": "ethinyl estradiol",
    "frusemide": "furosemide",
    "glyceryl trinitrate": "nitroglycerin",
    "hydroxycarbamide": "hydroxyurea",
    "hyoscine": "scopolamine",
    "lignocaine": "lidocaine",
    "methylthioninium chloride": "methylene blue",
    "oestradiol": "estradiol",
    "paracetamol": "acetaminophen",
    "pethidine": "meperidine",
    "phytomenadione": "phytonadione",
    "rifampicin": "rifampin",
    "salbutamol": "albuterol",
    "sodium cromoglicate": "cromolyn sodium",
    "sodium hydrogen carbonate": "sodium bicarbonate",
    "sodium valproate": "valproic acid",
    "valproate sodium": "valproic acid",
    "sulphasalazine": "sulfasalazine",
    "suxamethonium": "succinylcholine",
    "thyroxine": "levothyroxine",
    "all trans retinoid acid": "tretinoin",
    "all trans retinoic acid": "tretinoin",
    "calcium folinate": "leucovorin",
    "dabigatran": "dabigatran etexilate",
    "glycerol": "glycerin",
    "ipratropium bromide": "ipratropium",
    "leuprorelin": "leuprolide",
    "levothyroxine sodium": "levothyroxine",
    "glucose": "dextrose",
    "charcoal activated": "activated charcoal",
    "potassium ferric hexacyano ferrate ii 2h2o": "prussian blue",
    "potassium ferric hexacyanoferrate": "prussian blue",
    "human papilloma virus hpv vaccine": "hpv vaccine",
    "nicotine replacement therapy nrt": "nicotine",
}

SALT = {
    "hydrochloride", "hydrobromide", "sodium", "potassium", "calcium", "magnesium",
    "sulfate", "sulphate", "tartrate", "maleate", "fumarate", "succinate", "citrate",
    "mesylate", "besylate", "besilate", "phosphate", "acetate", "dihydrate",
    "monohydrate", "hydrate", "axetil", "proxetil", "propionate", "dipropionate",
    "valerate", "furoate", "gluconate", "nitrate", "pamoate", "embonate", "stearate",
    "bitartrate", "as", "the",
}


def norm(value: str) -> str:
    value = unicodedata.normalize("NFKD", value or "").encode("ascii", "ignore").decode().lower()
    value = value.replace("+", " + ")
    value = re.sub(r"[^a-z0-9+]+", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def clean_name(value: str) -> str:
    value = re.sub(r"[\uf06f•\u2022]", " ", value or "")
    value = value.replace("*", " ").replace("†", " ").replace("‡", " ")
    value = re.sub(r"\s+", " ", value).strip(" -–—")
    # footnote letter at the end of an EML entry, e.g. "ibuprofen a"
    value = re.sub(r"\s+[a-z]$", "", value)
    return value.strip()


def base_key(value: str) -> str:
    value = re.sub(r"\([^)]*\)", " ", value)
    value = re.sub(r"\[[^\]]*\]", " ", value)
    return norm(clean_name(value))


def read_text(pdf: str | None, text_path: str | None) -> str:
    if text_path:
        return Path(text_path).read_text(encoding="utf-8")
    if not pdf:
        raise SystemExit("either --pdf or --text is required")
    proc = subprocess.run(
        ["pdftotext", "-layout", pdf, "-"],
        check=True, capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    return proc.stdout


def parse_index(text: str) -> list[str]:
    lines = text.splitlines()
    start = next(i for i, line in enumerate(lines) if line.strip() == "Index")
    entries: list[str] = []
    for line in lines[start + 1:]:
        if "...." not in line:
            continue
        # The index is printed in two columns separated by a wide gap.
        parts = re.split(r"\s{3,}(?=[A-Za-z])", line.strip())
        for part in parts:
            part = part.strip()
            if "...." not in part:
                continue
            m = re.match(r"^(.*?)\s*\.{3,}\s*([\d,\s–-]+)$", part)
            if m:
                name = re.sub(r"\s+", " ", m.group(1)).strip()
                if name:
                    entries.append(name)
    # Preserve first occurrence order but drop duplicates.
    seen: set[str] = set()
    out: list[str] = []
    for name in entries:
        key = name.lower()
        if key not in seen:
            seen.add(key)
            out.append(name)
    return out


def parse_sections(text: str, names: list[str]) -> dict[str, dict]:
    """Return {index name: {"s": section, "sub": subsection}}."""
    lines = text.splitlines()
    start = next(i for i, line in enumerate(lines) if line.strip().startswith("1. ANAESTHETICS"))
    end = next(i for i, line in enumerate(lines) if i > start and line.strip() == "Index")
    lookup: dict[str, list[str]] = collections.defaultdict(list)
    for name in names:
        lookup[base_key(name)].append(name)
        lookup[norm(clean_name(name))].append(name)

    found: dict[str, dict] = {}
    section = ""
    sub = ""
    for i in range(start, end):
        line = lines[i]
        stripped = line.strip()
        if not stripped or line.startswith("\f"):
            continue
        indent = len(line) - len(line.lstrip())
        if indent < 3 and re.match(r"^\d+\.\s+[A-Z][A-Z ,\-/&()]+$", stripped) and len(stripped) < 170:
            section = stripped
            sub = ""
            continue
        if indent < 10 and re.match(r"^\d+\.\d+(?:\.\d+)*\s+\S", stripped) and len(stripped) < 150:
            sub = stripped
            continue
        if "WHO Model List" in stripped or "Explanation of dosage forms" in stripped:
            continue
        # Name is the leading left-column text; tofu/bullet marks precede it.
        candidate = re.split(r"\s{2,}", re.sub(r"^[\uf06f•\u2022]\s*", "", stripped), maxsplit=1)[0]
        candidate = clean_name(candidate)
        keys = [base_key(candidate), norm(candidate)]
        # Remove a trailing parenthetical if the body adds one.
        if "(" in candidate:
            keys.append(base_key(candidate[: candidate.index("(")]))
        hit_names = []
        for key in keys:
            if key and key in lookup:
                hit_names = lookup[key]
                break
        if hit_names:
            for name in hit_names:
                if name not in found and section:
                    found[name] = {"s": section, "sub": sub}
    return found


def parse_list(text: str, names: list[str]) -> dict[str, dict]:
    sections = parse_sections(text, names)
    return {name: sections.get(name, {"s": "", "sub": ""}) for name in names}


def build_drug_lookup(drugs: list[dict]):
    lookup: dict[str, list[dict]] = collections.defaultdict(list)
    for drug in drugs:
        name = drug["n"]
        keys = {base_key(name), norm(re.sub(r"\([^)]*\)", "", name))}
        for key in list(keys):
            tokens = key.split()
            core = " ".join(t for t in tokens if t not in SALT)
            if core:
                keys.add(core)
        for key in keys:
            if key:
                lookup[key].append(drug)
    return lookup


def component_hits(part: str, lookup) -> list[dict]:
    raw = re.sub(r"\([^)]*\)", "", part)
    key = norm(clean_name(raw))
    if not key:
        return []
    candidates = [key]
    if key in SYNONYMS:
        candidates.append(SYNONYMS[key])
    core = " ".join(t for t in key.split() if t not in SALT)
    if core and core != key:
        candidates.append(core)
        if core in SYNONYMS:
            candidates.append(SYNONYMS[core])
    hits: list[dict] = []
    seen: set[str] = set()
    for candidate in candidates:
        for drug in lookup.get(candidate, []):
            if drug["i"] not in seen:
                seen.add(drug["i"])
                hits.append(drug)
    return hits


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf")
    parser.add_argument("--text")
    args = parser.parse_args()

    text = read_text(args.pdf, args.text)
    names = parse_index(text)
    info = parse_list(text, names)
    unmatched_section = [n for n in names if not info[n]["s"]]

    drugs = json.loads((ROOT / "data" / "drugs.json").read_text(encoding="utf-8"))
    lookup = build_drug_lookup(drugs)

    entries: dict[str, list[dict]] = collections.defaultdict(list)
    matched_entries: set[str] = set()
    unmatched_entries: list[str] = []
    for name in names:
        # Fixed-dose combinations: try each component and the whole name.
        parts = [p.strip() for p in re.split(r"\s*\+\s*", re.sub(r"\([^)]*\)", "", name)) if p.strip()]
        # "mifepristone – misoprostol" and other dash combinations
        if len(parts) == 1 and "–" in parts[0]:
            parts = [p.strip() for p in re.split(r"\s+–\s+", parts[0]) if p.strip()]
        hits = []
        seen: set[str] = set()
        for part in parts or [name]:
            for drug in component_hits(part, lookup):
                if drug["i"] not in seen:
                    seen.add(drug["i"])
                    hits.append(drug)
        # Whole-name match for parenthetical or single entries.
        for drug in component_hits(name, lookup):
            if drug["i"] not in seen:
                seen.add(drug["i"])
                hits.append(drug)
        if not hits:
            unmatched_entries.append(name)
            continue
        matched_entries.add(name)
        row = {"n": name, **info[name]}
        if not row["s"]:
            row.pop("s", None)
        if not row.get("sub"):
            row.pop("sub", None)
        for drug in hits:
            if not any(x["n"] == name for x in entries[drug["i"]]):
                entries[drug["i"]].append(row)

    sections_mapped = sum(1 for name in names if info[name]["s"])
    payload = {
        "source": SOURCE_TITLE,
        "sourceUrl": SOURCE_URL,
        "license": SOURCE_LICENSE,
        "retrieved": RETRIEVED,
        "note": "Automated INN name matching to the WHO Model List of Essential Medicines (24th list, 2025). Membership only; not a clinical review, not a DDInter severity, and not a WHO endorsement.",
        "stats": {
            "listedEntries": len(names),
            "matchedEntries": len(matched_entries),
            "sectionMappedEntries": sections_mapped,
            "matchedDrugs": len(entries),
        },
        "entries": {did: sorted(rows, key=lambda r: r["n"].lower()) for did, rows in sorted(entries.items())},
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    meta = json.loads(META.read_text(encoding="utf-8"))
    meta.update({
        "emlCovered": len(entries),
        "emlEntries": len(names),
        "emlEntriesMatched": len(matched_entries),
        "emlRetrieved": RETRIEVED,
        "emlSourceUrl": SOURCE_URL,
        "emlLicense": SOURCE_LICENSE,
    })
    META.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(json.dumps(payload["stats"], ensure_ascii=False))
    print(f"unmatched EML entries: {len(unmatched_entries)}; entries without section: {len(unmatched_section)}")
    if unmatched_section:
        print("no section:", unmatched_section[:60])


if __name__ == "__main__":
    main()
