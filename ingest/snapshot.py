#!/usr/bin/env python3
"""Build a movie's seat snapshot (site/<slug>/data.js) from the catalog in site/movies.json.

  python ingest/snapshot.py dune            # one movie
  python ingest/snapshot.py --refreshing    # every movie with "refresh": true

Incremental mode (default): loads the previous snapshot and skips API calls
for showtimes whose availability hasn't changed. Use --full to force a
complete refetch, or --previous PATH_OR_URL to point at a specific snapshot.
"""
import argparse
import datetime as dt
import json
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

import cineplex

SITE = Path(__file__).resolve().parent.parent / "site"
TORONTO = ZoneInfo("America/Toronto")
PAGES_BASE = "https://hussainabdi.github.io/cineplex-seats"


def _load_previous(slug, previous_arg):
    """Load and parse a previous data.js snapshot. Returns the parsed dict or None."""
    if previous_arg is None:
        source = f"{PAGES_BASE}/{slug}/data.js"
    else:
        source = previous_arg

    try:
        if source.startswith(("http://", "https://")):
            req = urllib.request.Request(source, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                text = r.read().decode()
        else:
            text = Path(source).read_text()
    except (urllib.error.URLError, OSError) as e:
        print(f"  previous snapshot unavailable ({e}), doing full fetch", flush=True)
        return None

    prefix = "window.DATA="
    if not text.startswith(prefix):
        print("  previous snapshot not parseable, doing full fetch", flush=True)
        return None
    try:
        return json.loads(text[len(prefix):].rstrip().rstrip(";"))
    except json.JSONDecodeError:
        print("  previous snapshot not parseable, doing full fetch", flush=True)
        return None


def build(movie, region, start, end, theatre_ids, *, previous=None):
    now_iso = dt.datetime.now(TORONTO).isoformat(timespec="seconds")
    names = cineplex.theatres()
    dates = [start + dt.timedelta(days=i) for i in range((end - start).days + 1)]

    stats = {"showtimes_api": 0, "layouts_fetched": 0, "layouts_reused": 0,
             "avail_fetched": 0, "avail_copied": 0, "layouts_refetched": 0}

    # --- Index previous snapshot ---
    prev_shows = {}
    prev_layouts = {}
    if previous:
        for s in previous.get("shows", []):
            prev_shows[s["sessionId"]] = s
        prev_layouts = previous.get("layouts", {})

    # --- Phase 1: fetch showtimes (always fresh) ---
    with ThreadPoolExecutor(8) as pool:
        jobs = [(t, d) for t in theatre_ids for d in dates]
        stats["showtimes_api"] = len(jobs)
        shows = [s for res in pool.map(lambda j: cineplex.showtimes(j[0], j[1], movie["cineplexFilm"]), jobs)
                 for s in res]
        print(f"{movie['slug']}: {len(shows)} showtimes across {len(theatre_ids)} theatres", flush=True)

        # --- Phase 2: layouts (reuse known theatreId|auditorium keys) ---
        for s in shows:
            s["layoutKey"] = f'{s["theatreId"]}|{s["auditorium"]}'

        first_per_room = {}
        for s in shows:
            first_per_room.setdefault(s["layoutKey"], s)

        layouts = {}
        reused_layout_keys = set()
        to_fetch_layout = {}
        for key, representative in first_per_room.items():
            if key in prev_layouts:
                layouts[key] = prev_layouts[key]
                reused_layout_keys.add(key)
                stats["layouts_reused"] += 1
            else:
                to_fetch_layout[key] = representative

        if to_fetch_layout:
            fetched = dict(zip(to_fetch_layout, pool.map(
                lambda s: cineplex.seat_layout(s["theatreId"], s["sessionId"]), to_fetch_layout.values())))
            layouts.update(fetched)
            stats["layouts_fetched"] += len(fetched)

        # --- Phase 3: seat availability (copy when safe, fetch otherwise) ---
        now_dt = dt.datetime.now(TORONTO)
        copy_cutoff = dt.timedelta(hours=24)

        to_fetch_avail = []
        copied_indices = []

        for i, s in enumerate(shows):
            prev = prev_shows.get(s["sessionId"])
            can_copy = (
                prev is not None
                and prev.get("layoutKey") == s["layoutKey"]
                and s["layoutKey"] in reused_layout_keys
                and prev.get("seatsRemaining") == s["seatsRemaining"]
                and prev.get("isSoldOut") == s["isSoldOut"]
                and _start_far_enough(s["start"], now_dt, copy_cutoff)
                and _fetched_recently(prev.get("fetchedAt"), now_dt, copy_cutoff)
            )
            if can_copy:
                s["available"] = prev["available"]
                s["fetchedAt"] = prev["fetchedAt"]
                copied_indices.append(i)
                stats["avail_copied"] += 1
            else:
                to_fetch_avail.append((i, s))

        if to_fetch_avail:
            results = list(pool.map(
                lambda pair: cineplex.available_seats(pair[1]["theatreId"], pair[1]["sessionId"]),
                to_fetch_avail))
            stats["avail_fetched"] += len(results)

            # Check for seat ids missing from reused layouts and refetch if needed.
            refetch_keys = set()
            for (idx, s), free_ids in zip(to_fetch_avail, results):
                if s["layoutKey"] in reused_layout_keys:
                    layout_seat_ids = {seat[0] for seat in layouts[s["layoutKey"]]["seats"]}
                    if any(fid not in layout_seat_ids for fid in free_ids):
                        refetch_keys.add(s["layoutKey"])

            if refetch_keys:
                refetch_reps = {k: first_per_room[k] for k in refetch_keys}
                fresh = dict(zip(refetch_reps, pool.map(
                    lambda s: cineplex.seat_layout(s["theatreId"], s["sessionId"]), refetch_reps.values())))
                layouts.update(fresh)
                stats["layouts_refetched"] += len(fresh)
                reused_layout_keys -= refetch_keys

                # Re-fetch availability for previously-copied showtimes whose layout was refetched.
                re_copy = [(i, shows[i]) for i in copied_indices if shows[i]["layoutKey"] in refetch_keys]
                if re_copy:
                    re_results = list(pool.map(
                        lambda pair: cineplex.available_seats(pair[1]["theatreId"], pair[1]["sessionId"]),
                        re_copy))
                    stats["avail_fetched"] += len(re_results)
                    stats["avail_copied"] -= len(re_results)
                    for (idx, s), free_ids in zip(re_copy, re_results):
                        to_fetch_avail.append((idx, s))
                        results.append(free_ids)

            # Convert fetched availability to indices.
            index_cache = {}
            for (idx, s), free_ids in zip(to_fetch_avail, results):
                lk = s["layoutKey"]
                if lk not in index_cache:
                    index_cache[lk] = {seat[0]: i for i, seat in enumerate(layouts[lk]["seats"])}
                seat_idx = index_cache[lk]
                s["available"] = [seat_idx[a] for a in free_ids if a in seat_idx]
                s["fetchedAt"] = now_iso

    # Also set fetchedAt on copied shows that had no prior fetchedAt.
    for i in copied_indices:
        shows[i].setdefault("fetchedAt", now_iso)

    order = region.get("cityOrder", [])
    city_rank = lambda c: (order.index(c) if c in order else len(order), c)
    present = sorted({s["theatreId"] for s in shows} | set(theatre_ids))
    cities = {str(t): (names.get(t) or {}).get("city", "Other") for t in present}
    theatres = {str(t): (names.get(t) or {}).get("name", str(t)) for t in present}
    shows.sort(key=lambda s: (city_rank(cities[str(s["theatreId"])]), theatres[str(s["theatreId"])], s["start"]))

    _print_stats(stats)

    return {
        "generatedAt": dt.datetime.now(TORONTO).isoformat(timespec="minutes")[:16],
        "generatedAtUtc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "movie": movie["cineplexFilm"],
        "theatres": theatres,
        "cities": cities,
        "cityOrder": sorted(set(cities.values()), key=city_rank),
        "layouts": layouts,
        "shows": shows,
    }


def _start_far_enough(start_str, now, cutoff):
    """True if the showtime starts more than `cutoff` from now."""
    try:
        start = dt.datetime.fromisoformat(start_str)
        if start.tzinfo is None:
            start = start.replace(tzinfo=TORONTO)
        return (start - now) > cutoff
    except (ValueError, TypeError):
        return False


def _fetched_recently(fetched_at, now, cutoff):
    """True if fetchedAt is within `cutoff` of now."""
    if not fetched_at:
        return False
    try:
        fetched = dt.datetime.fromisoformat(fetched_at)
        if fetched.tzinfo is None:
            fetched = fetched.replace(tzinfo=TORONTO)
        return (now - fetched) < cutoff
    except (ValueError, TypeError):
        return False


def _print_stats(stats):
    total_avail = stats["avail_fetched"] + stats["avail_copied"]
    total_layouts = stats["layouts_fetched"] + stats["layouts_reused"] + stats["layouts_refetched"]
    print(f"\n  API calls:", flush=True)
    print(f"    showtimes:    {stats['showtimes_api']} lookups", flush=True)
    print(f"    layouts:      {stats['layouts_fetched']} fetched, {stats['layouts_reused']} reused"
          + (f", {stats['layouts_refetched']} refetched" if stats["layouts_refetched"] else ""), flush=True)
    print(f"    availability: {stats['avail_fetched']} fetched, {stats['avail_copied']} copied"
          + (f" ({stats['avail_copied'] * 100 // total_avail}% saved)" if total_avail else ""), flush=True)
    made = stats["showtimes_api"] + stats["layouts_fetched"] + stats["layouts_refetched"] + stats["avail_fetched"] + 1
    skipped = stats["layouts_reused"] + stats["avail_copied"]
    print(f"    total:        {made} calls made, {skipped} skipped\n", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("slugs", nargs="*", help="movie slugs from site/movies.json")
    ap.add_argument("--refreshing", action="store_true", help="every movie with refresh: true")
    ap.add_argument("--start", help="YYYY-MM-DD (default: today in Toronto)")
    ap.add_argument("--end", help="YYYY-MM-DD (default: start + daysAhead)")
    ap.add_argument("--theatres", help="comma-separated theatre IDs (default: the movie's region)")
    ap.add_argument("--previous", help="path or URL to the previous data.js (default: live Pages URL)")
    ap.add_argument("--full", action="store_true", help="skip incremental mode, fetch everything fresh")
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

        previous = None
        if not args.full:
            print(f"loading previous snapshot for {slug}...", flush=True)
            previous = _load_previous(slug, args.previous)
            if previous:
                prev_count = len(previous.get("shows", []))
                print(f"  loaded {prev_count} previous showtimes", flush=True)

        data = build(movie, region, start, end, ids, previous=previous)
        out = SITE / slug / "data.js"
        out.write_text(f"window.DATA={json.dumps(data, separators=(',', ':'))};\n")
        print(f"wrote {out.relative_to(SITE.parent)}: {len(data['shows'])} shows, {out.stat().st_size / 1e6:.1f} MB", flush=True)


BLOCKED = 3  # exit code: Cineplex refused the seat checks (the workflow keeps the last published data)

if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as e:
        if e.code == 403 and "seat-availability" in (e.url or ""):
            print("Cineplex refused the seat checks (HTTP 403, its bot block); nothing written.", flush=True)
            sys.exit(BLOCKED)
        raise
