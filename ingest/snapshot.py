#!/usr/bin/env python3
"""Build a movie's seat snapshot (site/<slug>/data.js) from the catalog in site/movies.json.

  python ingest/snapshot.py dune            # one movie
  python ingest/snapshot.py --refreshing    # every movie with "refresh": true
"""
import argparse
import datetime as dt
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

import cineplex

SITE = Path(__file__).resolve().parent.parent / "site"
TORONTO = ZoneInfo("America/Toronto")


def build(movie, region, start, end, theatre_ids):
    names = cineplex.theatres()
    dates = [start + dt.timedelta(days=i) for i in range((end - start).days + 1)]
    with ThreadPoolExecutor(8) as pool:
        jobs = [(t, d) for t in theatre_ids for d in dates]
        shows = [s for res in pool.map(lambda j: cineplex.showtimes(j[0], j[1], movie["cineplexFilm"]), jobs)
                 for s in res]
        print(f"{movie['slug']}: {len(shows)} showtimes across {len(theatre_ids)} theatres", flush=True)

        first_per_room = {}
        for s in shows:
            s["layoutKey"] = f'{s["theatreId"]}|{s["auditorium"]}'
            first_per_room.setdefault(s["layoutKey"], s)
        layouts = dict(zip(first_per_room, pool.map(
            lambda s: cineplex.seat_layout(s["theatreId"], s["sessionId"]), first_per_room.values())))
        avail = pool.map(lambda s: cineplex.available_seats(s["theatreId"], s["sessionId"]), shows)

    # Store free seats as indices into the layout to keep data.js small.
    index = {k: {seat[0]: i for i, seat in enumerate(L["seats"])} for k, L in layouts.items()}
    for s, free in zip(shows, avail):
        idx = index[s["layoutKey"]]
        s["available"] = [idx[a] for a in free if a in idx]

    order = region.get("cityOrder", [])
    city_rank = lambda c: (order.index(c) if c in order else len(order), c)
    present = sorted({s["theatreId"] for s in shows} | set(theatre_ids))
    cities = {str(t): (names.get(t) or {}).get("city", "Other") for t in present}
    theatres = {str(t): (names.get(t) or {}).get("name", str(t)) for t in present}
    shows.sort(key=lambda s: (city_rank(cities[str(s["theatreId"])]), theatres[str(s["theatreId"])], s["start"]))
    return {
        "generatedAt": dt.datetime.now(TORONTO).isoformat(timespec="minutes")[:16],
        "movie": movie["cineplexFilm"],
        "theatres": theatres,
        "cities": cities,
        "cityOrder": sorted(set(cities.values()), key=city_rank),
        "layouts": layouts,
        "shows": shows,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("slugs", nargs="*", help="movie slugs from site/movies.json")
    ap.add_argument("--refreshing", action="store_true", help="every movie with refresh: true")
    ap.add_argument("--start", help="YYYY-MM-DD (default: today in Toronto)")
    ap.add_argument("--end", help="YYYY-MM-DD (default: start + daysAhead)")
    ap.add_argument("--theatres", help="comma-separated theatre IDs (default: the movie's region)")
    args = ap.parse_args()

    catalog = json.loads((SITE / "movies.json").read_text())
    movies = {m["slug"]: m for m in catalog["movies"]}
    slugs = [m["slug"] for m in catalog["movies"] if m.get("refresh")] if args.refreshing else args.slugs
    if not slugs:
        ap.error("name a movie slug or pass --refreshing")

    for slug in slugs:
        movie = movies[slug]
        region = catalog["regions"][movie["region"]]
        start = dt.date.fromisoformat(args.start) if args.start else dt.datetime.now(TORONTO).date()
        end = dt.date.fromisoformat(args.end) if args.end else start + dt.timedelta(days=movie.get("daysAhead", 35))
        ids = [int(x) for x in args.theatres.split(",")] if args.theatres else region["theatres"]
        data = build(movie, region, start, end, ids)
        out = SITE / slug / "data.js"
        out.write_text(f"window.DATA={json.dumps(data, separators=(',', ':'))};\n")
        print(f"wrote {out.relative_to(SITE.parent)}: {len(data['shows'])} shows, {out.stat().st_size / 1e6:.1f} MB", flush=True)


if __name__ == "__main__":
    main()
