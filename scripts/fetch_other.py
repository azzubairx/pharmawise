#!/usr/bin/env python3
"""Fetch DFI, DDSI and therapeutic duplication records from DDInter 2.0.

DDInter 2.0 exposes three extra interaction tables per drug through the same
DataTables endpoints used by the public drug pages:

    /server/interact-with-food/<id>/   drug-food interactions (DFI)
    /server/interact-with-dis/<id>/    drug-disease interactions (DDSI)
    /server/interact-with-multi/<id>/  therapeutic duplications

The records are published under CC BY-NC-SA 4.0. Responses are cached under
data/raw/other/ so a re-run resumes without repeating requests.

Usage: python3 scripts/fetch_other.py [--limit N]
"""

from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

BASE = "https://ddinter2.scbdd.com"
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "other"
RAW.mkdir(parents=True, exist_ok=True)

HEADERS = {
    "User-Agent": "PharmaWise/1.0 (pharmacist reference; contact: contact@azzubair.ly)",
    "X-Requested-With": "XMLHttpRequest",
    "Referer": BASE + "/server/drug/",
}

ENDPOINTS = {
    "food": "interact-with-food",
    "dis": "interact-with-dis",
    "multi": "interact-with-multi",
}

session = requests.Session()
session.headers.update(HEADERS)


def post_json(url: str, data: dict, attempts: int = 4) -> dict:
    for i in range(attempts):
        try:
            r = session.post(url, data=data, timeout=60)
            r.raise_for_status()
            return r.json()
        except Exception:  # noqa: BLE001
            if i == attempts - 1:
                raise
            time.sleep(1.5 * (i + 1))
    raise RuntimeError("unreachable")


def fetch_one(drug_id: str) -> str:
    path = RAW / f"{drug_id}.json"
    if path.exists():
        return drug_id
    out: dict[str, list] = {}
    for key, endpoint in ENDPOINTS.items():
        payload = post_json(
            f"{BASE}/server/{endpoint}/{drug_id}/",
            {"draw": 1, "start": 0, "length": 2000},
        )
        out[key] = payload.get("data", [])
    path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return drug_id


def main() -> None:
    drugs = json.loads((ROOT / "data" / "raw" / "drugs.json").read_text(encoding="utf-8"))
    ids = [d["id"] for d in drugs]
    if "--limit" in sys.argv:
        ids = ids[: int(sys.argv[sys.argv.index("--limit") + 1])]
    print(f"fetching other-interaction records for {len(ids)} drugs", flush=True)
    done = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch_one, i): i for i in ids}
        for fut in as_completed(futures):
            fut.result()
            done += 1
            if done % 100 == 0 or done == len(ids):
                print(f"{done}/{len(ids)}", flush=True)


if __name__ == "__main__":
    main()
