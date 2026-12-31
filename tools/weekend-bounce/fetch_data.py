"""Download the candles the weekend-bounce replay tests need, into tools/weekend-bounce/.cache/ (not committed).

  python3 tools/weekend-bounce/fetch_data.py [--start 2023-12-15] [--end now]

- Binance BTCUSDT 15m spot klines (public market-data mirror data-api.binance.vision), volume in BTC.
- Coinbase BTC-USD 15m spot candles (api.exchange.coinbase.com), volume in BTC. Coinbase leaves out
  intervals with no trades; those stay missing here and the strategy treats them as missing.
- Hyperliquid BTC perp: the latest 15m candles (at most 5000), meta (szDecimals) and hourly funding.
Re-running only fetches what's missing at the end of each file.
"""
import argparse, json, os, sys, time, urllib.request, urllib.error
from datetime import datetime, timezone

CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
STEP = 15 * 60 * 1000
UA = {"User-Agent": "Aureous-replay/1.0"}


def get(url, data=None, tries=6):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                         headers={**UA, **({"Content-Type": "application/json"} if data is not None else {})})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            code = getattr(e, "code", None)
            wait = 2 ** i if code in (None, 429, 418, 500, 502, 503, 504) else None
            if wait is None or i == tries - 1:
                raise
            time.sleep(wait)


def load(name):
    p = os.path.join(CACHE, name)
    return json.load(open(p)) if os.path.exists(p) else []


def save(name, rows):
    os.makedirs(CACHE, exist_ok=True)
    tmp = os.path.join(CACHE, name + ".tmp")
    json.dump(rows, open(tmp, "w"))
    os.replace(tmp, os.path.join(CACHE, name))


def ms(s):
    return int(datetime.fromisoformat(s).replace(tzinfo=timezone.utc).timestamp() * 1000)


def binance(start, end):
    rows = load("binance_15m.json")                       # [t, o, h, l, c, v]
    have = {r[0] for r in rows}
    t = max([start] + [r[0] + STEP for r in rows])
    while t < end:
        k = get(f"https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=15m&startTime={t}&limit=1000")
        if not k:
            break
        for x in k:
            if x[0] not in have and x[0] + STEP <= end:
                rows.append([x[0], float(x[1]), float(x[2]), float(x[3]), float(x[4]), float(x[5])]); have.add(x[0])
        t = k[-1][0] + STEP
        print("binance", datetime.fromtimestamp(t / 1000, timezone.utc).isoformat(), len(rows), file=sys.stderr)
        time.sleep(0.15)
    rows.sort(key=lambda r: r[0]); save("binance_15m.json", rows)


def coinbase(start, end):
    rows = load("coinbase_15m.json")                      # [t, o, h, l, c, v]
    have = {r[0] for r in rows}
    t = max([start] + [r[0] + STEP for r in rows])
    while t < end:
        stop = min(end, t + 300 * STEP)
        s = datetime.fromtimestamp(t / 1000, timezone.utc).isoformat().replace("+00:00", "Z")
        e = datetime.fromtimestamp((stop - 1) / 1000, timezone.utc).isoformat().replace("+00:00", "Z")
        k = get(f"https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=900&start={s}&end={e}")
        for x in k:                                        # [time s, low, high, open, close, volume]
            tt = int(x[0]) * 1000
            if tt not in have and t <= tt and tt + STEP <= end:
                rows.append([tt, float(x[3]), float(x[2]), float(x[1]), float(x[4]), float(x[5])]); have.add(tt)
        t = stop
        print("coinbase", e, len(rows), file=sys.stderr)
        time.sleep(0.2)
    rows.sort(key=lambda r: r[0]); save("coinbase_15m.json", rows)


def hyperliquid(end):
    info = "https://api.hyperliquid.xyz/info"
    old = {r[0]: r for r in load("hl_15m.json")}
    k = get(info, {"type": "candleSnapshot", "req": {"coin": "BTC", "interval": "15m", "startTime": end - 5000 * STEP, "endTime": end}})
    for x in k:
        if int(x["t"]) + STEP <= end:                      # closed candles only
            old[int(x["t"])] = [int(x["t"]), float(x["o"]), float(x["h"]), float(x["l"]), float(x["c"]), float(x["v"])]
    save("hl_15m.json", sorted(old.values()))
    meta = get(info, {"type": "meta"})
    save("hl_meta.json", next(u for u in meta["universe"] if u["name"] == "BTC"))
    fund = {r["time"]: r for r in load("hl_funding.json")}
    t = min([end - 60 * 86400000] + [max(fund) + 1] if fund else [end - 60 * 86400000])
    while t < end:                                         # paginated: 500 rows a page
        page = get(info, {"type": "fundingHistory", "coin": "BTC", "startTime": t})
        if not page:
            break
        for r in page:
            fund[r["time"]] = {"time": r["time"], "rate": float(r["fundingRate"])}
        if len(page) < 500:
            break
        t = page[-1]["time"] + 1
    save("hl_funding.json", sorted(fund.values(), key=lambda r: r["time"]))
    print("hyperliquid", len(old), "candles,", len(fund), "funding", file=sys.stderr)


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("--start", default="2023-12-15")
    a.add_argument("--end", default="now")
    o = a.parse_args()
    end = (int(time.time() * 1000) // STEP) * STEP if o.end == "now" else ms(o.end)
    hyperliquid(end)
    binance(ms(o.start), end)
    coinbase(ms(o.start), end)
