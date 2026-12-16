#!/usr/bin/env python3
"""Fetch US market data from Yahoo Finance and write data.json (stdlib only)."""
import json
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

SYMBOLS = [
    ("^GSPC", "標普500", "index"), ("^IXIC", "納斯達克綜合", "index"),
    ("^DJI", "道瓊斯工業", "index"), ("^RUT", "羅素2000", "index"),
    ("^VIX", "VIX恐慌指數", "index"),
    ("AAPL", "蘋果", "stock"), ("MSFT", "微軟", "stock"),
    ("NVDA", "英偉達", "stock"), ("AMZN", "亞馬遜", "stock"),
    ("GOOGL", "Alphabet", "stock"), ("META", "Meta", "stock"),
    ("TSLA", "Tesla", "stock"), ("AVGO", "博通", "stock"),
    ("JPM", "摩根大通", "stock"), ("COST", "Costco", "stock"),
    ("WMT", "沃爾瑪", "stock"), ("UUUU", "Energy Fuels", "stock"),
    ("SPY", "SPY", "etf"), ("QQQ", "QQQ", "etf"), ("DIA", "DIA", "etf"),
    ("IWM", "IWM", "etf"), ("VTI", "VTI", "etf"), ("XLK", "XLK", "etf"),
    ("SCHD", "SCHD", "etf"), ("GLD", "GLD", "etf"),
]
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}


def fetch_one(entry):
    symbol, name, group = entry
    enc = urllib.parse.quote(symbol, safe="")
    last_err = None
    for host in ("query1", "query2"):
        url = (f"https://{host}.finance.yahoo.com/v8/finance/chart/{enc}"
               "?range=1y&interval=1d&includePrePost=false")
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, headers=UA)
                with urllib.request.urlopen(req, timeout=40) as resp:
                    payload = json.load(resp)
                result = payload["chart"]["result"][0]
                meta = result["meta"]
                stamps = result.get("timestamp") or []
                quote = result["indicators"]["quote"][0]
                closes = quote.get("close") or []
                adj = None
                adj_list = result["indicators"].get("adjclose") or []
                if adj_list:
                    adj = adj_list[0].get("adjclose")
                series = []
                for i, ts in enumerate(stamps):
                    val = None
                    if adj and i < len(adj) and adj[i] is not None:
                        val = adj[i]
                    elif i < len(closes):
                        val = closes[i]
                    if val is None:
                        continue
                    day = datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d")
                    series.append([day, round(float(val), 4)])
                if not series:
                    raise ValueError("empty series")
                price = meta.get("regularMarketPrice") or series[-1][1]
                market_time = meta.get("regularMarketTime")
                last_day = series[-1][0]
                market_day = (datetime.fromtimestamp(market_time, timezone.utc)
                              .strftime("%Y-%m-%d") if market_time else None)
                if market_day == last_day and len(series) > 1:
                    prev = series[-2][1]
                else:
                    prev = series[-1][1]
                change = price - prev
                keep = 260 if group == "index" else 150
                return {
                    "symbol": symbol, "name": name, "group": group,
                    "price": round(float(price), 4), "prev_close": round(float(prev), 4),
                    "change": round(change, 4),
                    "change_pct": round(change / prev * 100, 4) if prev else 0,
                    "currency": meta.get("currency", "USD"),
                    "market_time": market_time,
                    "series": series[-keep:],
                }
            except Exception as exc:  # noqa: BLE001 - retry then report
                last_err = exc
                time.sleep(2 * (attempt + 1))
    return {"symbol": symbol, "name": name, "group": group,
            "error": str(last_err), "series": []}


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else "data.json"
    with ThreadPoolExecutor(max_workers=8) as pool:
        symbols = list(pool.map(fetch_one, SYMBOLS))
    ok = [s for s in symbols if s.get("series")]
    print(f"fetched {len(ok)}/{len(symbols)} symbols")
    for s in symbols:
        if not s.get("series"):
            print("FAILED", s["symbol"], s.get("error"))
    if len(ok) < 20:
        print("Too few symbols fetched; not writing snapshot.")
        return 1
    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "Yahoo Finance",
        "symbols": symbols,
    }
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    print("wrote", out_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
