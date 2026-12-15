#!/usr/bin/env python3
"""Usage: python ingest/ramp.py [rates] [movie-slug]
Step up request rate against the seat-availability API; stop at the first non-JSON/non-200 response."""
import gzip
import json
import statistics
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from cineplex import KEY, TICKETING_API

RATES = [int(x) for x in (sys.argv[1] if len(sys.argv) > 1 else "4,6,8,12,16").split(",")]
STEP_SECONDS = 30

data_js = Path(__file__).resolve().parent.parent / "site" / (sys.argv[2] if len(sys.argv) > 2 else "dune") / "data.js"
shows = json.loads(data_js.read_text().removeprefix("window.DATA=").rstrip().rstrip(";"))["shows"]
urls = [f'{TICKETING_API}/v1/theatre/{s["theatreId"]}/showtime/{s["sessionId"]}/seat-availability?preview=true'
        for s in shows]
stop = threading.Event()


def hit(url):
    req = urllib.request.Request(url, headers={"Ocp-Apim-Subscription-Key": KEY, "Accept-Encoding": "gzip",
                                               "User-Agent": "Mozilla/5.0"})
    t = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                body = gzip.decompress(body)
            ok = "json" in (r.headers.get("Content-Type") or "")
            if ok:
                json.loads(body)
            return r.status if ok else f"{r.status} non-JSON: {body[:120]!r}", time.monotonic() - t
    except urllib.error.HTTPError as e:
        return f"HTTP {e.code} {e.headers.get('Retry-After') or ''}".strip(), time.monotonic() - t
    except Exception as e:
        return f"error {type(e).__name__}: {e}", time.monotonic() - t


i = 0
with ThreadPoolExecutor(48) as pool:
    for rate in RATES:
        start = time.monotonic()
        futures = []
        n = 0
        while time.monotonic() - start < STEP_SECONDS and not stop.is_set():
            target = start + n / rate
            delay = target - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            futures.append(pool.submit(hit, urls[i % len(urls)]))
            i += 1
            n += 1
            if any(f.done() and f.result()[0] != 200 for f in futures[-50:]):
                stop.set()
        results = [f.result() for f in futures]
        lat = sorted(r[1] for r in results)
        bad = [r[0] for r in results if r[0] != 200]
        elapsed = time.monotonic() - start
        print(f"{rate:>3}/s target  {len(results):>4} reqs in {elapsed:5.1f}s ({len(results) / elapsed:5.1f}/s)  "
              f"p50 {statistics.median(lat):.2f}s  p95 {lat[int(len(lat) * .95) - 1]:.2f}s  failures {len(bad)}", flush=True)
        if bad:
            print("  first failure:", bad[0], flush=True)
            stop.set()
        if stop.is_set():
            print("stopped early", flush=True)
            break
print("done", flush=True)
