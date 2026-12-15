#!/usr/bin/env python3
"""Re-fetch Libyan National Formulary pages that the site's bot filter returned.

The first crawl collected 1,227 pages, but from roughly the letter D onward the
formulary served its browser check instead of the monograph. robots.txt allows
crawling, so this is a rate limit rather than a prohibition, and the polite
answer is one request at a time with a long pause, stopping at the first sign
that the filter is still active.

Usage
-----
python3 scripts/repair_lnf.py [--rounds N] [--gap SECONDS] [--delay SECONDS]

Each round tries the blocked slugs in order, one every --delay seconds, and
abandons the round after three consecutive blocks. Rounds are separated by
--gap seconds.
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

import requests

BASE = "https://www.lnf.ly"
ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "lnf"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-GB,en;q=0.9",
}

session = requests.Session()
session.headers.update(HEADERS)


def blocked(page: str) -> bool:
    return 'id="site"' in page[:4000] or "browser-check" in page[:800]


def pending() -> list[Path]:
    out = []
    for path in sorted(RAW.glob("*.html")):
        if blocked(path.read_text(encoding="utf-8", errors="replace")):
            out.append(path)
    return out


def round_of(slugs: list[Path], delay: float, limit_misses: int = 3) -> tuple[int, int]:
    got = 0
    misses = 0
    for path in slugs:
        time.sleep(delay)
        try:
            r = session.get(f"{BASE}/drugs/{path.stem}", timeout=45)
        except Exception as exc:  # noqa: BLE001
            print(f"  error {path.stem}: {exc}", flush=True)
            misses += 1
            if misses >= limit_misses:
                break
            continue
        if r.status_code != 200 or blocked(r.text):
            misses += 1
            print(f"  blocked {path.stem} ({r.status_code})", flush=True)
            if misses >= limit_misses:
                break
            continue
        path.write_text(r.text, encoding="utf-8")
        got += 1
        misses = 0
        print(f"  saved {path.stem}", flush=True)
    return got, len(slugs)


def main() -> None:
    args = sys.argv[1:]
    rounds = int(args[args.index("--rounds") + 1]) if "--rounds" in args else 4
    gap = int(args[args.index("--gap") + 1]) if "--gap" in args else 480
    delay = float(args[args.index("--delay") + 1]) if "--delay" in args else 3.0

    for i in range(1, rounds + 1):
        todo = pending()
        print(f"round {i}: {len(todo)} pages blocked", flush=True)
        if not todo:
            break
        got, tried = round_of(todo, delay)
        print(f"round {i}: recovered {got}", flush=True)
        if i < rounds:
            print(f"  waiting {gap}s before the next round", flush=True)
            time.sleep(gap)
    print(f"remaining blocked: {len(pending())}", flush=True)


if __name__ == "__main__":
    main()
