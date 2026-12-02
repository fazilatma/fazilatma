"""
منابع داده زنده بورس تهران + تنظیمات اتصال
- چند منبع جایگزین (CDN جدید TSETMC، API قدیم، آدرس دلخواه JSON/CSV)
- پشتیبانی از پروکسی (http/https) و کوکی/هدر مرورگر برای دور زدن محدودیت‌ها
- تست اتصال هر منبع با گزارش زمان پاسخ و خطای دقیق
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from app import importer

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE, "data")
SETTINGS_PATH = os.path.join(DATA_DIR, "source_settings.json")
os.makedirs(DATA_DIR, exist_ok=True)

DEFAULT_SETTINGS = {
    "tse": {
        "enabled": True,
        "order": ["cdn", "old", "custom_csv"],
        "proxy": "",
        "user_agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                       "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"),
        "cookie": "",
        "referer": "https://www.tsetmc.com/",
        "timeout": 8,
        "custom_csv_url": "",       # مثال: https://mysite.ir/api/csv?symbol={symbol}
        "custom_symbol_param": "symbol",
        "ins_code_overrides": {},   # {"فولاد": "46348559193224090"}
    },
    "global": {"enabled": True, "proxy": "", "timeout": 10},
    "last_test": {},
}

# کدهای شناخته‌شده (insCode) — بقیه از جست‌وجوی TSETMC گرفته می‌شود
KNOWN_INS = {
    "فولاد": "46348559193224090",
    "فملی": "35425587644337450",
    "شپنا": "7745894403636165",
    "خودرو": "65883838195688438",
    "وبملت": "778253364357513",
    "همراه": "22844681877462641",
    "کگل": "35700344742885862",
    "کچاد": "38080169274442343",
    "شبندر": "39766323435458574",
    "شفن": "35339580192109486",
}


# ---------------------------------------------------------------------------
# تنظیمات
# ---------------------------------------------------------------------------
def _merge(base, upd):
    out = dict(base)
    for k, v in (upd or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load_settings():
    if os.path.exists(SETTINGS_PATH):
        try:
            with open(SETTINGS_PATH, "r", encoding="utf-8") as f:
                return _merge(DEFAULT_SETTINGS, json.load(f))
        except Exception:  # noqa: BLE001
            pass
    return json.loads(json.dumps(DEFAULT_SETTINGS))


def save_settings(upd):
    cur = load_settings()
    cfg = _merge(cur, upd or {})
    with open(SETTINGS_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    return cfg


# ---------------------------------------------------------------------------
# HTTP با پروکسی/کوکی/هدر
# ---------------------------------------------------------------------------
def _opener(cfg):
    handlers = []
    proxy = (cfg or {}).get("proxy") or ""
    if proxy:
        handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
    else:
        handlers.append(urllib.request.ProxyHandler({}))   # نادیده‌گرفتن پروکسی محیط
    return urllib.request.build_opener(*handlers)


def http_get(url, cfg=None, timeout=None, json_mode=False):
    cfg = cfg or {}
    headers = {
        "User-Agent": cfg.get("user_agent") or DEFAULT_SETTINGS["tse"]["user_agent"],
        "Accept": "application/json, text/plain, text/csv, */*",
        "Accept-Language": "fa-IR,fa;q=0.9,en;q=0.8",
    }
    if cfg.get("referer"):
        headers["Referer"] = cfg["referer"]
    if cfg.get("cookie"):
        headers["Cookie"] = cfg["cookie"]
    req = urllib.request.Request(url, headers=headers)
    to = float(timeout or cfg.get("timeout") or 8)
    with _opener(cfg).open(req, timeout=to) as r:
        raw = r.read().decode("utf-8", "ignore")
    return json.loads(raw) if json_mode else raw


# ---------------------------------------------------------------------------
# استخراج کندل از هر منبع
# ---------------------------------------------------------------------------
def _from_cdn(ins_code, cfg):
    """TSETMC «جدید»: cdn.tsetmc.com"""
    js = http_get(f"https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/{ins_code}/0",
                  cfg, json_mode=True)
    rows = js.get("closingPriceDaily") or []
    out = []
    for r in rows:
        c = r.get("pClosing") or r.get("pDrCotVal")
        if not c:
            continue
        try:
            d = str(r["dEven"])
            ts = int(datetime(int(d[:4]), int(d[4:6]), int(d[6:8]), tzinfo=timezone.utc).timestamp())
        except Exception:  # noqa: BLE001
            continue
        out.append([ts, float(r.get("priceFirst") or c), float(r.get("priceMax") or c),
                    float(r.get("priceMin") or c), float(c),
                    float(r.get("qTotTran5J") or r.get("zTotTran") or 0)])
    out.sort(key=lambda x: x[0])
    return out


def _from_old(ins_code, cfg):
    """
    TSETMC «قدیم»: خروجی متنی CSV از endpoint نمودار
    قالب: date,open,high,low,close,volume  (با ; یا , جدا می‌شود)
    """
    url = f"http://old.tsetmc.com/tsev2/chart/data/Financial.aspx?i={ins_code}&t=ph&a=1"
    txt = http_get(url, cfg)
    rows = []
    for line in txt.replace("\r", "").split(";"):
        parts = [p for p in line.strip().split(",") if p.strip()]
        if len(parts) < 5:
            continue
        ts = importer.parse_date(parts[0])
        try:
            o, h, l, c = (float(parts[1]), float(parts[2]), float(parts[3]), float(parts[4]))
            v = float(parts[5]) if len(parts) > 5 else 0.0
        except ValueError:
            continue
        if ts and c > 0:
            rows.append([ts, o, h, l, c, v])
    rows.sort(key=lambda x: x[0])
    return rows


def _from_custom_csv(symbol, cfg):
    """هر منبع دلخواهی که CSV تاریخچه قیمت برمی‌گرداند"""
    tpl = (cfg.get("custom_csv_url") or "").strip()
    if not tpl:
        raise ValueError("آدرس منبع دلخواه تنظیم نشده")
    param = cfg.get("custom_symbol_param") or "symbol"
    url = tpl.replace("{symbol}", urllib.parse.quote(symbol)).replace("{symbol_raw}", symbol)
    if "{symbol}" not in tpl and param:
        sep = "&" if "?" in tpl else "?"
        url = f"{tpl}{sep}{param}={urllib.parse.quote(symbol)}"
    txt = http_get(url, cfg)
    candles, _ = importer.parse_text(txt)
    return candles


def _ins_code(symbol, cfg):
    over = (cfg.get("ins_code_overrides") or {})
    if symbol in over:
        return str(over[symbol])
    if symbol in KNOWN_INS:
        return KNOWN_INS[symbol]
    js = http_get("https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/"
                  + urllib.parse.quote(symbol), cfg, json_mode=True)
    items = js.get("instrumentSearch") or js.get("data") or []
    if isinstance(items, dict):
        items = items.get("instrumentSearch") or []
    if not items:
        raise ValueError(f"کد نماد «{symbol}» پیدا نشد (insCode را دستی وارد کنید)")
    code = str(items[0].get("insCode") or items[0].get("InsCode"))
    over[symbol] = code
    cfg["ins_code_overrides"] = over
    save_settings({"tse": {"ins_code_overrides": over}})
    return code


PROVIDERS = {
    "cdn": ("TSETMC جدید (cdn.tsetmc.com)", _from_cdn, True),
    "old": ("TSETMC قدیم (old.tsetmc.com)", _from_old, True),
    "custom_csv": ("منبع دلخواه CSV", _from_custom_csv, False),
}


def fetch_tse(symbol, cfg=None):
    """تلاش به ترتیب منابع تا یکی جواب بدهد"""
    cfg = cfg or (load_settings().get("tse") or {})
    order = [p for p in (cfg.get("order") or ["cdn", "old", "custom_csv"]) if p in PROVIDERS]
    errors = []
    ins = None
    for key in order:
        name, fn, needs_code = PROVIDERS[key]
        try:
            if needs_code:
                ins = ins or _ins_code(symbol, cfg)
                candles = fn(ins, cfg)
            else:
                candles = fn(symbol, cfg)
            if len(candles) < 60:
                raise ValueError(f"داده کافی نبود ({len(candles)} کندل)")
            return candles[-800:], key
        except Exception as e:  # noqa: BLE001
            errors.append(f"{key}: {type(e).__name__}: {e}")
    raise RuntimeError("همه منابع ناموفق بودند → " + " | ".join(errors[:3]))


# ---------------------------------------------------------------------------
# تست اتصال‌ها (برای دکمه «تست اتصال» در رابط کاربری)
# ---------------------------------------------------------------------------
def test_tse_sources(symbol="فولاد"):
    cfg = load_settings().get("tse") or {}
    results = []
    ins = None
    for key, (name, fn, needs_code) in PROVIDERS.items():
        t0 = time.time()
        item = {"key": key, "name": name, "ok": False, "ms": 0, "detail": ""}
        try:
            if needs_code:
                ins = ins or _ins_code(symbol, cfg)
                candles = fn(ins, cfg)
            else:
                candles = fn(symbol, cfg)
            if len(candles) < 30:
                raise ValueError(f"فقط {len(candles)} کندل برگشت")
            item.update(ok=True, bars=len(candles),
                        last=round(candles[-1][4], 2),
                        last_date=datetime.fromtimestamp(candles[-1][0], timezone.utc).strftime("%Y-%m-%d"),
                        detail="داده سالم برگشت")
        except Exception as e:  # noqa: BLE001
            item["detail"] = f"{type(e).__name__}: {str(e)[:140]}"
        item["ms"] = int((time.time() - t0) * 1000)
        results.append(item)
    cfg["last_test"] = {"ts": time.time(), "results": results, "symbol": symbol}
    save_settings({"tse": {"last_test": cfg["last_test"]}})
    return results


def test_global_source(symbol="AAPL"):
    cfg = load_settings().get("global") or {}
    t0 = time.time()
    try:
        raw = http_get(f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}"
                       f"?range=1y&interval=1d", {**cfg, "referer": "https://finance.yahoo.com/"}, json_mode=True)
        n = len((((raw.get("chart") or {}).get("result") or [{}])[0].get("timestamp") or []))
        return [{"key": "yahoo", "name": "Yahoo Finance", "ok": n > 0, "ms": int((time.time() - t0) * 1000),
                 "bars": n, "detail": "داده سالم برگشت" if n else "پاسخ خالی"}]
    except Exception as e:  # noqa: BLE001
        return [{"key": "yahoo", "name": "Yahoo Finance", "ok": False, "ms": int((time.time() - t0) * 1000),
                 "detail": f"{type(e).__name__}: {str(e)[:140]}"}]
