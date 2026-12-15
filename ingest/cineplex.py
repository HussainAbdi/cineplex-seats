#!/usr/bin/env python3
"""Client for Cineplex's unofficial web API: theatres, showtimes, seat layouts, seat availability."""
import gzip
import json
import threading
import time
import urllib.error
import urllib.request

# Public key embedded in cineplex.com's own JS bundles.
KEY = "dcdac5601d864addbc2675a2e96cb1f8"
SHOWTIMES_API = "https://apis.cineplex.com/prod/cpx/theatrical/api"
TICKETING_API = "https://apis.cineplex.com/prod/ticketing/api"

SKIP_EXPERIENCES = {"ScreenX"}  # side-wall screens: seat maps don't mean much
IGNORED_TAGS = {"D-BOX"}        # same session as the regular listing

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


def theatres():
    """{theatreId: {name, city}} for every Cineplex theatre."""
    listing = get(f"{SHOWTIMES_API}/v1/theatres?language=en") or {}
    return {t["theatreId"]: {"name": t["theatreName"], "city": t["location"]["city"]}
            for v in listing.values() if isinstance(v, list) for t in v}


def showtimes(theatre_id, date, film):
    """Sessions of one film at one theatre on one date (D-BOX duplicates folded, ScreenX skipped)."""
    data = get(f"{SHOWTIMES_API}/v1/showtimes?language=en&locationId={theatre_id}"
               f"&date={date:%m/%d/%Y}") or []
    out = {}
    for t in data:
        for d in t["dates"]:
            for m in d["movies"]:
                if m["filmUrl"] != film:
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


def seat_layout(theatre_id, session_id):
    """Seats as [id, label, x, y, type, area, width]; the screen is at y=0."""
    raw = get(f"{TICKETING_API}/v1/theatre/{theatre_id}/showtime/{session_id}/seat-layout") or {}
    seats = []
    for area_key, area in (("standardSeats", "std"), ("dboxSeats", "dbox"), ("balconySeats", "balcony")):
        a = raw.get(area_key) or {}
        w = a.get("columnWidth") or 1
        for row in a.get("rows") or []:
            for s in row["seats"]:
                seats.append([s["id"], s["label"], round(a["left"] + (s["column"] + 0.5) * w, 3),
                              a["top"] + row["number"], s["type"], area, w])
    return {"seats": seats}


def available_seats(theatre_id, session_id):
    """Ids of the seats still free for a session."""
    a = get(f"{TICKETING_API}/v1/theatre/{theatre_id}/showtime/{session_id}/seat-availability?preview=true")
    return [k for k, v in (a or {}).get("seatAvailabilities", {}).items() if v == "Available"]
