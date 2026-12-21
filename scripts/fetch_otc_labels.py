#!/usr/bin/env python3
"""Fetch one representative openFDA label per OTC group.

The NDC bulk export links every product to its label through
openfda.spl_set_id. For each OTC group built by build_otc.py we pick the most
common label set id (preferring finished, non-homeopathic products when the
group contains both) and fetch the label once in batches through the openFDA
label API. Only short excerpts are cached, under data/raw/otc/labels/<slug>.json,
so build_otc.py can add them to the site without another network call.

Usage: python3 scripts/fetch_otc_labels.py [--batch-size N] [--limit N]
"""

from __future__ import annotations

import html
import json
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_otc import group_key, slug_for, title_en  # noqa: E402

RAW_OTC = ROOT / "data" / "raw" / "otc"
NDC_FILE = RAW_OTC / "drug-ndc-0001-of-0001.json"
LABELS_RAW = RAW_OTC / "labels"
LABELS_RAW.mkdir(parents=True, exist_ok=True)

API = "https://api.fda.gov/drug/label.json"
HEADERS = {"User-Agent": "PharmaWise/1.0 (contact@azzubair.ly)"}

FIELDS = (
    ("p", "purpose", 420),
    ("i", "indications_and_usage", 1100),
    ("w", "warnings", 1500),
    ("d", "dosage_and_administration", 800),
)


def clean(value, limit: int) -> str:
    if isinstance(value, list):
        value = " ".join(str(x) for x in value)
    text = html.unescape(str(value or ""))
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    stop = max(cut.rfind(". "), cut.rfind("; "), cut.rfind(" "))
    if stop > limit * 0.75:
        cut = cut[: stop + 1]
    return cut.rstrip() + "…"


def select_sets(otc: list[dict]) -> tuple[dict[str, str], dict[str, dict]]:
    """Return slug -> set_id and slug -> group metadata for groups with labels."""
    groups: dict[str, list[dict]] = defaultdict(list)
    for product in otc:
        key, _ = group_key(product)
        groups[key].append(product)

    wanted: dict[str, str] = {}
    meta: dict[str, dict] = {}
    for key, products in groups.items():
        _, ings = group_key(products[0])
        primary = ings[0] if ings else next(
            (re.sub(r"\s+", " ", (p.get("generic_name") or "").strip()) for p in products if p.get("generic_name")),
            "",
        )
        if not primary:
            primary = next((p.get("brand_name") or "" for p in products if p.get("brand_name")), "otc")
        slug = slug_for(key, primary)

        non_homeo = [p for p in products if p.get("marketing_category") != "UNAPPROVED HOMEOPATHIC"]
        finished_non_homeo = [p for p in non_homeo if p.get("finished")]
        pool = finished_non_homeo or non_homeo or products
        candidates = []
        for p in pool:
            for sid in (p.get("openfda") or {}).get("spl_set_id") or []:
                if sid:
                    candidates.append((sid, p.get("marketing_start_date") or "", bool(p.get("finished"))))
        if not candidates:
            all_candidates = []
            for p in products:
                for sid in (p.get("openfda") or {}).get("spl_set_id") or []:
                    if sid:
                        all_candidates.append((sid, p.get("marketing_start_date") or "", bool(p.get("finished"))))
            candidates = all_candidates
        if not candidates:
            continue
        counts = Counter(sid for sid, _, _ in candidates)
        best_sid = max(
            counts,
            key=lambda sid: (
                counts[sid],
                max((1 if fin else 0) for s, _, fin in candidates if s == sid),
                max((d for s, d, _ in candidates if s == sid), default=""),
            ),
        )
        wanted[slug] = best_sid
        meta[slug] = {
            "title": " + ".join(title_en(i) for i in ings) if ings else primary,
            "homeopathic": not non_homeo,
        }
    return wanted, meta


def extract(label: dict, slug: str, sid: str, meta: dict) -> dict:
    record = {
        "sid": sid,
        "eff": label.get("effective_time") or "",
        "gen": (label.get("openfda", {}).get("generic_name") or [""])[0],
        "br": (label.get("openfda", {}).get("brand_name") or [""])[0],
        "man": (label.get("openfda", {}).get("manufacturer_name") or [""])[0],
        "homeopathic": bool(meta.get("homeopathic")),
    }
    for short, field, limit in FIELDS:
        text = clean(label.get(field), limit)
        if text:
            record[short] = text
    return record


def fetch_batch(session: requests.Session, sids: list[str]) -> dict[str, dict]:
    query = "set_id:(" + " OR ".join(f'"{sid}"' for sid in sids) + ")"
    for attempt in range(5):
        try:
            res = session.get(API, params={"search": query, "limit": len(sids)}, timeout=90)
            if res.status_code == 200:
                rows = res.json().get("results") or []
                return {row.get("set_id"): row for row in rows if row.get("set_id")}
            if res.status_code == 404:
                return {}
            if res.status_code in (429, 500, 502, 503, 504):
                time.sleep(4 * (attempt + 1))
                continue
            raise RuntimeError(f"HTTP {res.status_code}: {res.text[:200]}")
        except requests.RequestException as exc:
            if attempt == 4:
                raise
            time.sleep(3 * (attempt + 1))
    return {}


def main() -> None:
    batch_size = 80
    limit = None
    if "--batch-size" in sys.argv:
        batch_size = max(1, int(sys.argv[sys.argv.index("--batch-size") + 1]))
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])

    export = json.loads(NDC_FILE.read_text(encoding="utf-8"))
    otc = [r for r in export.get("results", []) if r.get("product_type") == "HUMAN OTC DRUG"]
    wanted, meta = select_sets(otc)

    pending = []
    retried = 0
    for slug, sid in sorted(wanted.items()):
        path = LABELS_RAW / f"{slug}.json"
        row = None
        if path.exists():
            try:
                row = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                row = None
        useful = bool(row) and any(row.get(short) for short, _, _ in FIELDS)
        if not useful:
            pending.append((slug, sid))
            if path.exists():
                retried += 1
    if limit is not None:
        pending = pending[:limit]
    print(
        f"OTC groups with a label set id: {len(wanted)}; pending: {len(pending)}"
        f" (retrying {retried} previously missing)",
        flush=True,
    )

    by_sid: dict[str, list[str]] = defaultdict(list)
    for slug, sid in pending:
        by_sid[sid].append(slug)
    sids = sorted(by_sid)
    session = requests.Session()
    session.headers.update(HEADERS)

    done_batches = 0
    total_batches = (len(sids) + batch_size - 1) // batch_size
    for i in range(0, len(sids), batch_size):
        batch = sids[i : i + batch_size]
        labels = fetch_batch(session, batch)
        for sid in batch:
            label = labels.get(sid)
            for slug in by_sid[sid]:
                if label:
                    record = extract(label, slug, sid, meta.get(slug, {}))
                    if not any(record.get(short) for short, _, _ in FIELDS):
                        record = {"missing": True, "sid": sid}
                else:
                    record = {"missing": True, "sid": sid}
                (LABELS_RAW / f"{slug}.json").write_text(
                    json.dumps(record, ensure_ascii=False), encoding="utf-8"
                )
        done_batches += 1
        if done_batches % 10 == 0 or done_batches == total_batches:
            print(f"batches {done_batches}/{total_batches}", flush=True)
        time.sleep(0.35)

    records = list(LABELS_RAW.glob("*.json"))
    useful = 0
    for path in records:
        try:
            row = json.loads(path.read_text(encoding="utf-8"))
            if any(row.get(short) for short, _, _ in FIELDS):
                useful += 1
        except Exception:
            pass
    print(f"cached label files: {len(records)} (with excerpts: {useful})", flush=True)


if __name__ == "__main__":
    main()
