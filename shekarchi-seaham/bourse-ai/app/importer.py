"""
ورود داده واقعی کاربر (CSV / متن کپی‌شده از سایت کارگزاری مثل آگاه)
فایل/متن باید ستون‌های تاریخ، قیمت باز/بیشترین/کمترین/پایانی و حجم داشته باشد.
تاریخ می‌تواند شمسی (۱۴۰۴/۰۹/۰۹ یا 14040909) یا میلادی (2025-11-30) باشد.
"""
from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime, timedelta, timezone

# نام‌های رایج ستون‌ها (انگلیسی/فارسی) → کلید داخلی
ALIASES = {
    "date": ["date", "تاریخ", "تاريخ", "day", "روز", "d"],
    "open": ["open", "o", "باز", "اول", "قیمت باز", "openprice", "pricefirst"],
    "high": ["high", "h", "بیشترین", "بالاترین", "سقف", "max", "pricemax", "highprice"],
    "low": ["low", "l", "کمترین", "پایین‌ترین", "کف", "min", "pricemin", "lowprice"],
    "close": ["close", "c", "پایانی", "آخرین", "قیمت", "قیمت پایانی", "closing", "pclosing",
              "priceclose", "last", "final"],
    "volume": ["volume", "vol", "v", "حجم", "حجم معاملات", "تعداد", "qtottran5j", "volumetraded"],
}

FA_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def _clean_num(x: str):
    if x is None:
        return None
    s = str(x).translate(FA_DIGITS)
    s = s.replace(",", "").replace("٬", "").replace("٫", ".").replace(" ", "")
    s = s.replace("تومان", "").replace("ریال", "").replace("%", "")
    if s in ("", "-", "—", "nan", "None"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _norm(s: str) -> str:
    s = str(s).strip().lower().translate(FA_DIGITS)
    s = re.sub(r"[\s_\-()]+", "", s)
    return s


def _jdn(y, m, d):
    y2 = y + 1595
    v = -355668 + 365 * y2 + (y2 // 33) * 8 + ((y2 % 33) + 3) // 4 + d
    v += (m - 1) * 31 if m < 7 else ((m - 7) * 30) + 186
    return v


# نقطه مرجع: ۱۴۰۳/۰۱/۰۱ = 2024-03-20 (مقدار فرمول: 739330)
_JAL_BASE_VALUE = 739330
_JAL_BASE_DATE = date(2024, 3, 20)


def jalali_to_gregorian(jy: int, jm: int, jd: int) -> date:
    return _JAL_BASE_DATE + timedelta(days=_jdn(jy, jm, jd) - _JAL_BASE_VALUE)


def parse_date(s: str):
    """تاریخ شمسی یا میلادی → timestamp (UTC)"""
    raw = str(s).translate(FA_DIGITS).strip()
    raw = raw.replace("T", " ").split(" ")[0].replace("-", "/").replace(".", "/")
    parts = [p for p in raw.split("/") if p != ""]
    if len(parts) < 3:
        if re.fullmatch(r"\d{8}", raw):     # 14040909
            parts = [raw[:4], raw[4:6], raw[6:]]
        else:
            return None
    try:
        a, b, c = int(parts[0]), int(parts[1]), int(parts[2])
    except ValueError:
        return None
    try:
        if a > 1900:                         # میلادی
            d = date(a, b, c)
        else:                                # شمسی
            d = jalali_to_gregorian(a, b, c)
    except Exception:  # noqa: BLE001
        return None
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())


def detect_columns(header):
    """نگاشت نام ستون → کلید داخلی"""
    cols = {}
    for i, h in enumerate(header):
        nh = _norm(h)
        for key, names in ALIASES.items():
            if key in cols:
                continue
            if any(nh == _norm(n) or _norm(n) in nh for n in names):
                cols[key] = i
                break
    return cols


def _split_lines(text: str):
    text = text.strip()
    if not text:
        return [], []
    first = text.splitlines()[0]
    delim = "\t" if "\t" in first else (";" if ";" in first and first.count(";") > 2 else ",")
    rows = list(csv.reader(io.StringIO(text), delimiter=delim))
    rows = [r for r in rows if any(str(x).strip() for x in r)]
    return (rows[0], rows[1:]) if rows else ([], [])


def parse_text(text: str):
    """
    برمی‌گرداند: (candles, stats) که candles = [[ts,o,h,l,c,v], ...] مرتب‌شده
    """
    header, rest = _split_lines(text)
    if not header:
        raise ValueError("متنی برای خواندن پیدا نشد")
    cols = detect_columns(header)
    has_header = "close" in cols or "date" in cols

    if not has_header:
        # بدون سرستون: فرض ترتیب تاریخ, باز, بیشترین, کمترین, پایانی, حجم
        rows = [header] + rest
        cols = {"date": 0, "open": 1, "high": 2, "low": 3, "close": 4, "volume": 5}
    else:
        rows = rest

    out, bad = [], 0
    for r in rows:
        def g(key, need=True):
            i = cols.get(key)
            if i is None or i >= len(r):
                return None
            return _clean_num(r[i])

        ts = parse_date(r[cols["date"]]) if "date" in cols and cols["date"] < len(r) else None
        c = g("close")
        if ts is None or c is None:
            bad += 1
            continue
        o = g("open")
        h = g("high")
        l = g("low")
        v = g("volume") or 0.0
        o = c if o is None else o
        h = max(c, o) if h is None else h
        l = min(c, o) if l is None else l
        out.append([float(ts), float(o), float(h), float(l), float(c), float(v)])

    # حذف تکراری‌ها و مرتب‌سازی
    uniq = {}
    for r in out:
        uniq[r[0]] = r
    out = sorted(uniq.values(), key=lambda x: x[0])
    out = [r for r in out if r[4] > 0]

    stats = {
        "rows": len(out), "skipped": bad,
        "columns": {k: header[i] for k, i in cols.items() if i < len(header)},
        "first_date": out[0][0] if out else None, "last_date": out[-1][0] if out else None,
        "last_close": out[-1][4] if out else None,
        "min_close": min(r[4] for r in out) if out else None,
        "max_close": max(r[4] for r in out) if out else None,
    }
    if len(out) < 30:
        raise ValueError(f"فقط {len(out)} کندل معتبر خوانده شد؛ حداقل ۳۰ کندل لازم است. "
                         "ستون‌ها باید شامل تاریخ و قیمت پایانی باشند.")
    return out, stats


def sample_candles(candles, max_points=170):
    """
    فشرده‌سازی کندل‌ها با حفظ اطلاعات (مثل چارتهای بزرگ):
    هر بازه به سقف/کف/اولین/آخرین شکسته می‌شود تا سایه‌ها و روند از دست نرود.
    """
    n = len(candles)
    if n <= max_points:
        return list(candles)
    candles = sorted(candles, key=lambda x: x[0])
    size = n / max_points
    out = []
    for k in range(max_points):
        lo = int(k * size)
        hi = max(lo + 1, int((k + 1) * size))
        chunk = [c for c in candles[lo:hi] if c[4] is not None and c[4] > 0]
        if not chunk:
            continue
        o = chunk[0][1]
        c = chunk[-1][4]
        h = max(x[2] for x in chunk)
        l = min(x[3] for x in chunk)
        v = sum(x[5] for x in chunk)
        ts = chunk[-1][0]
        out.append([ts, o, h, l, c, v])
    return out


def resample_daily(candles, factor):
    """تجمیع کندل‌ها به بازه بزرگ‌تر (مثلاً هفتگی) برای نمودارهای طولانی"""
    if factor <= 1:
        return candles
    out = []
    for i in range(0, len(candles), factor):
        chunk = candles[i:i + factor]
        if not chunk:
            continue
        o = chunk[0][1]
        c = chunk[-1][4]
        h = max(x[2] for x in chunk)
        l = min(x[3] for x in chunk)
        v = sum(x[5] for x in chunk)
        out.append([chunk[-1][0], o, h, l, c, v])
    return out


# ---------------------------------------------------------------------------
# همگام‌سازی خودکار فایل‌های CSV که در پوشه data/incoming قرار می‌گیرند
# نام فایل:  <نماد>.csv   یا   <market>__<نماد>.csv     (مثلاً: تاپیکو.csv)
# ---------------------------------------------------------------------------
def sync_incoming(base_dir: str, logger=None):
    import json
    import os
    import time as _time

    incoming = os.path.join(base_dir, "data", "incoming")
    imported = os.path.join(base_dir, "data", "imported")
    done = os.path.join(incoming, "_processed")
    os.makedirs(incoming, exist_ok=True)
    os.makedirs(imported, exist_ok=True)
    os.makedirs(done, exist_ok=True)

    results = []
    for fn in sorted(os.listdir(incoming)):
        low = fn.lower()
        if not low.endswith((".csv", ".tsv")) or low.startswith(("readme", "_", ".")):
            continue
        stem = os.path.splitext(fn)[0]
        market = "tse"
        symbol = stem
        if "__" in stem:
            market, symbol = stem.split("__", 1)
        if market not in ("tse", "global"):
            market = "tse"
        path = os.path.join(incoming, fn)
        try:
            with open(path, "r", encoding="utf-8-sig", errors="ignore") as f:
                text = f.read()
            candles, stats = parse_text(text)
            payload = {"symbol": symbol, "market": market, "rows": stats["rows"], "candles": candles,
                       "first_date": stats["first_date"], "last_date": stats["last_date"],
                       "last_close": stats["last_close"], "columns": stats["columns"],
                       "updated": _time.time(), "via": "incoming"}
            safe = symbol.replace("/", "_").strip()
            with open(os.path.join(imported, f"{market}__{safe}.json"), "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(path, os.path.join(done, f"{_time.strftime('%Y%m%d_%H%M%S')}_{fn}"))
            results.append({"file": fn, "symbol": symbol, "rows": stats["rows"], "ok": True})
            if logger:
                logger(f"[incoming] {symbol}: {stats['rows']} کندل به‌روزرسانی شد")
        except Exception as e:  # noqa: BLE001
            results.append({"file": fn, "symbol": symbol, "ok": False, "error": str(e)})
            if logger:
                logger(f"[incoming] {fn}: خطا — {e}")
    return results
