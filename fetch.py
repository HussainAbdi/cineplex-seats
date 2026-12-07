#!/usr/bin/env python3
"""Fetch Cineplex showtimes + seat maps for a movie and write data.json."""
import argparse
import datetime as dt
import gzip
import json
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Public key embedded in cineplex.com's own JS bundles.
KEY = "dcdac5601d864addbc2675a2e96cb1f8"
SHOWTIMES_API = "https://apis.cineplex.com/prod/cpx/theatrical/api"
TICKETING_API = "https://apis.cineplex.com/prod/ticketing/api"

THEATRES = {
    7402: "Scotiabank Theatre Toronto",
}

SKIP_EXPERIENCES = {"ScreenX"}
IGNORED_TAGS = {"D-BOX"}


MIN_INTERVAL = 1 / 12  # ramp test on 2026-12-07 saw no errors up to 16 req/s
_lock = threading.Lock()
_next_slot = 0.0


def _throttle():
    global _next_slot
    with _lock:
        now = time.monotonic()
        wait = _next_slot - now
        _next_slot = max(now, _next_slot) + MIN_INTERVAL
    if wait > 0:
        time.sleep(wait)


def get(url, retries=5):
    global _next_slot
    req = urllib.request.Request(url, headers={
        "Ocp-Apim-Subscription-Key": KEY,
        "Accept-Encoding": "gzip",
        "User-Agent": "Mozilla/5.0",
    })
    for attempt in range(retries):
        _throttle()
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return json.loads(body) if body else None
        except urllib.error.HTTPError as e:
            if attempt == retries - 1:
                raise
            if e.code == 429:
                pause = float(e.headers.get("Retry-After") or 30)
                print(f"rate limited, pausing {pause:.0f}s", flush=True)
                with _lock:
                    _next_slot = max(_next_slot, time.monotonic() + pause)
            else:
                time.sleep(2 + attempt * 3)
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(2 + attempt * 3)


def showtimes(theatre_id, date, movie_slug):
    data = get(f"{SHOWTIMES_API}/v1/showtimes?language=en&locationId={theatre_id}"
               f"&date={date:%m/%d/%Y}") or []
    out = {}
    for t in data:
        for d in t["dates"]:
            for m in d["movies"]:
                if m["filmUrl"] != movie_slug:
                    continue
                for e in m["experiences"]:
                    types = [x for x in e["experienceTypes"] if x not in IGNORED_TAGS]
                    if SKIP_EXPERIENCES & set(types):
                        continue
                    for s in e["sessions"]:
                        sid = s["vistaSessionId"]
                        if sid in out:
                            continue
                        out[sid] = {
                            "theatreId": theatre_id,
                            "date": f"{date:%Y-%m-%d}",
                            "start": s["showStartDateTime"],
                            "sessionId": sid,
                            "experience": " ".join(types),
                            "is3D": "3D" in types,
                            "auditorium": s["auditorium"],
                            "seatsRemaining": s["seatsRemaining"],
                            "isSoldOut": s["isSoldOut"],
                            "link": f"https://www.cineplex.com/ticketing/preview?theatreId={theatre_id}"
                                    f"&showtimeId={sid}&dbox=false",
                        }
    return list(out.values())


def flatten_layout(raw):
    """Seats as [id, label, x, y, type, area, width]; screen is at y=0."""
    seats = []
    for area_key, area in (("standardSeats", "std"), ("dboxSeats", "dbox"), ("balconySeats", "balcony")):
        a = raw.get(area_key) or {}
        w = a.get("columnWidth") or 1
        for row in a.get("rows") or []:
            for s in row["seats"]:
                seats.append([s["id"], s["label"], round(a["left"] + (s["column"] + 0.5) * w, 3),
                              a["top"] + row["number"], s["type"], area, w])
    return {"seats": seats}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--movie", default="avengers-doomsday")
    ap.add_argument("--start", default="2026-12-17")
    ap.add_argument("--end", default="2026-12-31")
    ap.add_argument("--theatres", default=",".join(map(str, THEATRES)),
                    help="comma-separated theatre IDs")
    ap.add_argument("--out", default=str(Path(__file__).with_name("data.json")))
    args = ap.parse_args()

    theatre_ids = [int(x) for x in args.theatres.split(",")]
    listing = get(f"{SHOWTIMES_API}/v1/theatres?language=en") or {}
    names = {t["theatreId"]: t["theatreName"] for v in listing.values() if isinstance(v, list) for t in v}
    start, end = dt.date.fromisoformat(args.start), dt.date.fromisoformat(args.end)
    dates = [start + dt.timedelta(days=i) for i in range((end - start).days + 1)]

    with ThreadPoolExecutor(8) as pool:
        jobs = [(t, d) for t in theatre_ids for d in dates]
        shows = [s for res in pool.map(lambda j: showtimes(j[0], j[1], args.movie), jobs) for s in res]
        print(f"{len(shows)} showtimes across {len(theatre_ids)} theatre(s)")

        layouts = {}
        first_show_per_room = {}
        for s in shows:
            s["layoutKey"] = f'{s["theatreId"]}|{s["auditorium"]}'
            first_show_per_room.setdefault(s["layoutKey"], s)
        for key, raw in zip(first_show_per_room, pool.map(
                lambda s: get(f'{TICKETING_API}/v1/theatre/{s["theatreId"]}/showtime/{s["sessionId"]}/seat-layout'),
                first_show_per_room.values())):
            layouts[key] = flatten_layout(raw)

        def availability(s):
            a = get(f'{TICKETING_API}/v1/theatre/{s["theatreId"]}/showtime/{s["sessionId"]}'
                    f'/seat-availability?preview=true')
            return [k for k, v in (a or {}).get("seatAvailabilities", {}).items() if v == "Available"]

        for s, avail in zip(shows, pool.map(availability, shows)):
            s["available"] = avail

    shows.sort(key=lambda s: (s["theatreId"], s["start"]))
    data = {
        "generatedAt": dt.datetime.now().isoformat(timespec="minutes"),
        "movie": args.movie,
        "theatres": {str(t): names.get(t) or THEATRES.get(t, str(t)) for t in theatre_ids},
        "layouts": layouts,
        "shows": shows,
    }
    payload = json.dumps(data, separators=(",", ":"))
    out = Path(args.out)
    out.write_text(payload)
    out.with_suffix(".js").write_text(f"window.DATA={payload};\n")
    print(f"wrote {out} and {out.with_suffix('.js')}")


if __name__ == "__main__":
    main()
