"""
سرور — فقط کتابخانه استاندارد پایتون (بدون نیاز به نصب پکیج)
اجرا:  python3 server.py   →  http://localhost:8000
"""
from __future__ import annotations

import json
import mimetypes
import os
import sys
import threading
import urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(ROOT, "static")

import numpy as np  # noqa: E402

from app import ai, alerts, analytics, data, importer, sources  # noqa: E402

PORT = int(os.environ.get("PORT", "8000"))
SCAN_CACHE = {"tse": None, "global": None}
IMPORT_DIR = os.path.join(ROOT, "data", "imported")
os.makedirs(IMPORT_DIR, exist_ok=True)
SCAN_LOCK = threading.Lock()
SCAN_TTL = 90  # ثانیه


# ---------------------------------------------------------------------------
def import_path(market: str, symbol: str):
    # نماد را اول به نماد رسمی فهرست بازار نگاشت کن (tapico → تاپیکو) تا دادهٔ واقعی واردشده
    # زیر نامی ذخیره نشود که اسکنر/سبد آن را نمی‌شناسد.
    symbol = data.resolve_symbol(market, symbol)
    safe = symbol.replace("/", "_").replace("\\", "_").strip()
    return os.path.join(IMPORT_DIR, f"{market}__{safe}.json")


def load_imported(market: str, symbol: str):
    p = import_path(market, symbol)
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return None


def save_imported(market: str, symbol: str, payload):
    with open(import_path(market, symbol), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)


def load_series(market, symbol, max_age=data.CACHE_TTL):
    imp = load_imported(market, symbol)
    if imp and imp.get("candles"):
        bench = data.bench_symbol(market)
        candles = imp["candles"]
        bcandles, _, _ = data.get_candles(market, bench, max_age=max_age)
        S = analytics.build(candles, bcandles)
        return S, candles, "imported", imp.get("updated", 0)
    cfg = data.MARKETS[market]
    bench = data.bench_symbol(market)
    candles, source, updated = data.get_candles(market, symbol, max_age=max_age)
    bcandles, bsource, bupdated = data.get_candles(market, bench, max_age=max_age)
    S = analytics.build(candles, bcandles)
    return S, candles, source, updated


def symbol_report(market, symbol, range_key='1'):
    symbol = data.resolve_symbol(market, symbol)
    meta = data.meta(market, symbol)
    S, candles, source, updated = load_series(market, symbol)
    bS, _, bsrc, _ = load_series(market, data.bench_symbol(market))
    full_range = {"min": min(c[4] for c in candles), "max": max(c[4] for c in candles),
                  "slots": len(candles)}
    regime = ai.market_regime(bS)
    A = analytics.analyze(S, regime["risk_multiplier"])
    hist = ai.pattern_history(S)
    A = ai.apply_history_bias(A, hist)
    narrative = ai.explain(symbol, meta, A, S, regime, hist)
    A["score_market"] = round(A["score"] * regime["risk_multiplier"], 1)

    # --- نمایش چارت: نمونه‌گیری اگر تاریخ طولانی باشد ---
    n_bars = len(candles)
    if n_bars > 3200:
        target = {"1": 1, "2": 2, "5": 5}.get(str(range_key), 1)
        factor = max(target, n_bars // 1800)
        resampled = importer.resample_daily(candles, factor)
        agg = f"{factor} روزه"
        chart_limit = -1
    else:
        resampled = candles
        agg = "روزانه"
        chart_limit = 180 if n_bars <= 320 else 420

    # --- تاریخچه سیگنال‌ها برای نشانه‌گذاری روی نمودار ---
    sig_hist = analytics.signal_history(S, max_bars=420)
    if chart_limit <= 0:
        sig_hist = []          # داده تجمیع‌شده: نشانه‌گذاری کندلی معنا ندارد
    else:
        chart_start = max(0, n_bars - chart_limit)
        sig_hist = [x for x in sig_hist if x["i"] >= chart_start]

    # --- هشدار داده غیرواقعی: سیگنال خرید روی داده شبیه‌سازی معتبر نیست ---
    warning = None
    if source == "sim":
        warning = ("این نماد روی «داده داخلی شبیه‌سازی‌شده» است، نه داده واقعی بازار. "
                   "سیگنال و امتیاز آن را مبنای خرید و فروش نگذارید؛ داده واقعی را از تب "
                   "«ورود داده واقعی» وارد کنید (خروجی CSV کارگزاری).")
        if A["action"] in ("BUY", "ACCUMULATE"):
            A["action_display"] = "UNVERIFIED"
            A["action_fa_display"] = "سیگنال غیرقابل‌استناد (داده شبیه‌سازی)"
    else:
        A["action_display"] = A["action"]
        A["action_fa_display"] = A["action_fa"]
    return ai.clean({
        "symbol": symbol, "name": meta["name"], "sector": meta["sector"],
        "market": market, "market_label": data.MARKETS[market]["label"],
        "currency": data.MARKETS[market]["currency"],
        "source": source, "updated": updated,
        "analysis": A, "narrative": narrative,
        "signals": ai.clean(sig_hist),
        "chart": analytics.series_for_chart(
            analytics.build(resampled, resampled) if (resampled is not candles) else S,
            limit=chart_limit, agg=agg),
        "fallback_live": True if (source == "imported") else False,
        "data_warning": warning,
        "range": full_range,
        "spark": analytics.sparkline(candles),
    })


def scan(market):
    with SCAN_LOCK:
        c = SCAN_CACHE.get(market)
        import time
        if c and time.time() - c["ts"] < SCAN_TTL:
            return c["payload"]
    cfg = data.MARKETS[market]
    bench = data.bench_symbol(market)
    bcandles, bsrc, _ = data.get_candles(market, bench)
    bS = analytics.build(bcandles, bcandles)
    regime = ai.market_regime(bS)
    rows = []
    for item in cfg["symbols"]:
        sym = item["symbol"]
        if sym == bench:
            continue
        try:
            imp = load_imported(market, sym)
            if imp and imp.get("candles"):
                candles, source, updated = imp["candles"], "imported", imp.get("updated", 0)
            else:
                # منبع واقعی همان داده‌ای است که get_candles برگرداند (imported/live/cache/sim)
                candles, source, updated = data.get_candles(market, sym)
            S = analytics.build(candles, bcandles)
            A = analytics.analyze(S, regime["risk_multiplier"])
            hist = ai.pattern_history(S)
            h20 = hist["horizons"].get("20", {})
            rows.append(ai.clean({
                "symbol": sym, "name": item["name"], "sector": item["sector"],
                "price": A["detail"]["close"], "change": A["detail"]["change_1d"],
                "score": A["score"],
                "score_market": round(A["score"] * regime["risk_multiplier"], 1),
                "reversal": A["reversal"],
                "action": A["action"], "action_fa": A["action_fa"],
                "verified": source != "sim",
                "data_source": source,
                "action_display": (A["action"] if (source != "sim" or A["action"] not in ("BUY", "ACCUMULATE"))
                                   else "UNVERIFIED"),
                "action_fa_display": (A["action_fa"] if (source != "sim" or A["action"] not in ("BUY", "ACCUMULATE"))
                                      else "غیرقابل‌استناد (داده شبیه‌سازی)"),
                "rsi": A["detail"]["rsi"], "stoch": A["detail"]["stoch_rsi"],
                "macd_hist": A["detail"]["macd_hist"], "flow": A["flow"],
                "all_low": A["all_low"], "deep_low": A["deep_low"],
                "acc": A["acc_signal"], "dist": A["dist_signal"],
                "vol_spike": A["detail"]["vol_spike"],
                "win20": h20.get("win_rate"), "avg20": h20.get("avg"), "n": h20.get("n", 0),
                "spark": analytics.sparkline(candles, 60),
                "source": source,
                "buy_zone": A["trade"]["buy_zone"], "stop": A["trade"]["stop"],
                "sell_range": A["trade"]["sell_range"], "buy_range": A["trade"]["buy_range"],
            }))
        except Exception as e:  # noqa: BLE001
            rows.append({"symbol": sym, "name": item["name"], "sector": item["sector"],
                         "error": f"{type(e).__name__}"})
    rows.sort(key=lambda r: -r.get("score", -1))
    payload = ai.clean({"market": market, "market_label": cfg["label"], "regime": regime,
                        "rows": rows, "count": len(rows),
                        "generated_at": __import__("time").time()})
    with SCAN_LOCK:
        SCAN_CACHE[market] = {"ts": __import__("time").time(), "payload": payload}
    return payload


def heatmap(market):
    rows = scan(market)["rows"]
    return ai.clean([{k: r.get(k) for k in ("symbol", "name", "sector", "score", "action",
                                            "rsi", "flow", "change", "price")} for r in rows])


# ---------------------------------------------------------------------------

def quickcheck_candles(ohlc: str, closes: str, vol: str):
    """ساخت کندل از ورودی کاربر:
    closes: "110800,112000,..."  یا  ohlc: "o h l c; o h l c; ..." (جداکننده ویرگول/فاصله/خط جدید)
    حجم اختیاری: "vol1,vol2,..."  (اگر نبود، حجم میانگین فرض می‌شود)
    """
    import re
    vols = [float(x) for x in re.split(r"[,\s;]+", vol) if x.strip()] if vol else []
    if ohlc:
        rows = [r for r in re.split(r"[;\n]+", ohlc) if r.strip()]
        out = []
        for r in rows:
            parts = [float(x) for x in re.split(r"[,\s]+", r.strip()) if x.strip()]
            parts = parts[-4:] if len(parts) >= 4 else parts
            if len(parts) == 4:
                o, h, l, c = parts
            elif len(parts) == 1:
                o = h = l = c = parts[0]
            else:
                raise ValueError("هر سطر باید ۴ عدد باشد: open high low close")
            out.append((o, h, l, c))
    else:
        vals = [float(x) for x in re.split(r"[,\s;]+", closes) if x.strip()]
        out = []
        for i, c in enumerate(vals):
            o = vals[i - 1] if i else c
            h = max(o, c) * 1.004
            l = min(o, c) * 0.996
            out.append((o, h, l, c))
    candles = []
    for i, (o, h, l, c) in enumerate(out):
        if i < len(vols):
            v = vols[i]
        else:
            # حجم تقریبی از دامنه نوسان همان کندل (تا نمودار حجم بی‌معنا نباشد)
            base = max(o, c, 1e-9)
            v = 1000.0 * (1.0 + 60.0 * abs(h - l) / base + 40.0 * abs(c - o) / base)
        candles.append([i, float(o), float(h), float(l), float(c), float(v)])
    return candles


class Handler(BaseHTTPRequestHandler):
    server_version = "BourseAI/1.0"

    def log_message(self, fmt, *args):  # کم‌کردن نویز لاگ
        if os.environ.get("VERBOSE"):
            super().log_message(fmt, *args)

    # --- helpers ---
    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path):
        if not os.path.isfile(path):
            self.send_json({"error": "not found"}, 404)
            return
        ext = os.path.splitext(path)[1]
        ctype = {".js": "application/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8",
                 ".html": "text/html; charset=utf-8",
                 ".json": "application/json; charset=utf-8",
                 ".svg": "image/svg+xml"}.get(ext) or mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError):
            pass

    # --- routes ---
    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        p = u.path
        try:
            if p == "/" or p.startswith("/index"):
                return self.send_file(os.path.join(STATIC, "index.html"))
            if p.startswith("/static/"):
                rel = p[len("/static/"):].replace("..", "")
                return self.send_file(os.path.join(STATIC, rel))

            if p == "/api/health":
                return self.send_json(ai.clean({
                    "ok": True, "data": data.data_health(),
                    "status": data.STATUS, "markets": {k: {"label": v["label"],
                                                           "currency": v["currency"],
                                                           "count": len(v["symbols"])}
                                                       for k, v in data.MARKETS.items()},
                    "online": data.network_available(),
                    "providers": data.provider_status(),
                }))

            if p == "/api/symbols":
                out = {mk: cfg["symbols"] for mk, cfg in data.MARKETS.items()}
                return self.send_json(ai.clean(out))

            if p == "/api/scan":
                mk = q.get("market", ["tse"])[0]
                if mk not in data.MARKETS:
                    return self.send_json({"error": "market?"}, 400)
                if q.get("force", ["0"])[0] == "1":
                    with SCAN_LOCK:
                        SCAN_CACHE.pop(mk, None)
                return self.send_json(scan(mk))

            if p == "/api/heatmap":
                mk = q.get("market", ["tse"])[0]
                return self.send_json({"rows": heatmap(mk)})

            if p == "/api/report":
                mk = q.get("market", ["tse"])[0]
                sym = q.get("symbol", [""])[0]
                if not sym:
                    return self.send_json({"error": "symbol required"}, 400)
                if mk not in data.MARKETS:
                    return self.send_json({"error": "market?"}, 400)
                return self.send_json(symbol_report(mk, sym, q.get("range", ["1"])[0]))

            if p == "/api/portfolio":
                mk = q.get("market", ["tse"])[0]
                cap = q.get("capital", ["0"])[0]
                rows = scan(mk)["rows"]
                report = []
                for r in rows:
                    if r.get("error"):
                        continue
                    if r.get("data_source") == "sim":
                        continue        # دادهٔ شبیه‌سازی: هرگز مبنای تشکیل سبد نباشد
                    rep = symbol_report(mk, r["symbol"])
                    a = rep["analysis"]
                    if rep["source"] == "sim":
                        continue
                    report.append({"symbol": r["symbol"], "name": r["name"], "score": a["score"],
                                   "action": a["action"], "action_fa": a["action_fa"],
                                   "buy_zone": a["trade"]["buy_zone"], "stop": a["trade"]["stop"],
                                   "targets": a["trade"]["targets"]})
                report = report[:5]      # حداکثر ۵ پوزیشن
                cap_n = float(cap) if cap else None
                return self.send_json(ai.clean({"regime": scan(mk)["regime"],
                                                "plan": ai.portfolio_plan(report, cap_n)}))

            if p == "/api/import_info":
                mk = q.get("market", ["tse"])[0]
                items = []
                for fn in sorted(os.listdir(IMPORT_DIR)):
                    if not fn.startswith(mk + "__") or not fn.endswith(".json"):
                        continue
                    try:
                        with open(os.path.join(IMPORT_DIR, fn), "r", encoding="utf-8") as f:
                            js = json.load(f)
                        items.append({"symbol": js.get("symbol"), "rows": js.get("rows"),
                                      "last_close": js.get("last_close"),
                                      "last_date": js.get("last_date"),
                                      "updated": js.get("updated"),
                                      "first_date": js.get("first_date")})
                    except Exception:  # noqa: BLE001
                        continue
                return self.send_json(ai.clean({"ok": True, "imported": items}))

            if p == "/api/sync_incoming":
                res = importer.sync_incoming(ROOT)
                with SCAN_LOCK:
                    SCAN_CACHE.clear()
                return self.send_json(ai.clean({"ok": True, "results": res}))

            if p == "/api/sources":
                cfg = sources.load_settings()
                return self.send_json(ai.clean({
                    "settings": cfg,
                    "providers": {k: {"name": v[0], "needs_code": v[2]} for k, v in sources.PROVIDERS.items()},
                    "known_codes": sources.KNOWN_INS,
                }))

            if p == "/api/alerts":
                return self.send_json(ai.clean({"config": alerts.public_config(),
                                                "next": alerts.next_run_info(),
                                                "history": alerts.history(15),
                                                "tz_now": alerts.now_tehran().strftime("%Y-%m-%d %H:%M")}))

            if p == "/api/alerts_report":
                name = (q.get("name", [""])[0] or "").replace("/", "").replace("..", "")
                path = os.path.join(alerts.LOG_HTML, name)
                return self.send_file(path)

            if p == "/api/refresh":
                mk = q.get("market", [None])[0]
                res = data.refresh(mk if mk in data.MARKETS else None)
                with SCAN_LOCK:
                    SCAN_CACHE.clear()
                return self.send_json(ai.clean(res))

            if p == "/api/quickcheck":
                # تحلیل سریع یک نماد با «داده‌ای که کاربر از چارت واقعی می‌فرستد»
                # (کلوز روزانه یا OHLC) — بدون نیاز به دسترسی شبکه
                sym = q.get("symbol", [""])[0].strip()
                mk = q.get("market", ["tse"])[0]
                if mk not in data.MARKETS:
                    mk = "tse"
                ohlc = q.get("ohlc", [""])[0].strip()
                closes = q.get("closes", [""])[0].strip()
                vol = q.get("vol", [""])[0].strip()
                if not (ohlc or closes):
                    return self.send_json({"error": "داده لازم است (closes یا ohlc)"}, 400)
                try:
                    candles = quickcheck_candles(ohlc, closes, vol)
                except Exception as e:  # noqa: BLE001
                    return self.send_json({"error": f"داده نامعتبر: {e}"}, 400)
                if len(candles) < 40:
                    return self.send_json({"error": "حداقل ۴۰ کندل لازم است (اندیکاتورها به تاریخچه نیاز دارند)"}, 400)
                bench, _, _ = data.get_candles(mk, data.bench_symbol(mk))
                S = analytics.build(candles, bench)
                bS = analytics.build(bench, bench)
                regime = ai.market_regime(bS)
                A = analytics.analyze(S, regime["risk_multiplier"])
                hist = ai.pattern_history(S)
                A = ai.apply_history_bias(A, hist)
                meta = {"name": "داده ورودی شما", "sector": "—"}
                narrative = ai.explain(sym or "نماد", meta, A, S, regime, hist)
                A["score_market"] = round(A["score"] * regime["risk_multiplier"], 1)
                A["action_display"] = A["action"]
                A["action_fa_display"] = A["action_fa"]
                sig_hist = analytics.signal_history(S, max_bars=420)
                res = {
                    "symbol": sym or "نماد", "name": "داده ورودی شما", "sector": "—",
                    "market": mk, "market_label": data.MARKETS[mk]["label"],
                    "currency": data.MARKETS[mk]["currency"],
                    "source": "userinput", "updated": 0,
                    "analysis": A, "narrative": narrative, "signals": ai.clean(sig_hist),
                    "chart": analytics.series_for_chart(S, limit=180, agg="روزانه"),
                    "data_warning": None,
                    "range": {"min": min(c[4] for c in candles), "max": max(c[4] for c in candles),
                              "slots": len(candles)},
                    "spark": analytics.sparkline(candles),
                    "quickcheck": {"bars": len(candles), "market": mk},
                }
                return self.send_json(ai.clean(res))

            if p == "/api/refresh_async":
                mk = q.get("market", [None])[0]
                data.refresh_async(mk if mk in data.MARKETS else None)
                with SCAN_LOCK:
                    SCAN_CACHE.clear()
                return self.send_json({"started": True})

            return self.send_json({"error": "unknown endpoint", "path": p}, 404)
        except Exception as e:  # noqa: BLE001
            import traceback
            traceback.print_exc()
            return self.send_json({"error": f"{type(e).__name__}: {e}"}, 500)

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if u.path not in ("/api/import", "/api/import_delete", "/api/alerts_save",
                          "/api/alerts_run", "/api/alerts_test",
                          "/api/sources_save", "/api/sources_test"):
            return self.send_json({"error": "unknown endpoint"}, 404)
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 12 * 1024 * 1024:
                return self.send_json({"error": "حجم داده نامعتبر است (حداکثر ۱۲ مگابایت)"}, 400)
            body = json.loads(self.rfile.read(length).decode("utf-8", "ignore"))
        except Exception as e:  # noqa: BLE001
            return self.send_json({"error": f"بدنه درخواست خوانده نشد: {e}"}, 400)

        if u.path == "/api/sources_save":
            cfg = sources.save_settings(body or {})
            return self.send_json(ai.clean({"ok": True, "settings": cfg}))

        if u.path == "/api/sources_test":
            mkt = body.get("market") or "tse"
            sym = body.get("symbol") or ("فولاد" if mkt == "tse" else "AAPL")
            res = sources.test_tse_sources(sym) if mkt == "tse" else sources.test_global_source(sym)
            return self.send_json(ai.clean({"ok": True, "results": res, "symbol": sym}))

        if u.path.startswith("/api/alerts"):
            if u.path == "/api/alerts_save":
                cur = alerts.load_config()
                merged = alerts._merge(cur, body or {})
                for name in ("telegram", "bale"):
                    t = (merged.get("channels", {}).get(name, {}) or {}).get("token", "")
                    if t and ("…" in t or t == "•••"):
                        merged["channels"][name]["token"] = cur["channels"][name]["token"]
                pw = (merged.get("channels", {}).get("email", {}) or {}).get("password", "")
                if pw == "•••":
                    merged["channels"]["email"]["password"] = cur["channels"]["email"]["password"]
                alerts.save_config(merged)
                return self.send_json(ai.clean({"ok": True, "config": alerts.public_config(),
                                                "next": alerts.next_run_info()}))

            if u.path == "/api/alerts_run":
                res = alerts.run_once(force=True, market=body.get("market"),
                                      dry_run=bool(body.get("dry_run")))
                if not res.get("results"):
                    res["results"] = [{"channel": "—", "ok": True, "detail": "گزارش ساخته شد (ارسال نشد؛ هیچ کانالی فعال نیست)"}]
                return self.send_json(ai.clean(res))

            if u.path == "/api/alerts_test":
                name = body.get("channel")
                res = alerts.dispatch("<b>🔔 پیام آزمایشی شکارچی سهام</b>\nاتصال این کانال درست کار می‌کند.",
                                      "پیام آزمایشی", "<b>آزمایش</b>", only=name)
                return self.send_json(ai.clean({"ok": True, "results": res}))
            return self.send_json({"error": "unknown alerts endpoint"}, 404)

        market = body.get("market") or "tse"
        symbol = (body.get("symbol") or "").strip()
        if market not in data.MARKETS:
            return self.send_json({"error": "بازار نامعتبر"}, 400)
        if not symbol:
            return self.send_json({"error": "نماد را وارد کنید"}, 400)

        if u.path == "/api/import_delete":
            try:
                os.remove(import_path(market, symbol))
            except FileNotFoundError:
                pass
            with SCAN_LOCK:
                SCAN_CACHE.clear()
            return self.send_json({"ok": True})

        text = body.get("text") or ""
        try:
            candles, stats = importer.parse_text(text)
        except Exception as e:  # noqa: BLE001
            return self.send_json({"error": str(e)}, 400)

        # نماد را به نماد رسمی فهرست بازار نگاشت کن (tapico / «تاپیکو» با فاصله → تاپیکو)
        symbol = data.resolve_symbol(market, symbol)
        payload = {"symbol": symbol, "code": symbol, "market": market, "rows": stats["rows"], "candles": candles,
                   "first_date": stats["first_date"], "last_date": stats["last_date"],
                   "last_close": stats["last_close"], "columns": stats["columns"],
                   "updated": __import__("time").time()}
        save_imported(market, symbol, payload)
        # اگر نماد در فهرست رسمی نیست، به‌عنوان نماد «دستی» اضافه می‌شود (با نام و گروه خود کاربر)
        known = {x["symbol"] for x in data.MARKETS[market]["symbols"]}
        # اگر نماد در فهرست رسمی نیست، به‌عنوان نماد «دستی» اضافه می‌شود (با نام و گروه خود کاربر)
        if symbol not in known:
            data.MARKETS[market]["symbols"].append({"symbol": symbol, "name": body.get("name") or symbol,
                                                    "sector": body.get("sector") or "دستی"})
        with SCAN_LOCK:
            SCAN_CACHE.clear()
        return self.send_json(ai.clean({"ok": True, "symbol": symbol, "rows": stats["rows"],
                                        "skipped": stats["skipped"], "columns": stats["columns"],
                                        "first_date": stats["first_date"],
                                        "last_date": stats["last_date"],
                                        "last_close": stats["last_close"]}))


def main():
    # اگر کش خالی است، در پس‌زمینه داده بساز/به‌روز کن
    try:
        importer.sync_incoming(ROOT, logger=print)
    except Exception as e:  # noqa: BLE001
        print(f"[incoming] {e}", flush=True)
    if data.is_stale():
        ts = threading.Thread(target=data.refresh, args=(None,), daemon=True)
        ts.start()
    try:
        alerts.start_scheduler()
    except Exception as e:  # noqa: BLE001
        print(f"[alerts] زمان‌بند شروع نشد: {e}", flush=True)
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Bourse AI running on http://0.0.0.0:{PORT}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.shutdown()


if __name__ == "__main__":
    main()
