#!/usr/bin/env python3
"""Build the published interaction dataset from the cached DDInter responses.

Inputs  (data/raw/): drugs.json, interactions/*.json, details/*.html
Outputs (data/):     drugs.json, drugs/*.json, atc.json, meta.json

The severity and mechanism annotations come from DDInter 2.0, published under
CC BY-NC-SA 4.0. See sources.html for attribution and limitations.
"""

from __future__ import annotations

import html
import json
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data"

LEVEL = {1: "minor", 2: "moderate", 3: "major"}


def parse_atc(page: str) -> tuple[str, list[tuple[str, str]]]:
    m = re.search(r'ATC Classification.*?data-tippy-content="([^"]+)"', page, re.S)
    if not m:
        return "", []
    block = html.unescape(m.group(1))
    rows = []
    for line in block.split("<br>"):
        line = line.strip()
        if not line or ":" not in line:
            continue
        code, name = line.split(":", 1)
        rows.append((code.strip(), name.strip()))
    if not rows:
        return "", []
    return rows[0][0], rows


def main() -> None:
    drugs = json.loads((RAW / "drugs.json").read_text(encoding="utf-8"))
    aliases = json.loads((ROOT / "data" / "aliases.json").read_text(encoding="utf-8"))

    order = {d["id"]: i for i, d in enumerate(drugs)}
    atc_by_drug: dict[str, str] = {}
    atc_rows: dict[str, list[tuple[str, str]]] = {}
    missing_detail = []

    for d in drugs:
        path = RAW / "details" / f"{d['id']}.html"
        if not path.exists():
            missing_detail.append(d["id"])
            continue
        code, rows = parse_atc(path.read_text(encoding="utf-8", errors="replace"))
        if code:
            atc_by_drug[d["id"]] = code
            atc_rows[d["id"]] = rows

    # Global, symmetric pair table. Conflicting severities keep the higher one,
    # which is the conservative choice; mechanism flags are merged.
    pairs: dict[tuple[str, str], list[int]] = {}
    conflict = Counter()
    seen_rows = 0

    for d in drugs:
        path = RAW / "interactions" / f"{d['id']}.json"
        if not path.exists():
            continue
        for row in json.loads(path.read_text(encoding="utf-8")):
            other = row["drug_id"]
            if other not in order:
                continue
            key = (d["id"], other) if d["id"] < other else (other, d["id"])
            level = int(row.get("level", 0))
            mask = 0
            for bit, field in (
                (1, "antagonistic_effect"), (2, "synergistic_effect"),
                (4, "absorption"), (8, "distribution"),
                (16, "metabolism"), (32, "excretion"), (64, "others"),
            ):
                if str(row.get(field, "0")) == "1":
                    mask |= bit
            iid = int(row.get("interaction_id", 0))
            seen_rows += 1
            if key in pairs:
                old = pairs[key]
                if old[0] != level:
                    conflict[(old[0], level)] += 1
                pairs[key] = [max(old[0], level), old[1] | mask, min(old[2], iid) if old[2] else iid]
            else:
                pairs[key] = [level, mask, iid]

    counts = defaultdict(lambda: [0, 0, 0, 0])
    per_drug = defaultdict(list)
    level_totals = Counter()
    for (a, b), (level, mask, iid) in pairs.items():
        la = 3 if level == 3 else 2 if level == 2 else 1 if level == 1 else 0
        counts[a][3 - la if la else 3] += 1
        counts[b][3 - la if la else 3] += 1
        per_drug[a].append((b, la, mask, iid))
        per_drug[b].append((a, la, mask, iid))
        level_totals[la] += 1

    out_drugs = []
    alias_hits = 0
    for d in drugs:
        name = d["name"]
        raw_alias = aliases.get(name, "")
        if isinstance(raw_alias, list):
            ar = raw_alias[0] if raw_alias else ""
            synonyms = raw_alias[1:]
        else:
            ar = raw_alias
            synonyms = []
        if ar:
            alias_hits += 1
        code = atc_by_drug.get(d["id"], "")
        rows = atc_rows.get(d["id"], [])
        cls = rows[1][1] if len(rows) > 2 else (rows[1][1] if len(rows) > 1 else "")
        c = counts[d["id"]]
        entry = {
            "i": d["id"],
            "n": name,
            "ar": ar,
            "a": code,
            "c": cls,
            "k": [c[0], c[1], c[2], c[3]],
        }
        if synonyms:
            entry["s"] = synonyms
        out_drugs.append(entry)

    (OUT / "drugs").mkdir(exist_ok=True)
    for d in drugs:
        rows = per_drug.get(d["id"], [])
        rows.sort(key=lambda r: (-r[1], r[0]))
        (OUT / "drugs" / f"{d['id']}.json").write_text(
            json.dumps(rows, separators=(",", ":")), encoding="utf-8"
        )

    (OUT / "drugs.json").write_text(
        json.dumps(out_drugs, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # ATC tree, five classification levels, drugs attached at their own code.
    tree: dict = {}
    for d in drugs:
        code = atc_by_drug.get(d["id"])
        rows = atc_rows.get(d["id"])
        if not code or not rows:
            continue
        node_map = tree
        last = None
        for lvl, (c, name) in enumerate(reversed(rows)):
            if c not in node_map:
                node_map[c] = {"code": c, "name": name, "level": lvl + 1, "children": {}, "drugs": []}
            last = node_map[c]
            node_map = last["children"]
        if last is not None:
            last["drugs"].append(d["id"])

    def prune(node_map: dict) -> None:
        for code in list(node_map):
            node = node_map[code]
            prune(node["children"])
            if not node["children"] and not node["drugs"]:
                del node_map[code]

    prune(tree)
    (OUT / "atc.json").write_text(
        json.dumps(tree, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    meta = {
        "edition": date.today().isoformat(),
        "source": "DDInter 2.0",
        "sourceUrl": "https://ddinter2.scbdd.com/",
        "citation": "Tian Y, Yi J, Wang N, Wu C, Peng J, Liu S, Yang G, Cao D. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Res. 2025;53(D1):D1356-D1362. doi:10.1093/nar/gkae726. PMID: 39180399",
        "license": "CC BY-NC-SA 4.0",
        "drugCount": len(drugs),
        "pairCount": len(pairs),
        "rowCount": seen_rows,
        "levels": {
            "major": level_totals[3],
            "moderate": level_totals[2],
            "minor": level_totals[1],
            "unknown": level_totals[0],
        },
        "conflicts": sum(conflict.values()),
        "conflictPairs": {f"{a}->{b}": n for (a, b), n in conflict.most_common()},
        "atcCovered": len(atc_by_drug),
        "missingDetail": len(missing_detail),
        "aliasHits": alias_hits,
        "aliasMisses": sorted(set(aliases) - {d["name"] for d in drugs}),
    }
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps({k: v for k, v in meta.items() if k not in ("conflictPairs", "aliasMisses")}, ensure_ascii=False, indent=2))
    print("alias misses:", len(meta["aliasMisses"]), meta["aliasMisses"][:20])


if __name__ == "__main__":
    main()
