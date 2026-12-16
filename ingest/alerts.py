"""Seat alerts, step 1: fetch the watched Dune showtimes (#1-3 rooms, Sat/Sun windows) with their seats.

Writes alerts-input.json for ingest/alerts.js, which applies the site's good-seat zones and posts alerts.
"""
import datetime as dt
import json
from zoneinfo import ZoneInfo

import cineplex

FILM = "dune-part-three"
WATCH = {7420: "Square One", 7408: "Vaughan", 7402: "Scotiabank"}  # rooms #1-3
LAST_DAY = dt.date(2026, 12, 20)


def watched(date, start):
    """Sat Dec 19: every show from 10am on. Sun Dec 20: from 10am to a 7:30pm start (no 9am, no Sunday night)."""
    hhmm = start[11:16]
    if hhmm < "10:00":
        return False
    return date == dt.date(2026, 12, 19) or (date == dt.date(2026, 12, 20) and hhmm <= "19:30")


def main():
    today = dt.datetime.now(ZoneInfo("America/Toronto")).date()
    out = {"done": today > LAST_DAY, "shows": []}
    if not out["done"]:
        for tid, name in WATCH.items():
            for date in (dt.date(2026, 12, 19), dt.date(2026, 12, 20)):
                for s in cineplex.showtimes(tid, date, FILM):
                    if "IMAX" not in s["experience"].split() or not watched(date, s["start"]):
                        continue
                    s["theatre"] = name
                    s["layout"] = cineplex.seat_layout(tid, s["sessionId"])
                    s["available"] = cineplex.available_seats(tid, s["sessionId"])
                    out["shows"].append(s)
    with open("alerts-input.json", "w") as f:
        json.dump(out, f)
    print(f"{len(out['shows'])} watched shows" + (" (watch window over)" if out["done"] else ""))


if __name__ == "__main__":
    main()
