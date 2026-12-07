#!/usr/bin/env python3
"""Merge fetch.py outputs into one compact data.js (free seats stored as layout indices)."""
import argparse
import json
from pathlib import Path

from fetch import SHOWTIMES_API, get

CITY_ORDER = ["Milton", "Toronto", "Mississauga", "Oakville"]

ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("inputs", nargs="+")
ap.add_argument("--drop", default="", help="comma-separated theatre IDs to leave out")
args = ap.parse_args()
drop = {x for x in args.drop.split(",") if x}

merged = {"layouts": {}, "shows": [], "theatres": {}}
for p in args.inputs:
    d = json.loads(Path(p).read_text())
    merged["movie"] = d["movie"]
    merged["generatedAt"] = min(merged.get("generatedAt", d["generatedAt"]), d["generatedAt"])
    merged["theatres"].update({k: v for k, v in d["theatres"].items() if k not in drop})
    merged["layouts"].update({k: v for k, v in d["layouts"].items() if k.split("|")[0] not in drop})
    merged["shows"] += [s for s in d["shows"] if str(s["theatreId"]) not in drop]

listing = get(f"{SHOWTIMES_API}/v1/theatres?language=en") or {}
cities = {str(t["theatreId"]): t["location"]["city"] for v in listing.values() if isinstance(v, list) for t in v}
merged["cities"] = {t: cities.get(t, "Other") for t in merged["theatres"]}


def rank(tid):
    c = merged["cities"][tid]
    return (CITY_ORDER.index(c) if c in CITY_ORDER else len(CITY_ORDER), c, merged["theatres"][tid])


merged["cityOrder"] = sorted(set(merged["cities"].values()), key=lambda c: (CITY_ORDER.index(c) if c in CITY_ORDER else len(CITY_ORDER), c))

index = {k: {s[0]: i for i, s in enumerate(L["seats"])} for k, L in merged["layouts"].items()}
for s in merged["shows"]:
    idx = index[s["layoutKey"]]
    s["available"] = [idx[a] if isinstance(a, str) else a for a in s["available"] if not isinstance(a, str) or a in idx]
merged["shows"].sort(key=lambda s: (rank(str(s["theatreId"])), s["start"]))

out = Path(args.out)
out.write_text(f"window.DATA={json.dumps(merged, separators=(',', ':'))};\n")
print(f"wrote {out}: {len(merged['shows'])} shows, {len(merged['theatres'])} theatres, {out.stat().st_size / 1e6:.1f} MB")
print("city order:", merged["cityOrder"])
