"""
موتور داده — بازار تهران و بازارهای جهانی
- تلاش برای داده زنده (TSETMC / Yahoo Finance) با تایم‌اوت کوتاه
- در صورت نبود دسترسی، تولید داده شبیه‌سازی‌شده واقع‌گرایانه (بازده‌های خوشه‌ای، چرخه، فاز تخلیه و پایه‌سازی)
- کش روی دیسک + به‌روزرسانی هنگام ورود به برنامه
"""
from __future__ import annotations

import json
import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(BASE, "data", "cache")
IMPORT_DIR = os.path.join(BASE, "data", "imported")
os.makedirs(CACHE, exist_ok=True)
os.makedirs(IMPORT_DIR, exist_ok=True)

CACHE_TTL = 15 * 60          # ثانیه — بعد از این مدت، داده «کهنه» است
LIVE_TIMEOUT = 5
_PREFLIGHT_TIMEOUT = 4
_PROBE_POOL = ThreadPoolExecutor(max_workers=2)             # تایم‌اوت هر درخواست شبکه
BARS = 780                   # تعداد کندل تاریخی (حدود ۳ سال)

# ----------------------------------------------------------------------------
# فهرست نمادها
# ----------------------------------------------------------------------------
TSE = [
    ("فولاد", "فولاد مبارکه", "فلزات اساسی"),
    ("فملی", "ملی صنایع مس ایران", "فلزات اساسی"),
    ("کگل", "گل‌گهر", "فلزات اساسی"),
    ("کچاد", "چادرملو", "فلزات اساسی"),
    ("ذوب", "ذوب آهن اصفهان", "فلزات اساسی"),
    ("شپنا", "پالایش نفت اصفهان", "فرآورده‌های نفتی"),
    ("شبندر", "پالایش نفت بندرعباس", "فرآورده‌های نفتی"),
    ("شتران", "پالایش نفت تهران", "فرآورده‌های نفتی"),
    ("شبریز", "پالایش نفت تبریز", "فرآورده‌های نفتی"),
    ("شفن", "پتروشیمی فناوران", "پتروشیمی"),
    ("شخارک", "پتروشیمی خارک", "پتروشیمی"),
    ("شغدیر", "پتروشیمی غدیر", "پتروشیمی"),
    ("کرماشا", "پتروشیمی کرمانشاه", "پتروشیمی"),
    ("خودرو", "ایران خودرو", "خودرو"),
    ("خساپا", "سایپا", "خودرو"),
    ("خپارس", "پارس خودرو", "خودرو"),
    ("وبملت", "بانک ملت", "بانک"),
    ("وتجارت", "بانک تجارت", "بانک"),
    ("وبصادر", "بانک صادرات", "بانک"),
    ("وپاسار", "بانک پاسارگاد", "بانک"),
    ("وپارس", "بانک پارسیان", "بانک"),
    ("همراه", "همراه اول", "مخابرات"),
    ("اخابر", "مخابرات ایران", "مخابرات"),
    ("شستا", "سرمایه‌گذاری تأمین اجتماعی", "سرمایه‌گذاری"),
    ("تاپیکو", "سرمایه‌گذاری نفت و گاز تامین", "سرمایه‌گذاری"),
    ("وغدیر", "سرمایه‌گذاری غدیر", "سرمایه‌گذاری"),
    ("شاخص کل", "شاخص کل بورس تهران", "شاخص"),
    ("خزامیا", "زامیاد", "خودرو"),
    ("کرمان", "سرمایه‌گذاری کرمان", "سرمایه‌گذاری"),
    ("فاسمین", "کالسیمین", "فلزات اساسی"),
    ("بوعلی", "پتروشیمی بوعلی سینا", "پتروشیمی"),
    ("قشکر", "قند شکر", "غذایی"),
    ("غبشهر", "صنعتی بهشهر", "غذایی"),
]

GLOBAL = [
    ("AAPL", "Apple", "تکنولوژی"),
    ("MSFT", "Microsoft", "تکنولوژی"),
    ("NVDA", "NVIDIA", "نیمه‌هادی"),
    ("AMD", "Advanced Micro Devices", "نیمه‌هادی"),
    ("TSLA", "Tesla", "خودرو برقی"),
    ("AMZN", "Amazon", "خرده‌فروشی"),
    ("GOOGL", "Alphabet", "تکنولوژی"),
    ("META", "Meta Platforms", "تکنولوژی"),
    ("NFLX", "Netflix", "سرگرمی"),
    ("JPM", "JPMorgan Chase", "بانک"),
    ("XOM", "Exxon Mobil", "انرژی"),
    ("^GSPC", "S&P 500", "شاخص"),
    ("^IXIC", "Nasdaq Composite", "شاخص"),
    ("SPY", "SPDR S&P 500 ETF", "ETF"),
    ("GLD", "SPDR Gold Shares", "کالا"),
    ("GC=F", "Gold Futures", "کالا"),
    ("CL=F", "Crude Oil Futures", "انرژی"),
    ("BTC-USD", "Bitcoin", "کریپتو"),
    ("ETH-USD", "Ethereum", "کریپتو"),
    ("SOL-USD", "Solana", "کریپتو"),
    ("EURUSD=X", "EUR/USD", "فارکس"),
    ("IWM", "Russell 2000 ETF", "ETF"),
]

MARKETS = {
    "tse": {"label": "بورس تهران", "currency": "تومان", "bench": "شاخص کل",
            "symbols": [{"symbol": s, "name": n, "sector": sec} for s, n, sec in TSE]},
    "global": {"label": "بازارهای جهانی", "currency": "$", "bench": "^GSPC",
               "symbols": [{"symbol": s, "name": n, "sector": sec} for s, n, sec in GLOBAL]},
}


def all_symbols():
    for mk, cfg in MARKETS.items():
        for item in cfg["symbols"]:
            yield mk, item


# ----------------------------------------------------------------------------
# تطبیق نماد: کاربر ممکن است نماد را با کد لاتین TSETMC (tapico)، با فاصله/خط تیره،
# یا با «ي/ك» عربی تایپ کند. همهٔ این‌ها باید به نماد رسمی فهرست بازار نگاشت شوند،
# وگرنه دادهٔ واقعی واردشده زیر یک نام جدا ذخیره می‌شود و اسکنر/سبد هنوز دادهٔ شبیه‌سازی
# همان نماد را نشان می‌دهند (نقض قاعدهٔ «صداقت داده»).
# ----------------------------------------------------------------------------
ALIASES = {
    "foolad": "فولاد", "fmeli": "فملی", "gohar": "کگل", "kchad": "کچاد", "zoob": "ذوب",
    "fasamin": "فاسمین", "khodro": "خودرو", "khsapa": "خساپا", "khapars": "خپارس", "khazamia": "خزامیا",
    "shepna": "شپنا", "shabandar": "شبندر", "shetran": "شتران", "shtran": "شتران", "shabriz": "شبریز",
    "shafn": "شفن", "shkharak": "شخارک", "shghadir": "شغدیر", "kermasha": "کرماشا", "boali": "بوعلی",
    "vamelt": "وبملت", "vtejarat": "وتجارت", "vtejart": "وتجارت", "vbsader": "وبصادر",
    "vpasar": "وپاسار", "vpars": "وپارس",
    "hamrah": "همراه", "akhaber": "اخابر", "shasta": "شستا", "tapico": "تاپیکو",
    "veghadir": "وغدیر", "kerman": "کرمان", "shakhes": "شاخص کل", "shakheskol": "شاخص کل",
}

_SYM_TRANS = str.maketrans({"ي": "ی", "ك": "ک", "ك": "ک", "\u200c": "", "‌": "", "-": "", "_": "", " ": "", "\u0643": "ک"})


def norm_symbol(s):
    """نرمال‌سازی برای مقایسه: حروف کوچک، حذف فاصله/خط تیره/نیم‌فاصله، یکسان‌سازی ي/ك عربی"""
    return str(s or "").strip().translate(_SYM_TRANS).lower()


def resolve_symbol(market: str, s: str):
    """نماد ورودی (فارسی/لاتین/با فاصله یا خط تیره) → نماد رسمی فهرست بازار؛ اگر نشناخت، همان ورودی"""
    n = norm_symbol(s)
    if not n:
        return s
    known = {norm_symbol(x["symbol"]): x["symbol"] for x in MARKETS.get(market, {}).get("symbols", [])}
    if n in known:
        return known[n]
    if market == "tse" and n in ALIASES:
        return ALIASES[n]
    return s


def is_known_symbol(market: str, s: str) -> bool:
    return norm_symbol(s) in {norm_symbol(x["symbol"]) for x in MARKETS.get(market, {}).get("symbols", [])}


def meta(market: str, symbol: str):
    symbol = resolve_symbol(market, symbol)
    for item in MARKETS[market]["symbols"]:
        if item["symbol"] == symbol:
            return item
    return {"symbol": symbol, "name": symbol, "sector": "—"}


def bench_symbol(market: str) -> str:
    return MARKETS[market]["bench"]


# ----------------------------------------------------------------------------
# ابزار
# ----------------------------------------------------------------------------
def _hash(s: str) -> int:
    h = 2166136261
    for ch in s:
        h = (h ^ ord(ch)) * 16777619 & 0xFFFFFFFF
    return h


def _http_json(url: str, headers=None):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept": "application/json,text/plain,*/*",
        **(headers or {}),
    })
    with urllib.request.urlopen(req, timeout=LIVE_TIMEOUT) as r:
        return json.loads(r.read().decode("utf-8", "ignore"))


# ----------------------------------------------------------------------------
# تولید داده شبیه‌سازی‌شده
# ----------------------------------------------------------------------------
def synth_candles(symbol: str, market: str, bars: int = BARS):
    rng = np.random.default_rng(_hash(f"{market}:{symbol}") % (2 ** 31))
    n = bars
    t = np.arange(n)
    limit = 0.049 if market == "tse" else 0.20

    start = float(rng.uniform(1200, 9800)) if market == "tse" else float(rng.uniform(18, 420))
    drift = rng.normal(0.00012, 0.00022)
    ph1, ph2, ph3 = rng.uniform(0, 2 * math.pi, 3)
    long_cycle = rng.uniform(0.18, 0.42) * np.sin(2 * math.pi * t / rng.uniform(220, 330) + ph1)
    med_cycle = rng.uniform(0.05, 0.14) * np.sin(2 * math.pi * t / rng.uniform(48, 78) + ph2)
    short_cycle = rng.uniform(0.015, 0.05) * np.sin(2 * math.pi * t / rng.uniform(14, 26) + ph3)

    # نوسان خوشه‌ای
    base_sig = rng.uniform(0.011, 0.019) if market == "tse" else rng.uniform(0.013, 0.026)
    sig = np.zeros(n)
    eps = rng.standard_normal(n)
    sig[0] = base_sig
    for i in range(1, n):
        sig[i] = max(0.004, 0.90 * sig[i - 1] + 0.10 * base_sig * (1.0 + 1.4 * abs(eps[i - 1])))
    noise = np.cumsum(np.clip(eps * sig, -limit, limit))

    # فازهای «تخلیه + پایه‌سازی» (همان جایی که هر سه اندیکاتور در کف مطلق هستند)
    # الگو: شیب نزولی تند (~۳۵٪ افت) تا کف، سپس تخت‌شدن/پایه‌سازی، سپس احتمال جهش
    dip = np.zeros(n)
    boom = np.zeros(n)
    n_events = int(rng.integers(3, 6))
    for _ in range(n_events):
        center = int(rng.integers(300, n - 80))
        down = int(rng.integers(26, 42))
        depth = float(rng.uniform(0.22, 0.36))
        lo = max(0, center - down)
        u = (t[lo:center] - lo) / max(1, down - 1)
        dip[lo:center] -= depth * u ** 1.15                     # افت یکنواخت
        base_len = int(rng.integers(6, 16))
        dip[center:center + base_len] = dip[center - 1]          # کف تخت (پایه‌سازی)
        if rng.random() < 0.7:                                   # جهش پس از پایه‌سازی
            up_len = int(rng.integers(18, 38))
            gain = float(rng.uniform(0.22, 0.52))
            idx = np.arange(up_len)
            boom[center + base_len:center + base_len + up_len] += (
                gain * (1 - np.exp(-idx / (up_len / 2.6))))

    logp = 5.0 + drift * t + long_cycle + med_cycle + short_cycle + noise + dip + boom
    close = np.exp(logp)
    close = close / close[0] * start if market == "tse" else close / close[0] * start

    prev = np.concatenate([[close[0] * (1 - 0.01)], close[:-1]])
    gap = rng.normal(0, 0.004, n) if market == "tse" else rng.normal(0, 0.003, n)
    openp = np.clip(prev * (1 + gap), prev * (1 - limit), prev * (1 + limit))
    rng_intra = np.abs(rng.normal(0, 0.6, n)) * sig
    high = np.maximum(openp, close) * (1 + rng_intra)
    low = np.minimum(openp, close) * (1 - np.abs(rng.normal(0, 0.6, n)) * sig)
    low = np.minimum(low, np.minimum(openp, close) * 0.999)
    high = np.maximum(high, np.maximum(openp, close) * 1.001)

    # حجم: پایه + افزایش در کف فاز تخلیه (نشانه جذب پول) + همبستگی با دامنه
    base_vol = rng.uniform(2e6, 9e7) if market == "tse" else rng.uniform(3e6, 4e7)
    vol = base_vol * np.exp(rng.normal(0, 0.45, n))
    vol *= 1 + 1.5 * np.abs(close - prev) / np.maximum(prev, 1e-9) / max(base_sig, 1e-9) * 0.15
    acc = np.clip(-dip / 0.12, 0, 1.4) + np.clip(np.gradient(boom) * 60, 0, 1.5)
    vol *= 1 + 0.9 * acc
    # حجم نسبی: کندل‌های پرحجم در فازهای خاص (نویز واقع‌گرایانه)
    vol *= np.exp(rng.normal(0, 0.3, n))

    # تاریخ‌ها (روزهای کاری)
    out = []
    d = datetime.now(timezone.utc) - timedelta(days=int(n * 1.45))
    for i in range(n):
        while d.weekday() >= 5:
            d += timedelta(days=1)
        out.append([
            int(d.timestamp()),
            round(float(openp[i]), 2), round(float(high[i]), 2),
            round(float(low[i]), 2), round(float(close[i]), 2),
            round(float(max(vol[i], 1))),
        ])
        d += timedelta(days=1)
    return out


# ----------------------------------------------------------------------------
# آداپتورهای داده زنده
# ----------------------------------------------------------------------------
def live_yahoo(symbol: str):
    url = ("https://query1.finance.yahoo.com/v8/finance/chart/"
           + urllib.parse.quote(symbol) + "?range=3y&interval=1d")
    js = _http_json(url)
    res = (js.get("chart") or {}).get("result") or []
    if not res:
        raise RuntimeError("empty")
    r = res[0]
    ts = r.get("timestamp") or []
    q = (((r.get("indicators") or {}).get("quote") or [{}])[0])
    closes = q.get("close") or []
    out = []
    for i, t in enumerate(ts):
        try:
            o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
            v = (q.get("volume") or [0] * len(ts))[i]
        except Exception:
            continue
        if None in (o, h, l, c):
            continue
        out.append([int(t), round(float(o), 2), round(float(h), 2),
                    round(float(l), 2), round(float(c), 2), float(v or 0)])
    if len(out) < 120:
        raise RuntimeError("too few bars")
    return out[-BARS:]


def live_tse(symbol: str):
    """داده زنده بورس تهران از طریق app.sources (چند منبع + پروکسی/کوکی)"""
    from app import sources
    candles, provider = sources.fetch_tse(symbol)
    return candles


def fetch_live(market: str, symbol: str):
    if market == "global":
        return live_yahoo(symbol)
    return live_tse(symbol)


# --- بررسی دسترسی شبکه (Preflight) -----------------------------------------
_PREFLIGHT = {"checked": 0.0, "ok": None, "yahoo": None, "tsetmc": None, "tsetmc_checked": 0.0}


def _probe_yahoo():
    _http_json("https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=5d&interval=1d")


def _probe_tse():
    """تست واقعی: یک نماد شناخته‌شده را از منابع بورس تهران بخوان"""
    from app import sources
    sources.fetch_tse("فولاد")


def provider_status(force=False):
    """کدام منبع واقعاً در دسترس است؟ (Yahoo / TSETMC) — با تایم‌اوت سخت و کش"""
    now = time.time()
    if not force and _PREFLIGHT["yahoo"] is not None and now - _PREFLIGHT["checked"] < 600:
        return {"yahoo": _PREFLIGHT["yahoo"], "tsetmc": _PREFLIGHT["tsetmc"]}

    ok_y = False
    try:
        _PROBE_POOL.submit(_probe_yahoo).result(timeout=_PREFLIGHT_TIMEOUT)
        ok_y = True
    except Exception:  # noqa: BLE001
        ok_y = False

    ok_t = False
    try:
        _PROBE_POOL.submit(_probe_tse).result(timeout=_PREFLIGHT_TIMEOUT)
        ok_t = True
    except Exception:  # noqa: BLE001
        ok_t = False

    _PREFLIGHT.update({"yahoo": ok_y, "tsetmc": ok_t, "checked": now, "ok": ok_y or ok_t,
                       "tsetmc_checked": now})
    return {"yahoo": ok_y, "tsetmc": ok_t}


def network_available(force=False):
    st = provider_status(force)
    return bool(st["yahoo"] or st["tsetmc"])


def market_online(market: str, force=False):
    """آیا منبع زنده این بازار در دسترس است؟"""
    st = provider_status(force)
    return bool(st["yahoo"] if market == "global" else st["tsetmc"])


# ----------------------------------------------------------------------------
# بدنه اصلی: کش + به‌روزرسانی
# ----------------------------------------------------------------------------
_state = {}
_lock = threading.Lock()
STATUS = {"last_refresh": None, "running": False, "log": []}


def cache_path(market, symbol):
    safe = symbol.replace("^", "IDX_").replace("=", "_").replace("-", "_")
    return os.path.join(CACHE, f"{market}__{safe}.json")


def load_cached(market, symbol):
    p = cache_path(market, symbol)
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def save_cached(market, symbol, payload):
    p = cache_path(market, symbol)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    os.replace(tmp, p)


def load_imported(market: str, symbol: str):
    """داده واقعی وارد‌شده توسط کاربر (CSV کارگزاری) — بر همه منابع اولویت دارد"""
    safe = symbol.replace("/", "_").replace("\\", "_").strip()
    p = os.path.join(IMPORT_DIR, f"{market}__{safe}.json")
    if not os.path.exists(p):
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            js = json.load(f)
        return js if js.get("candles") else None
    except Exception:  # noqa: BLE001
        return None


def get_candles(market: str, symbol: str, max_age: float = CACHE_TTL, allow_live=True):
    """کندل‌ها را برمی‌گرداند: [ [t,o,h,l,c,v], ... ] به‌همراه منبع داده"""
    imp = load_imported(market, symbol)
    if imp:
        return imp["candles"], "imported", imp.get("updated", 0)
    c = load_cached(market, symbol)
    note = ""
    now = time.time()
    if c and now - c.get("updated", 0) < max_age:
        return c["candles"], c.get("source", "cache"), c.get("updated", now)

    allow_live = allow_live and market_online(market)
    if allow_live:
        try:
            candles = fetch_live(market, symbol)
            payload = {"symbol": symbol, "market": market, "source": "live",
                       "updated": now, "candles": candles}
            save_cached(market, symbol, payload)
            return candles, "live", now
        except Exception as e:  # noqa: BLE001
            note = f"{symbol}: {type(e).__name__}"

    if c:
        c["source_note"] = note if allow_live else ""
        return c["candles"], c.get("source", "cache"), c.get("updated", now)

    candles = synth_candles(symbol, market)
    payload = {"symbol": symbol, "market": market, "source": "sim",
               "updated": now, "candles": candles, "source_note": note if allow_live else ""}
    save_cached(market, symbol, payload)
    return candles, "sim", now


def refresh(market: str | None = None, verbose=True):
    """تلاش برای به‌روزرسانی همه نمادها منبع زنده؛ در نبود شبکه به داده داخلی می‌افتد."""
    with _lock:
        if STATUS["running"]:
            return {"ok": False, "busy": True}
        STATUS["running"] = True
    started = time.time()
    live = sim = 0
    errors = []
    st = provider_status(force=True)
    online = st['yahoo'] or st['tsetmc']
    try:
        for mk, item in all_symbols():
            if market and mk != market:
                continue
            provider_up = st["yahoo"] if mk == "global" else st["tsetmc"]
            if not provider_up:
                old = load_cached(mk, item["symbol"])
                if old and len(old.get("candles", [])) > 120:
                    old["updated"] = time.time()
                    save_cached(mk, item["symbol"], old)
                else:
                    save_cached(mk, item["symbol"], {"symbol": item["symbol"], "market": mk,
                                                     "source": "sim", "updated": time.time(),
                                                     "candles": synth_candles(item["symbol"], mk)})
                sim += 1
                continue
            sym = item["symbol"]
            try:
                candles = fetch_live(mk, sym)
                save_cached(mk, sym, {"symbol": sym, "market": mk, "source": "live",
                                      "updated": time.time(), "candles": candles})
                live += 1
            except Exception as e:  # noqa: BLE001
                errors.append(f"{mk}/{sym}: {type(e).__name__}")
                old = load_cached(mk, sym)
                if old and len(old.get("candles", [])) > 120:
                    old["source"] = old.get("source", "sim")
                    old["updated"] = time.time()
                    save_cached(mk, sym, old)
                else:
                    save_cached(mk, sym, {"symbol": sym, "market": mk, "source": "sim",
                                          "updated": time.time(),
                                          "candles": synth_candles(sym, mk)})
                sim += 1
        STATUS["last_refresh"] = time.time()
        STATUS["log"] = errors[:12]
        return {"ok": True, "live": live, "fallback": sim, "online": online,
                "seconds": round(time.time() - started, 1), "errors": errors[:12]}
    finally:
        STATUS["running"] = False


def refresh_async(market: str | None = None):
    th = threading.Thread(target=refresh, kwargs={"market": market}, daemon=True)
    th.start()
    return th


def is_stale(market: str | None = None, max_age: float = CACHE_TTL):
    now = time.time()
    for mk, item in all_symbols():
        if market and mk != market:
            continue
        c = load_cached(mk, item["symbol"])
        if not c or now - c.get("updated", 0) > max_age:
            return True
    return False


def data_health():
    out = {}
    for mk in MARKETS:
        live = sim = cats = 0
        newest = 0
        for item in MARKETS[mk]["symbols"]:
            c = load_cached(mk, item["symbol"])
            if not c:
                continue
            cats += 1
            if c.get("source") == "live":
                live += 1
            else:
                sim += 1
            newest = max(newest, c.get("updated", 0))
        out[mk] = {"total": len(MARKETS[mk]["symbols"]), "cached": cats,
                   "live": live, "sim": sim,
                   "last_update": datetime.fromtimestamp(newest).isoformat(timespec="seconds") if newest else None}
    return out
