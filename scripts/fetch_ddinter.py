#!/usr/bin/env python3
"""Fetch the DDInter 2.0 public interaction records.

The site publishes its data under CC BY-NC-SA 4.0. This script collects the
publicly browsable records at a polite rate and caches every response so a
re-run does not repeat work. Output stays in data/raw/ and is not part of the
published site.

Usage: python3 scripts/fetch_ddinter.py [--limit N]
"""

from __future__ import annotations

import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

BASE = "https://ddinter2.scbdd.com"
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
RAW.mkdir(parents=True, exist_ok=True)

HEADERS = {
    "User-Agent": "PharmaWise/1.0 (pharmacist reference; contact: contact@azzubair.ly)",
    "X-Requested-With": "XMLHttpRequest",
    "Referer": BASE + "/server/drug/",
}

session = requests.Session()
session.headers.update(HEADERS)


def get_json(url: str, data: dict, attempts: int = 4):
    for i in range(attempts):
        try:
            r = session.post(url, data=data, timeout=45)
            r.raise_for_status()
            return r.json()
        except Exception as exc:  # noqa: BLE001
            if i == attempts - 1:
                raise
            time.sleep(1.5 * (i + 1))


def get_text(url: str, attempts: int = 4) -> str:
    for i in range(attempts):
        try:
            r = session.get(url, timeout=45)
            r.raise_for_status()
            r.encoding = "utf-8"
            return r.text
        except Exception:  # noqa: BLE001
            if i == attempts - 1:
                raise
            time.sleep(1.5 * (i + 1))


def fetch_drug_list() -> list[dict]:
    path = RAW / "drugs.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    out, start = [], 0
    while True:
        payload = get_json(
            BASE + "/server/drug-source/",
            {"draw": 1, "start": start, "length": 1000},
        )
        rows = payload["data"]
        out.extend({"id": r["internalID"], "name": r["name"]} for r in rows)
        total = payload["recordsTotal"]
        start += len(rows)
        print(f"drug list {start}/{total}", flush=True)
        if start >= total or not rows:
            break
    path.write_text(json.dumps(out, ensure_ascii=False, indent=0), encoding="utf-8")
    return out


def fetch_one(drug: dict) -> tuple[str, int]:
    did = drug["id"]
    inter_path = RAW / "interactions" / f"{did}.json"
    detail_path = RAW / "details" / f"{did}.html"
    inter_path.parent.mkdir(exist_ok=True)
    detail_path.parent.mkdir(exist_ok=True)

    if not inter_path.exists():
        payload = get_json(
            BASE + f"/server/interact-with/{did}/",
            {"draw": 1, "start": 0, "length": 5000},
        )
        inter_path.write_text(
            json.dumps(payload["data"], ensure_ascii=False), encoding="utf-8"
        )
        count = payload.get("recordsTotal", len(payload["data"]))
    else:
        count = len(json.loads(inter_path.read_text(encoding="utf-8")))

    if not detail_path.exists():
        detail_path.write_text(get_text(BASE + f"/server/drug-detail/{did}/"), encoding="utf-8")

    return did, count


def main() -> None:
    limit = None
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])

    drugs = fetch_drug_list()
    if limit:
        drugs = drugs[:limit]
    print(f"fetching {len(drugs)} drug records", flush=True)

    done = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {pool.submit(fetch_one, d): d for d in drugs}
        for fut in as_completed(futures):
            did, count = fut.result()
            done += 1
            if done % 50 == 0 or done == len(drugs):
                print(f"{done}/{len(drugs)} {did} ({count} rows)", flush=True)


if __name__ == "__main__":
    main()
