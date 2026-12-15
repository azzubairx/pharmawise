#!/usr/bin/env python3
"""Fetch FDA label sections from openFDA for every DDInter drug name.

For each generic name we keep the pregnancy, lactation and overdosage sections
of the best matching human prescription label, plus the brand names registered
in openFDA, the label set id (DailyMed link) and its effective date. This is the
source layer behind the inline pregnancy/lactation alert and the emergency
(action or antidote) box on severe interactions.

openFDA allows 240 requests per minute without a key; the pool below stays
under that. Responses are cached under data/raw/labels/ so a re-run resumes.

Usage: python3 scripts/fetch_labels.py [--limit N]
"""

from __future__ import annotations

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "labels"
RAW.mkdir(parents=True, exist_ok=True)
API = "https://api.fda.gov/drug/label.json"
HEADERS = {"User-Agent": "PharmaWise/1.0 (contact@azzubair.ly)"}
session = requests.Session()
session.headers.update(HEADERS)

SECTIONS = ("pregnancy", "lactation", "overdosage")


def clean(text: str, limit: int) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    stop = max(cut.rfind(". "), cut.rfind("; "))
    return cut[: stop + 1] if stop > limit * 0.6 else cut.rstrip() + "…"


def norm(name: str) -> str:
    name = name.lower()
    name = re.sub(r"\(.*?\)", " ", name)
    name = re.sub(
        r"\b(hydrochloride|sodium|potassium|calcium|sulfate|sulphate|tartrate|"
        r"maleate|fumarate|succinate|citrate|mesylate|besylate|besilate|"
        r"phosphate|acetate|dihydrate|monohydrate|hydrate|as|the)\b",
        " ",
        name,
    )
    return re.sub(r"[^a-z0-9]+", " ", name).strip()


def score(label: dict, wanted: str) -> int:
    openfda = label.get("openfda", {})
    generics = [norm(g) for g in openfda.get("generic_name", [])]
    want = norm(wanted)
    points = 0
    if want in generics:
        points += 10
    elif any(want in g or g in want for g in generics):
        points += 6
    if len(generics) == 1:
        points += 3
    if openfda.get("product_type", [""])[0].upper().startswith("HUMAN PRESCRIPTION"):
        points += 2
    for section in SECTIONS:
        if label.get(section):
            points += 2
    if label.get("dosage_and_administration"):
        points += 1
    return points


def fetch_one(drug: dict) -> str:
    path = RAW / f"{drug['id']}.json"
    if path.exists():
        return drug["id"]
    record: dict = {"query": drug.get("n") or drug.get("name", ""), "matched": "", "set_id": "", "effective_time": "", "brands": []}
    try:
        r = session.get(
            API,
            params={"search": f'openfda.generic_name:"{drug.get("n") or drug.get("name")}"', "limit": 25},
            timeout=60,
        )
        if r.status_code == 200:
            results = r.json().get("results", [])
            best = max(results, key=lambda x: score(x, drug.get("n") or drug.get("name", ""))) if results else None
            if best:
                openfda = best.get("openfda", {})
                record["matched"] = (openfda.get("generic_name") or [""])[0]
                record["set_id"] = best.get("set_id", "")
                record["effective_time"] = best.get("effective_time", "")
                for section in SECTIONS:
                    values = best.get(section) or []
                    record[section] = clean(values[0], 1200) if values else ""
                brands: list[str] = []
                for label in results:
                    for brand in label.get("openfda", {}).get("brand_name", []):
                        brand = brand.strip()
                        if brand and brand.lower() not in {b.lower() for b in brands}:
                            brands.append(brand)
                record["brands"] = sorted(brands)[:40]
        elif r.status_code == 404:
            pass
        else:
            raise RuntimeError(f"HTTP {r.status_code}")
    except Exception as exc:  # noqa: BLE001
        record["error"] = str(exc)[:200]
    path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    return drug["id"]


def main() -> None:
    drugs = json.loads((ROOT / "data" / "raw" / "drugs.json").read_text(encoding="utf-8"))
    if "--limit" in sys.argv:
        drugs = drugs[: int(sys.argv[sys.argv.index("--limit") + 1])]
    print(f"fetching openFDA labels for {len(drugs)} drugs", flush=True)
    done = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(fetch_one, d): d for d in drugs}
        for fut in as_completed(futures):
            fut.result()
            done += 1
            if done % 100 == 0 or done == len(drugs):
                print(f"{done}/{len(drugs)}", flush=True)
                time.sleep(0.5)


if __name__ == "__main__":
    main()
