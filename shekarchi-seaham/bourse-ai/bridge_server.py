"""
سرور واسط (Bridge) — روی سیستم خودتان اجرا کنید، نه روی سرور برنامه
اگر TSETMC از سیستم شما باز می‌شود ولی از سرور برنامه نه، این اسکریپت داده را از
اینجا می‌گیرد و به‌صورت CSV ساده در اختیار برنامه می‌گذارد.

اجرا:
    python3 bridge_server.py                     # پورت ۸۸۹۹
    python3 bridge_server.py --port 9000 --proxy http://127.0.0.1:8080

سپس در تب «اتصال به منبع داده» مقدار زیر را در «منبع دلخواه CSV» بگذارید:
    http://127.0.0.1:8899/history?symbol={symbol}

مسیرها:
    /history?symbol=فولاد   → CSV: تاریخ,باز,بیشترین,کمترین,پایانی,حجم
    /health                 → وضعیت
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ARGS = None
KNOWN_INS = {
    "فولاد": "46348559193224090", "فملی": "35425587644337450",
    "شپنا": "7745894403636165", "خودرو": "65883838195688438",
    "وبملت": "778253364357513", "همراه": "22844681877462641",
    "کگل": "35700344742885862", "کچاد": "38080169274442343",
    "شبندر": "39766323435458574", "شفن": "35339580192109486",
}


def opener():
    if ARGS.proxy:
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": ARGS.proxy, "https": ARGS.proxy}))
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def get(url, timeout=15):
    req = urllib.request.Request(url, headers={
        "User-Agent": ARGS.ua,
        "Accept": "application/json,text/plain,*/*",
        "Referer": "https://www.tsetmc.com/",
    })
    with opener().open(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "ignore")


def ins_code(symbol):
    if symbol in KNOWN_INS:
        return KNOWN_INS[symbol]
    js = json.loads(get("https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/"
                        + urllib.parse.quote(symbol)))
    items = js.get("instrumentSearch") or []
    if not items:
        raise ValueError("نماد پیدا نشد")
    code = str(items[0]["insCode"])
    KNOWN_INS[symbol] = code
    return code


def history_csv(symbol):
    """خروجی CSV از TSETMC (CDN جدید، در صورت خطا نسخه قدیم)"""
    errors = []
    try:
        code = ins_code(symbol)
        js = json.loads(get(f"https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/{code}/0"))
        rows = js.get("closingPriceDaily") or []
        lines = ["تاریخ,باز,بیشترین,کمترین,پایانی,حجم"]
        for r in rows:
            d = str(r.get("dEven"))
            c = r.get("pClosing") or r.get("pDrCotVal")
            if not c:
                continue
            lines.append(f"{d[:4]}-{d[4:6]}-{d[6:8]},{r.get('priceFirst')},{r.get('priceMax')},"
                         f"{r.get('priceMin')},{c},{r.get('qTotTran5J') or 0}")
        if len(lines) > 5:
            return "\n".join(lines)
        errors.append("cdn: پاسخ خالی")
    except Exception as e:  # noqa: BLE001
        errors.append(f"cdn: {type(e).__name__}: {e}")

    try:  # نسخه قدیم
        code = ins_code(symbol)
        txt = get(f"http://old.tsetmc.com/tsev2/chart/data/Financial.aspx?i={code}&t=ph&a=1")
        lines = ["تاریخ,باز,بیشترین,کمترین,پایانی,حجم"]
        for chunk in txt.replace("\r", "").split(";"):
            p = [x for x in chunk.strip().split(",") if x.strip()]
            if len(p) >= 5:
                lines.append(",".join([p[0]] + p[1:6]))
        if len(lines) > 5:
            return "\n".join(lines)
        errors.append("old: پاسخ خالی")
    except Exception as e:  # noqa: BLE001
        errors.append(f"old: {type(e).__name__}: {e}")

    raise RuntimeError(" | ".join(errors))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        print("[bridge]", fmt % a, flush=True)

    def _send(self, body, code=200, ctype="text/csv; charset=utf-8"):
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path in ("/", "/health"):
            return self._send(json.dumps({
                "ok": True, "service": "tsetmc-bridge",
                "time": datetime.now(timezone.utc).isoformat(),
                "usage": "/history?symbol=فولاد", "proxy": bool(ARGS and ARGS.proxy),
            }, ensure_ascii=False), ctype="application/json; charset=utf-8")
        if u.path == "/history":
            sym = (q.get("symbol") or [""])[0].strip()
            if not sym:
                return self._send("خطا: پارامتر symbol لازم است", 400)
            try:
                return self._send(history_csv(sym))
            except Exception as e:  # noqa: BLE001
                return self._send(f"خطا: {e}", 502, "text/plain; charset=utf-8")
        return self._send("not found", 404, "text/plain; charset=utf-8")


def main():
    global ARGS
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8899)
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--proxy", default="")
    ap.add_argument("--ua", default=("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                     "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"))
    ARGS = ap.parse_args()
    srv = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    print(f"Bridge running on http://{ARGS.host}:{ARGS.port}  "
          f"(مثال: http://127.0.0.1:{ARGS.port}/history?symbol=فولاد)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.shutdown()


if __name__ == "__main__":
    main()
