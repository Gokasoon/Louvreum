"""
Targeted incremental pass to enrich exhibited artworks in Aile Denon
(Peintures 700s, AGER 400s/170s, Sculptures 160s/400s, Arts de l'Islam 185-186, Galerie d'Apollon 705)
so Mode Visiteur & Mode Conservateur have balanced Richelieu / Sully / Denon coverage (~320+ works).
"""

import concurrent.futures
import json
import os
import random
import re
import sys
import time
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_dataset as bd

TARGET_NEW_DENON = 85

# Ranges rich in Aile Denon exhibited works: (label, ranges, dept_sub, quota)
DENON_TARGETS = [
    ("peintures_denon", [(53000, 68500)], "Peintures", 26),
    ("grece_rome_denon", [(250000, 309000)], "Antiquités grecques", 24),
    ("sculptures_denon", [(89000, 96999)], "Sculptures", 20),
    ("islam_denon", [(315000, 335000)], "Arts de l'Islam", 22),
]

SITEMAPS = [1, 2, 9, 10, 11, 17, 19, 20, 25]


def is_denon_room(data):
    rm = (data.get("room") or "") + " " + (data.get("currentLocation") or "")
    return bool(re.search(r"Aile\s+(?:Aile\s+)?Denon", rm, re.I)) and bool(re.search(r"Salle\s+\d+", rm, re.I))


def main():
    t0 = time.time()
    json_path = os.path.join(bd.OUT_DIR, "artworks.json")
    existing = json.load(open(json_path, encoding="utf-8"))
    seen_ids = {a["id"] for a in existing}
    print(f"Loaded {len(existing)} existing artworks.")

    # Gather real ARKs from relevant sitemaps
    all_nums = set()
    for sm_i in SITEMAPS:
        txt = bd.http_get_text(f"https://collections.louvre.fr/media/sitemap/sitemap{sm_i}.xml", timeout=25)
        if not txt:
            continue
        for num_s in re.findall(r"cl010(\d{6})", txt):
            all_nums.add(int(num_s))
    all_nums = sorted(all_nums)
    print(f"Collected {len(all_nums)} unique candidate ARKs from {len(SITEMAPS)} sitemaps.")

    rng = random.Random(20261221)
    new_denon = []

    for label, ranges, dept_sub, quota in DENON_TARGETS:
        cand_nums = [
            n for n in all_nums
            if any(lo <= n <= hi for lo, hi in ranges) and f"cl010{n:06d}" not in seen_ids
        ]
        rng.shuffle(cand_nums)
        max_try = min(len(cand_nums), quota * 18)
        cand_arks = [f"cl010{n:06d}" for n in cand_nums[:max_try]]
        print(f"\nScanning [{label}] for +{quota} exhibited Denon works (max_try={max_try})...")

        found = []
        idx = 0
        batch_size = 20
        while len(found) < quota and idx < len(cand_arks):
            batch = cand_arks[idx:idx + batch_size]
            idx += batch_size
            with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
                results = list(ex.map(bd.fetch_json, batch))
            for d in results:
                if not d or d["arkId"] in seen_ids:
                    continue
                if dept_sub.lower() not in (d.get("collection") or "").lower():
                    continue
                if not is_denon_room(d):
                    continue
                aw = bd.parse_artwork(d)
                if not aw:
                    continue
                # Ensure room string carries Denon + Salle + Niveau
                if not re.search(r"Aile\s+Denon", aw.get("rm", ""), re.I):
                    continue
                seen_ids.add(aw["id"])
                found.append(aw)
                if len(found) >= quota:
                    break
        print(f"  [{label}] found +{len(found)} Denon works (scanned {idx})")
        new_denon.extend(found)

    print(f"\nVerifying {len(new_denon)} new Denon image URLs...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        oks = list(ex.map(lambda a: bd.head_ok(a["img"]), new_denon))
    verified = [a for a, ok in zip(new_denon, oks) if ok]
    for a in verified:
        a.pop("_ex", None)
        a.pop("_seed", None)
        a.pop("_verified", None)
    print(f"  Verified {len(verified)} / {len(new_denon)} new Denon images.")

    combined = existing + verified
    # Keep existing order intact for first N items and interleave new items cleanly at the end or stratify?
    # Better: stratify the whole list cleanly so daily games also benefit from the new Denon masterpieces!
    final_list = bd.stratified_interleave(combined)
    for a in final_list:
        a.pop("_ex", None)
        a.pop("_seed", None)
        a.pop("_verified", None)

    jp, jsp = bd.save_outputs(final_list)

    wings = Counter()
    levels = Counter()
    for a in final_list:
        rm = a.get("rm") or ""
        mw = re.search(r"Aile\s+(Denon|Sully|Richelieu)", rm, re.I)
        ml = re.search(r"Niveau\s+(-?\d+)", rm, re.I)
        if mw and ml and re.search(r"Salle\s+\d+", rm, re.I):
            wings[mw.group(1).capitalize()] += 1
            levels[ml.group(1)] += 1

    print(f"\n=== Updated Dataset Summary ({time.time()-t0:.1f}s) ===")
    print(f"Total artworks: {len(final_list)} (+{len(verified)} new Denon)")
    print(f"Palais du Louvre exhibited with exact Salle+Aile+Niveau: {sum(wings.values())}")
    print("  By wing:", dict(wings))
    print("  By level:", dict(levels))
    print(f"Saved {jp} and {jsp} ({os.path.getsize(jsp)//1024} KB)")


if __name__ == "__main__":
    main()
