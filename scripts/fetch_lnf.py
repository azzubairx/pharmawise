#!/usr/bin/env python3
"""Fetch the Libyan National Formulary (lnf.ly) drug monographs.

The formulary publishes a drug index with one page per medicine. Each page
carries the Libyan regulatory schedule, pregnancy and lactation guidance, and
the products available in the Libyan market with brand, manufacturer, strength
and country of origin. Pages are cached under data/raw/lnf/ so a re-run resumes.

Usage: python3 scripts/fetch_lnf.py [--limit N]
"""

from __future__ import annotations

import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

BASE = "https://www.lnf.ly"
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "lnf"
RAW.mkdir(parents=True, exist_ok=True)

HEADERS = {"User-Agent": "PharmaWise/1.0 (pharmacist reference; contact: contact@azzubair.ly)"}
session = requests.Session()
session.headers.update(HEADERS)


def get(url: str, attempts: int = 4) -> str:
    for i in range(attempts):
        try:
            r = session.get(url, timeout=45)
            r.raise_for_status()
            return r.text
        except Exception:  # noqa: BLE001
            if i == attempts - 1:
                raise
            time.sleep(1.5 * (i + 1))
    raise RuntimeError("unreachable")


def slugs() -> list[str]:
    first = get(BASE + "/drugs")
    pages = [int(n) for n in re.findall(r"\?page=(\d+)", first)]
    last = max(pages) if pages else 1
    seen, out = set(), []
    for page in range(1, last + 1):
        index = first if page == 1 else get(f"{BASE}/drugs?page={page}")
        for s in re.findall(r'https://www\.lnf\.ly/drugs/([a-z0-9%.\-]+)"', index):
            if s not in seen:
                seen.add(s)
                out.append(s)
        print(f"index page {page}/{last}: {len(out)} drugs", flush=True)
    return out


def fetch_one(slug: str) -> str:
    path = RAW / f"{slug}.html"
    if not path.exists():
        path.write_text(get(f"{BASE}/drugs/{slug}"), encoding="utf-8")
    return slug


def main() -> None:
    all_slugs = slugs()
    if "--limit" in sys.argv:
        all_slugs = all_slugs[: int(sys.argv[sys.argv.index("--limit") + 1])]
    print(f"fetching {len(all_slugs)} lnf monographs", flush=True)
    done = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(fetch_one, s): s for s in all_slugs}
        for fut in as_completed(futures):
            fut.result()
            done += 1
            if done % 100 == 0 or done == len(all_slugs):
                print(f"{done}/{len(all_slugs)}", flush=True)


if __name__ == "__main__":
    main()
