#!/usr/bin/env python3
"""Fetch additional prescription-label sections from openFDA for matched drugs.

The base label layer (scripts/fetch_labels.py) keeps pregnancy, lactation and
overdosage for 1,419 DDInter drugs. This script re-reads the same source set,
grouped by set_id, and keeps six further sections from the human prescription
label: boxed warning, indications and usage, dosage and administration,
contraindications, warnings and precautions, and drug interactions. Sections
are cleaned and shortened for display; the English text stays the reference.

Responses are cached under data/raw/label_sections.json so the run resumes.

Usage: python3 scripts/fetch_label_sections.py [--limit N]
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
LABELS = ROOT / "data" / "labels.json"
CACHE = ROOT / "data" / "raw" / "label_sections.json"
API = "https://api.fda.gov/drug/label.json"
HEADERS = {"User-Agent": "PharmaWise/1.0 (contact@azzubair.ly)"}

# Output key -> openFDA field candidates (first non-empty wins).
FIELDS = [
    ("bw", ("boxed_warning",)),
    ("iu", ("indications_and_usage",)),
    ("da", ("dosage_and_administration",)),
    ("ct", ("contraindications",)),
    ("wc", ("warnings_and_cautions", "warnings")),
    ("di", ("drug_interactions",)),
]
LIMIT = 900
BATCH = 10


def clean(text: str, limit: int = LIMIT) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    # Remove the label's own leading section number when present.
    text = re.sub(r"^\d+(?:\.\d+)*\s+", "", text)
    if len(text) <= limit:
        return text
    head = text[:limit]
    stop = max(head.rfind(". "), head.rfind("; "))
    return (head[: stop + 1] if stop > limit * 0.55 else head.rstrip()) + "…"


def extract(label: dict) -> dict:
    out: dict[str, str] = {}
    for key, candidates in FIELDS:
        for candidate in candidates:
            values = label.get(candidate) or []
            if values and str(values[0]).strip():
                value = clean(values[0])
                if value:
                    out[key] = value
                break
    return out


def main() -> None:
    labels = json.loads(LABELS.read_text(encoding="utf-8"))
    by_set: dict[str, str] = {}
    for drug_id, entry in labels.items():
        sid = (entry or {}).get("set_id") or ""
        if sid and sid not in by_set:
            by_set[sid] = drug_id
    ids = sorted(by_set)
    if "--limit" in sys.argv:
        ids = ids[: int(sys.argv[sys.argv.index("--limit") + 1])]

    cache: dict[str, dict] = {}
    if CACHE.exists():
        try:
            cache = json.loads(CACHE.read_text(encoding="utf-8"))
        except Exception:
            cache = {}
    missing = [sid for sid in ids if sid not in cache]
    print(f"labels {len(labels)} unique set_id {len(by_set)}; cached {len(cache)}; to fetch {len(missing)}", flush=True)

    session = requests.Session()
    session.headers.update(HEADERS)
    for start in range(0, len(missing), BATCH):
        batch = missing[start : start + BATCH]
        query = " OR ".join(f'set_id:"{sid}"' for sid in batch)
        params = {"search": query, "limit": len(batch) * 2}
        results = None
        for attempt in range(4):
            try:
                r = session.get(API, params=params, timeout=90)
                if r.status_code == 404:
                    results = []
                    break
                if r.status_code != 200:
                    raise RuntimeError(f"HTTP {r.status_code}")
                results = r.json().get("results", [])
                break
            except Exception as exc:  # noqa: BLE001
                print(f"  retry {attempt + 1} for batch {start // BATCH}: {exc}", flush=True)
                time.sleep(2 * (attempt + 1))
        if results is None:
            # Leave this batch uncached for a later run; smaller batches can be retried.
            continue
        found = {row.get("set_id"): row for row in results if row.get("set_id")}
        for sid in batch:
            row = found.get(sid)
            cache[sid] = extract(row) if row else {}
        CACHE.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        if (start // BATCH + 1) % 10 == 0 or start + BATCH >= len(missing):
            print(f"{min(start + BATCH, len(missing))}/{len(missing)}", flush=True)
        time.sleep(0.2)

    covered = sum(1 for sid in ids if cache.get(sid))
    counts = {key: sum(1 for sid in ids if cache.get(sid, {}).get(key)) for key, _ in FIELDS}
    print(json.dumps({"setIds": len(ids), "covered": covered, **counts}), flush=True)


if __name__ == "__main__":
    main()
