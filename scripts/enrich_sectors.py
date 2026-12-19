"""
Curated incremental enrichment pass to ensure all 35/35 sectors of Louvreum's
interactive Louvre Palace floorplan (louvre-map.js) are covered by real,
verified exhibited artworks from collections.louvre.fr across the 8 main departments.

Sectors completed in this pass:
  - d-apollon  : Denon, Niveau 1, Salles 703-706 (Victoire de Samothrace + Galerie d'Apollon)
  - d-visconti : Denon, Niveau -2/-1, Salles 185-186 (Cour Visconti / Mosaïques d'Antioche & Syrie)
  - d-c        : Denon, Niveau 0, Salles 404-405 (Salle du Manège)
  - d-daru     : Denon, Niveau 0, Salles 406-430 (Galerie Daru & Salle d'Olympie)
  - s-med      : Sully, Niveau -1, Salles 130-145 (Salle Saint-Louis / Douves médiévales)
  (r-b-e       : Richelieu, Niveau -1, Salles 104-105 — populated via real room boundary alignment)
"""

import concurrent.futures
import json
import os
import re
import sys
import time
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_dataset as bd

CURATED_SECTOR_ARKS = [
    # d-apollon (Denon, Niveau 1, Salles 703-706)
    "cl010252531",  # Victoire de Samothrace (Salle 703)
    "cl010103491",  # Galerie d'Apollon (Salle 705)
    "cl010103492",  # Galerie d'Apollon (Salle 705)
    "cl010103512",  # Galerie d'Apollon (Salle 705)
    "cl010104305",  # Galerie d'Apollon (Salle 705)
    # d-visconti (Denon, Niveau -2/-1, Salles 185-186)
    "cl010250190",  # Mosaïque du Phénix (Salle 186)
    "cl010277136",  # Mosaïque, Antioche (Salle 186)
    "cl010277137",  # Mosaïque (Salle 186)
    "cl010277328",  # Mosaïque (Salle 186)
    "cl010277329",  # Mosaïque (Salle 186)
    "cl010277330",  # Mosaïque, Syrie (Salle 186)
    # d-c (Denon, Niveau 0, Salles 404-405 — Salle du Manège)
    "cl010275445",  # Jupiter (Salle 405)
    "cl010275490",  # Sénèque mourant (Salle 405)
    "cl010279168",  # Statue (Salle 405)
    "cl010250725",  # Alexandre Albani (Salle 405)
    "cl010279073",  # Jupiter de Versailles (Salle 405)
    "cl010278965",  # Statue (Salle 405)
    # d-daru (Denon, Niveau 0, Salles 406-430 — Galerie Daru & Olympie)
    "cl010279027",  # Métope du temple de Zeus à Olympie, Héraclès et le taureau (Salle 407)
    "cl010279028",  # Métope du temple de Zeus à Olympie (Salle 407)
    "cl010270201",  # Cratère des Niobides (Salle 407)
    # s-med (Sully, Niveau -1, Salles 130-145 — Douves médiévales / Salle Saint-Louis)
    "cl010114735",  # Chapel doré : casque de Charles VI (Salle 136, Objets d'art)
]


def main():
    t0 = time.time()
    json_path = os.path.join(bd.OUT_DIR, "artworks.json")
    existing = json.load(open(json_path, encoding="utf-8"))
    seen_ids = {a["id"] for a in existing}
    allowed_depts = {a["dept"] for a in existing}
    to_fetch = [ark for ark in CURATED_SECTOR_ARKS if ark not in seen_ids]
    print(f"Loaded {len(existing)} existing artworks across {len(allowed_depts)} departments.")
    print(f"Fetching {len(to_fetch)} curated sector artworks...")

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        raws = list(ex.map(bd.fetch_json, to_fetch))

    parsed = []
    for ark, d in zip(to_fetch, raws):
        if not d:
            print(f"  SKIP {ark}: fetch failed")
            continue
        aw = bd.parse_artwork(d, is_seed=True)
        if not aw:
            print(f"  SKIP {ark}: parse_artwork rejected")
            continue
        if aw["dept"] not in allowed_depts:
            print(f"  SKIP {ark}: outside 8 main departments ({aw['dept']})")
            continue
        if not re.match(r"^Salle\s+\d+", aw.get("rm", ""), re.I):
            print(f"  SKIP {ark}: no palace room ({aw.get('rm')!r})")
            continue
        parsed.append(aw)
        print(f"  + {aw['id']} | {aw['dept']:35s} | {aw['rm']} | {aw['t'][:40]}")

    print(f"\nVerifying HTTP 200 for {len(parsed)} image URLs...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        oks = list(ex.map(lambda a: bd.head_ok(a["img"]), parsed))
    verified = [a for a, ok in zip(parsed, oks) if ok]
    for a in verified:
        a.pop("_ex", None)
        a.pop("_seed", None)
        a.pop("_verified", None)
    print(f"Verified {len(verified)}/{len(parsed)} images OK.")

    combined = existing + verified
    final_list = bd.stratified_interleave(combined)
    for a in final_list:
        a.pop("_ex", None)
        a.pop("_seed", None)
        a.pop("_verified", None)

    jp, jsp = bd.save_outputs(final_list)
    print(f"\n=== DONE ({time.time()-t0:.1f}s) ===")
    print(f"Total artworks: {len(final_list)} (+{len(verified)})")
    print(f"Saved {jp} and {jsp} ({os.path.getsize(jsp)//1024} KB)")


if __name__ == "__main__":
    main()
