"""
اندیکاتورها، جریان پول (Smart Money Flow) و موتور امتیازدهی/تحلیل
هیچ کتابخانه‌ای جز numpy لازم نیست؛ همه‌چیز با O(n) و برداری محاسبه می‌شود.
"""
from __future__ import annotations

import math

import numpy as np


# ----------------------------------------------------------------------------
# اندیکاتورهای پایه
# ----------------------------------------------------------------------------
def ema(x: np.ndarray, n: int) -> np.ndarray:
    a = 2.0 / (n + 1.0)
    out = np.empty_like(x, dtype=float)
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


def rma(x: np.ndarray, n: int) -> np.ndarray:
    a = 1.0 / n
    out = np.empty_like(x, dtype=float)
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


def sma(x: np.ndarray, n: int) -> np.ndarray:
    """میانگین متحرک ساده — مقاوم به NaN (پنجره‌های حاوی NaN نادیده گرفته می‌شوند)"""
    x = np.asarray(x, dtype=float)
    out = np.full(len(x), np.nan)
    if len(x) < 1 or n < 1:
        return out
    for i in range(len(x)):
        lo = max(0, i - n + 1)
        w = x[lo:i + 1]
        w = w[~np.isnan(w)]
        if len(w) >= max(1, n // 2):
            out[i] = w.mean()
    return out


def rolling_std(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    for i in range(n - 1, len(x)):
        out[i] = np.std(x[i - n + 1:i + 1])
    return out


def rsi(close: np.ndarray, n: int = 14) -> np.ndarray:
    d = np.diff(close, prepend=close[0])
    up = rma(np.clip(d, 0, None), n)
    dn = rma(np.clip(-d, 0, None), n)
    rs = np.divide(up, dn, out=np.full_like(up, 100.0), where=dn > 1e-12)
    return 100 - 100 / (1 + rs)


def stoch_rsi(close: np.ndarray, n: int = 14, k: int = 3, d: int = 3):
    r = rsi(close, n)
    lo = np.full(len(r), np.nan)
    hi = np.full(len(r), np.nan)
    for i in range(n - 1, len(r)):
        w = r[i - n + 1:i + 1]
        lo[i], hi[i] = w.min(), w.max()
    with np.errstate(invalid="ignore", divide="ignore"):
        st = np.where((hi - lo) > 1e-9, (r - lo) / (hi - lo) * 100, 50.0)
    st[:n - 1] = np.nan
    kk = sma(st, k)
    dd = sma(kk, d)
    return st, kk, dd


def macd(close: np.ndarray, fast=12, slow=26, sig=9):
    line = ema(close, fast) - ema(close, slow)
    signal = ema(line, sig)
    hist = line - signal
    return line, signal, hist


def atr(high, low, close, n=14):
    pc = np.concatenate([[close[0]], close[:-1]])
    tr = np.maximum(high - low, np.maximum(np.abs(high - pc), np.abs(low - pc)))
    return rma(tr, n)


def adx(high, low, close, n=14):
    up = np.diff(high, prepend=high[0])
    dn = -np.diff(low, prepend=low[0])
    pdm = np.where((up > dn) & (up > 0), up, 0.0)
    ndm = np.where((dn > up) & (dn > 0), dn, 0.0)
    a = atr(high, low, close, n)
    pdi = 100 * rma(pdm, n) / np.maximum(a, 1e-12)
    ndi = 100 * rma(ndm, n) / np.maximum(a, 1e-12)
    dx = 100 * np.abs(pdi - ndi) / np.maximum(pdi + ndi, 1e-12)
    return rma(dx, n), pdi, ndi


def bollinger(close, n=20, k=2.0):
    m = sma(close, n)
    s = rolling_std(close, n)
    return m, m + k * s, m - k * s


def obv(close, vol):
    d = np.sign(np.diff(close, prepend=close[0]))
    return np.cumsum(d * vol)


def mfi(high, low, close, vol, n=14):
    tp = (high + low + close) / 3
    rmf = tp * vol
    d = np.diff(tp, prepend=tp[0])
    pos = rma(np.where(d > 0, rmf, 0.0), n)
    neg = rma(np.where(d < 0, rmf, 0.0), n)
    return 100 - 100 / (1 + np.divide(pos, neg, out=np.full_like(pos, 1e9), where=neg > 1e-9))


def cmf(high, low, close, vol, n=20):
    mfm = np.divide((close - low) - (high - close), (high - low),
                    out=np.zeros_like(close), where=(high - low) > 1e-12)
    return sma(mfm * vol, n) / np.maximum(sma(vol, n), 1e-12)


def chaikin_osc(high, low, close, vol, fast=3, slow=10):
    mfm = np.divide((close - low) - (high - close), (high - low),
                    out=np.zeros_like(close), where=(high - low) > 1e-12)
    adv = np.cumsum(mfm * vol)
    return ema(adv, fast) - ema(adv, slow)


def vwap_roll(high, low, close, vol, n=20):
    tp = (high + low + close) / 3
    pv = sma(tp * vol, n)
    v = sma(vol, n)
    return np.divide(pv, v, out=tp.copy(), where=v > 0)


def smart_money_flow(high, low, close, vol, n=20):
    """
    «جریان پول هوشمند»: ترکیب فشار خرید/فروش درون‌روزی (CLV)، شیب OBV،
    همبستگی حجم با حرکت قیمت و ناهمسویی حجم با افت قیمت (جذب/Accumulation).
    خروجی: آرایه‌ای بین -100 تا +100 برای هر کندل
    """
    clv = np.divide((close - low) - (high - close), (high - low),
                    out=np.zeros_like(close), where=(high - low) > 1e-12)
    pressure = sma(clv * vol, n) / np.maximum(sma(vol, n), 1e-12) * 100     # -100..100
    o = obv(close, vol)
    obv_slope = np.zeros_like(close)
    for i in range(n, len(close)):
        w = o[i - n + 1:i + 1]
        x = np.arange(n)
        obv_slope[i] = np.polyfit(x, w, 1)[0] / max(np.std(w), 1e-9) * 30
    ch = chaikin_osc(high, low, close, vol)
    ch_n = ch / max(np.nanstd(ch[-120:]) if len(ch) > 120 else np.nanstd(ch) or 1, 1e-9) * 25
    mf = mfi(high, low, close, vol)
    mfi_comp = (mf - 50) * 0.9
    raw = 0.32 * pressure + 0.26 * np.clip(obv_slope, -40, 40) + 0.20 * np.clip(ch_n, -40, 40) + 0.22 * mfi_comp
    return np.clip(raw, -100, 100), pressure, obv_slope, mf


def volume_spike(vol, n=20):
    v = sma(vol, n)
    return np.divide(vol, v, out=np.ones_like(vol, dtype=float), where=v > 0)


def relative_strength(close, bench_close, n=60):
    """قدرت نسبی در برابر شاخص: بازده سهم منهای شاخص"""
    r1 = close / np.concatenate([np.full(n, close[0]), close[:-n]]) - 1
    r2 = bench_close / np.concatenate([np.full(n, bench_close[0]), bench_close[:-n]]) - 1
    return r1 - r2


def hhll_structure(close, look=30):
    out = np.zeros(len(close), dtype=int)
    for i in range(look, len(close)):
        up = close[i] > close[i - look + 1:i + 1].max() * 0.999
        out[i] = 1 if up else (2 if close[i] < close[i - look + 1:i + 1].min() * 1.001 else 0)
    return out


# ----------------------------------------------------------------------------
# ساخت سری کامل اندیکاتورها
# ----------------------------------------------------------------------------
def build(candles, bench_candles):
    a = np.array(candles, dtype=float)
    ts, o, h, l, c, v = a[:, 0], a[:, 1], a[:, 2], a[:, 3], a[:, 4], a[:, 5]
    v = np.maximum(v, 1.0)
    b = np.array(bench_candles, dtype=float)
    bc = b[:, 4]
    if len(bc) != len(c):
        bc = np.interp(np.linspace(0, 1, len(c)), np.linspace(0, 1, len(bc)), bc)

    r14 = rsi(c, 14)
    r6 = rsi(c, 6)
    st, st_k, st_d = stoch_rsi(c, 14, 3, 3)
    m_line, m_sig, m_hist = macd(c)
    e20, e50, e200 = ema(c, 20), ema(c, 50), ema(c, 200)
    a14 = atr(h, l, c, 14)
    adx_v, pdi, ndi = adx(h, l, c, 14)
    bb_m, bb_u, bb_l = bollinger(c, 20, 2.0)
    bb_width = (bb_u - bb_l) / np.maximum(bb_m, 1e-9) * 100
    smf, pressure, obv_slope, mf = smart_money_flow(h, l, c, v, 20)
    vs = volume_spike(v, 20)
    cmf_v = cmf(h, l, c, v, 20)
    vwap = vwap_roll(h, l, c, v, 20)
    rs = relative_strength(c, bc, 60)
    struct = hhll_structure(c, 30)

    # نوسان تاریخی و افراط در نزول
    ret = np.diff(c, prepend=c[0]) / np.maximum(np.concatenate([[c[0]], c[:-1]]), 1e-9)

    return {
        "ts": ts, "open": o, "high": h, "low": l, "close": c, "vol": v,
        "rsi14": r14, "rsi6": r6, "stoch": st_k, "stoch_d": st_d, "stoch_raw": st,
        "macd": m_line, "macd_sig": m_sig, "macd_hist": m_hist,
        "ema20": e20, "ema50": e50, "ema200": e200,
        "atr": a14, "adx": adx_v, "pdi": pdi, "ndi": ndi,
        "bb_mid": bb_m, "bb_up": bb_u, "bb_low": bb_l, "bb_width": bb_width,
        "flow": smf, "pressure": pressure, "obv_slope": obv_slope, "mfi": mf,
        "vol_spike": vs, "cmf": cmf_v, "vwap": vwap, "rs": rs, "struct": struct,
        "ret": ret, "bench": bc,
    }


# ----------------------------------------------------------------------------
# امتیازدهی
# ----------------------------------------------------------------------------
RECENT = 120   # طول نمونه اخیر برای نرمال‌سازی رتبه‌ای


def _recent(S, key, i=-1, k=RECENT):
    a = np.asarray(S[key][:i + 1] if i >= 0 else S[key][i + 1:], dtype=float)
    a = a[-k:] if i < 0 else a[-k:]
    return a[~np.isnan(a)]


def _rankscore(arr, v, invert=False):
    """رتبه درصدی v در توزیع اخیر arr (۰..۱). مقاوم و بدون توزیع فرضی."""
    arr = arr[~np.isnan(arr)]
    if len(arr) < 20:
        return 0.5
    r = float((arr < v).mean())
    return 1.0 - r if invert else r


def _zscore(arr, v):
    arr = arr[~np.isnan(arr)]
    if len(arr) < 20 or arr.std() < 1e-12:
        return 0.0
    return float((v - arr.mean()) / arr.std())


def _nz(x, d=0.0):
    try:
        f = float(x)
        return d if (math.isnan(f) or math.isinf(f)) else f
    except Exception:  # noqa: BLE001
        return d


def _norm(v, lo, hi):
    """نرمال‌سازی به بازه 0..1 (hi می‌تواند کمتر از lo باشد = معکوس)"""
    if hi == lo:
        return 0.5
    x = (v - lo) / (hi - lo)
    return max(0.0, min(1.0, x))


def fp(x):
    """قالب‌بندی قیمت برای متن فارسی: بسته به بزرگي قیمت، ۰/۱/۲ رقم اعشار با جداکنندهٔ هزارگان"""
    x = float(x)
    if x >= 1000:
        return f"{x:,.0f}"
    if x >= 10:
        return f"{x:,.1f}"
    return f"{x:,.2f}"


def analyze(S, regime_mult=1.0):
    """تحلیل کامل آخرین وضعیت + امتیاز ۰..۱۰۰ + سیگنال خرید/نگهداری/فروش"""
    i = -1
    close = S["close"][i]
    rsi_v = _nz(S["rsi14"][i], 50)
    stoch_v = _nz(S["stoch"][i], 50)
    macd_v = _nz(S["macd"][i])
    msig_v = _nz(S["macd_sig"][i])
    hist_v = _nz(S["macd_hist"][i])
    hist_prev = _nz(S["macd_hist"][-2] if len(S["macd_hist"]) > 1 else S["macd_hist"][i])
    flow_v = _nz(S["flow"][i])
    flow_prev = _nz(S["flow"][-6] if len(S["flow"]) > 6 else S["flow"][0])
    vol_sp = _nz(S["vol_spike"][i], 1)
    adx_v = _nz(S["adx"][i], 20)
    rs_v = _nz(S["rs"][i])
    atr_v = _nz(S["atr"][i], close * 0.02)
    adx_rising = _nz(S["adx"][i]) > _nz(S["adx"][-6] if len(S["adx"]) > 6 else S["adx"][0])
    bb_w = _nz(S["bb_width"][i], 3)
    bb_w_pct = float(np.nanpercentile(S["bb_width"][-120:], 40)) if len(S["bb_width"]) > 10 else 3
    ema20 = _nz(S["ema20"][i], close)
    ema50 = _nz(S["ema50"][i], close)
    ema200 = _nz(S["ema200"][i], close)
    vwap = _nz(S["vwap"][i], close)
    cmf_v = _nz(S["cmf"][i])

    # --- اشباع نزولی (منطق اصلی کاربر: هر سه اندیکاتور در کف مطلق) ---
    # به‌جای آستانه ثابت، از «رتبه درصدی نسبت به ۱۲۰ کندل اخیر همان سهم» استفاده می‌شود
    # تا در بازارهای با نوسان مختلف، مقیاس‌ها قابل مقایسه بمانند.
    macd_dist = (macd_v - msig_v) / max(atr_v, 1e-9)      # فاصله نرمال‌شده از سیگنال
    macd_dist_ser = (S["macd"][-RECENT:] - S["macd_sig"][-RECENT:]) / np.maximum(S["atr"][-RECENT:], 1e-9)
    rsi_ext = 1.0 - _rankscore(_recent(S, "rsi14"), rsi_v)          # ۱ = کم‌ترین RSI اخیر
    stoch_ext = 1.0 - _rankscore(_recent(S, "stoch"), stoch_v)
    macd_ext = 1.0 - _rankscore(macd_dist_ser, macd_dist)
    exhaustion = (rsi_ext * 0.32 + stoch_ext * 0.32 + macd_ext * 0.20 +
                  (_norm(rsi_v, 60, 15) * 0.08 + _norm(stoch_v, 55, 0) * 0.08)) * 100

    # «هر سه در کف» = امتیاز ویژه شکار
    all_low = (rsi_v <= 32) and (stoch_v <= 25) and (macd_dist <= 0.05)
    deep_low = (rsi_v <= 25) and (stoch_v <= 12)

    # --- برگشت / مومنتوم: «توقف ریزش + چرخش به بالا» ---
    # (در آزمون تاریخی، این لایه مهم‌ترین پیش‌بین بازده است؛ کفِ تنها کافی نیست)
    hist1 = _nz(S["macd_hist"][-2]); hist2 = _nz(S["macd_hist"][-3]) if len(S["macd_hist"]) > 2 else hist1
    hist_r2 = hist_v > hist1 > hist2
    macd_up = hist_v > hist1
    macd_cross_up = hist_v > 0 >= hist1
    ema5 = _nz(ema(close_arr := S["close"], 5)[i], close)
    low = S["low"]; nbar = len(low)
    no_new_low = (nbar > 12 and float(np.nanmin(low[-3:])) > float(np.nanmin(low[-12:-3])))
    higher_low = (nbar > 7 and float(np.nanmin(low[-3:])) > float(np.nanmin(low[-7:-2])))
    st_prev = _nz(S["stoch"][-2], stoch_v)
    st_rising = stoch_v > st_prev and stoch_v < 50
    near_low = close < float(np.nanmax(S["high"][-60:])) * 0.97   # نزدیک به سقف نباشیم

    reversal = 0.0
    reversal += 28 if hist_r2 else (16 if macd_up else 0)
    reversal += 10 if macd_cross_up else 0
    reversal += 18 if close > ema5 else 0
    reversal += 12 if no_new_low else (6 if higher_low else 0)
    reversal += 14 if st_rising else 0
    reversal += 8 if close > _nz(S["open"][i]) else 0
    reversal += 10 if close > vwap else 0
    reversal += 6 if near_low else 0
    reversal = min(100.0, reversal)
    # وزنه‌ی «تخلیه» به‌عنوان شرط تقویت، نه محرک اصلی
    # تخلیه فروش فقط «زمینه» است؛ در آزمون تاریخی، وزن زیاد دادن به آن بازده را خراب می‌کرد
    exhaustion_boost = 0.93 + 0.14 * (exhaustion / 100.0)

    # --- جریان پول هوشمند ---
    flow_rank = _rankscore(_recent(S, "flow"), flow_v)
    flow_abs = _norm(_zscore(_recent(S, "flow"), flow_v), -1.6, 1.6)
    flow_score = (0.55 * flow_rank + 0.45 * flow_abs) * 100
    flow_rising = flow_v > flow_prev
    acc_signal = (flow_v > 0 and _nz(S["ret"][i]) < 0.004) or (flow_v > 20 and vol_sp > 1.3)
    dist_signal = (flow_v < -20 and vol_sp > 1.5)

    # --- مومنتوم و روند ---
    trend = 0.0
    trend += 25 if close > ema20 else 0
    trend += 20 if ema20 > ema50 else 0
    trend += 15 if close > ema200 else 0
    trend += 20 * _norm(adx_v, 12, 32) if adx_rising or close > ema50 else 10 * _norm(adx_v, 12, 32)
    trend += 20 * _norm(rs_v, -0.12, 0.16)
    trend = min(100.0, trend)

    # --- ورود پول/حجم ---
    volume = 0.0
    volume += 45 * _norm(vol_sp, 0.7, 2.6)
    volume += 30 * _norm(cmf_v, -0.08, 0.16)
    volume += 25 * _norm(_nz(S["mfi"][i], 50), 30, 70)
    volume = min(100.0, volume)

    # --- ارزش و فشردگی نوسان (قبل از انفجار) ---
    squeeze = 100 * _norm(bb_w, bb_w_pct * 2.2, bb_w_pct * 0.45)

    # ترکیب نهایی (کالیبره‌شده با backtest.py):
    # محرک اصلی = تایید بازگشت؛ تخلیه فروش فقط ضریب تقویت/تضعیف است
    core = reversal
    score = (reversal * 0.62 + flow_score * 0.16 + trend * 0.11 +
             volume * 0.06 + squeeze * 0.05) * exhaustion_boost

    # جریمه/پاداش
    if dist_signal:
        score -= 14
    if acc_signal:
        score += 8
    if rsi_v > 78:
        score -= 18
    if flow_v < -30 and rsi_v > 60:
        score -= 10
    if all_low:
        score += 6
    score = max(0.0, min(100.0, score))

    # سیگنال — آستانه‌ها با رژیم بازار سخت‌گیرتر/آسان‌تر می‌شوند
    mult = max(0.4, min(1.15, float(regime_mult or 1.0)))
    thr_buy = 68 + (1.0 - mult) * 30
    thr_acc = 56 + (1.0 - mult) * 24
    thr_watch = 48 + (1.0 - mult) * 12
    if score >= thr_buy and reversal >= 65 and not dist_signal and flow_v > -12:
        action, action_fa = "BUY", "خرید"
    elif score >= thr_acc and reversal >= 45 and flow_v > -8 and not dist_signal:
        action, action_fa = "ACCUMULATE", "خرید پله‌ای (آماده‌سازی)"
    elif score >= thr_watch:
        action, action_fa = "WATCH", "زیر نظر (نزدیک به نقطه ورود)"
    elif score >= 38:
        action, action_fa = "HOLD", "نگهداری"
    elif rsi_v > 72 and flow_v < 0:
        action, action_fa = "REDUCE", "کاهش تدریجی"
    else:
        action, action_fa = "SELL", "فروش"

    # --- سطوح معامله ---
    recent_low = float(np.nanmin(S["low"][-20:]))
    recent_high = float(np.nanmax(S["high"][-20:]))
    hi_arr, lo_arr = S["high"], S["low"]
    low60 = float(np.nanmin(lo_arr[-60:])) if len(lo_arr) >= 60 else recent_low
    high60 = float(np.nanmax(hi_arr[-60:])) if len(hi_arr) >= 60 else recent_high
    low120 = float(np.nanmin(lo_arr[-120:])) if len(lo_arr) >= 120 else low60
    high120 = float(np.nanmax(hi_arr[-120:])) if len(hi_arr) >= 120 else high60
    bb_lo_v = _nz(S["bb_low"][i], close - 2 * atr_v)
    bb_up_v = _nz(S["bb_up"][i], close + 2 * atr_v)

    # حمایت = نزدیک‌ترین سطح معنادار «زیر» قیمت (کف‌های ۲۰/۶۰/۱۲۰ روزه، باند پایینی بولینگر، EMA)
    sup_cands = [x for x in (recent_low, low60, low120, bb_lo_v, ema20, ema50) if x < close * 0.995]
    support = max(sup_cands) if sup_cands else recent_low
    # مقاومت = نزدیک‌ترین سطح معنادار «بالای» قیمت
    res_cands = [x for x in (recent_high, high60, high120, bb_up_v, ema20, ema50) if x > close * 1.005]
    resistance = min(res_cands) if res_cands else max(recent_high, close + atr_v)

    buy_lo = max(recent_low, close - 0.85 * atr_v)
    buy_hi = close + 0.12 * atr_v
    if buy_hi <= buy_lo:
        buy_hi = buy_lo * 1.008
    # ریسک هر معامله بین ۱٫۲ تا ۲٫۲ برابر ATR — نقطه ابطال، پایین‌تر از کف اخیر
    risk_atr = float(min(2.2, max(1.2, (close - recent_low) / max(atr_v, 1e-9))))
    stop = close - risk_atr * atr_v
    targets = [close + risk_atr * atr_v * 2.0, close + risk_atr * atr_v * 3.5,
               close + risk_atr * atr_v * 5.5]

    # --- بازهٔ صریح خرید: بسته به سیگنال، «همین حالا/با پولبک کم» یا «منتظر پولبک به حمایت» ---
    if action in ("BUY", "ACCUMULATE"):
        buy_range = [buy_lo, buy_hi]
    elif action in ("WATCH", "HOLD"):
        # در قیمت بازار نخرید؛ ناحیهٔ خرید = پولبک به سمت حمایت (۰٫۶ تا ۲ ATR پایین‌تر)
        br_hi = min(max(support + 0.25 * atr_v, close - 0.6 * atr_v), close - 0.05 * atr_v)
        br_lo = max(support - 0.15 * atr_v, close - 2.0 * atr_v)
        if br_hi <= br_lo:
            br_hi = br_lo * 1.01
        buy_range = [br_lo, br_hi]
    else:  # REDUCE / SELL
        buy_range = None

    # --- نقطهٔ ورود، حد ضرر و سود/ریسک — همگی نسبت به «بازهٔ خرید»، نه فقط قیمت فعلی ---
    # نقطهٔ ورود مورد انتظار = میانگین بازهٔ خرید (برای پولبک، پایین‌تر از قیمت فعلی است)
    entry = (buy_range[0] + buy_range[1]) / 2.0 if buy_range else close
    # حد ضرر باید دست‌کم ۰٫۵ ATR زیر کف بازهٔ خرید باشد؛ وگرنه نویز روزانه معامله را باطل می‌کند
    if buy_range:
        stop = min(stop, buy_range[0] - 0.5 * atr_v)
    risk = max(entry - stop, 1e-9)
    rr = (targets[0] - entry) / risk

    if action in ("BUY", "ACCUMULATE"):
        buy_note = (f"در {fp(buy_range[0])} تا {fp(buy_range[1])} پله‌ای بخرید (۴۰٪ / ۳۰٪ / ۳۰٪) — "
                    f"از {(1 - buy_range[0] / close) * 100:.1f}٪ پایین‌تر تا {(buy_range[1] / close - 1) * 100:.1f}٪ بالاتر از قیمت فعلی. "
                    f"حد ضرر {fp(stop)} ({(1 - stop / entry) * 100:.1f}٪ زیر نقطهٔ ورود)؛ شکست آن یعنی تحلیل باطل است.")
    elif action in ("WATCH", "HOLD"):
        buy_note = (f"الان در قیمت بازار نخرید؛ منتظر پولبک به {fp(buy_range[0])}–{fp(buy_range[1])} بمانید "
                    f"(نزدیک حمایت {fp(support)}). حد ضرر این ورود {fp(stop)} ({(1 - stop / entry) * 100:.1f}٪ زیر ورود). "
                    f"ورود جایگزین: شکست {fp(resistance)} با حجم بیش از ۱٫۵ برابر میانگین.")
    else:  # REDUCE / SELL
        buy_note = ("سیگنال خرید نیست؛ فعلاً وارد نشوید. ورود مجدد فقط پس از تخلیهٔ فروش، "
                    "پایانه‌سازی و بازگشت جریان پول به مثبت.")

    # --- بازهٔ صریح فروش: کجا سود را بگیریم / کجا از پوزیشن خارج شویم ---
    if action in ("REDUCE", "SELL"):
        sr_lo = close - 0.1 * atr_v
        sr_hi = min(close + 0.8 * atr_v, max(resistance, close + 0.2 * atr_v))
        if sr_hi <= sr_lo:
            sr_hi = sr_lo * 1.01
        sell_range = [sr_lo, sr_hi]
        sell_note = (f"خروج پله‌ای از همین قیمت تا {fp(sr_hi)} (تا مقاومت {fp(resistance)}) و بستن کامل زیر {fp(stop)}. "
                     f"منتظر سود بیشتر نمانید؛ سود/ریسک این وضعیت مناسب نیست.")
        sell_ladder = [
            {"price": round(close, 2), "pct": 50, "label": "همین حالا (نصف پوزیشن)"},
            {"price": round(sr_hi, 2), "pct": 50, "label": f"تا مقاومت {fp(sr_hi)}"},
        ]
    else:
        # هدف ۱ = شروع فروش، هدف ۲ = پایان بازهٔ اصلی، هدف ۳ = باقی با حد ضرر متحرک
        sr_lo, sr_hi = targets[0], targets[1]
        sell_range = [sr_lo, sr_hi]
        res_hint = ""
        if close * 1.01 < resistance:
            if resistance < sr_lo:
                res_hint = (f" ⚠️ مقاومت ساختاری {fp(resistance)} قبل از هدف اول است؛ "
                            f"اگر با حجم شکست نشد، بخشی از سود را زیر همان بگیرید.")
            elif resistance <= sr_hi:
                res_hint = f" مقاومت ساختاری {fp(resistance)} داخل بازهٔ فروش است — واکنش قیمت به آن را ببین."
        sell_note = (f"فروش پله‌ای: ۴۰٪ حدود {fp(targets[0])}، ۳۵٪ حدود {fp(targets[1])}، "
                     f"۲۵٪ باقی با حد ضرر متحرک تا {fp(targets[2])}. "
                     f"بازهٔ اصلی خروج {fp(sr_lo)} تا {fp(sr_hi)} "
                     f"({(sr_lo / close - 1) * 100:+.1f}٪ تا {(sr_hi / close - 1) * 100:+.1f}٪ سود)." + res_hint)
        sell_ladder = [
            {"price": round(targets[0], 2), "pct": 40, "label": "هدف ۱ — شروع فروش"},
            {"price": round(targets[1], 2), "pct": 35, "label": "هدف ۲ — پایان بازهٔ اصلی"},
            {"price": round(targets[2], 2), "pct": 25, "label": "هدف ۳ — حد ضرر متحرک"},
        ]

    reasons = []
    if deep_low:
        reasons.append("هر سه اندیکاتور در کف مطلق: آر‌اس‌آی و استوکاستیک در اشباع فروش شدید و MACD زیر سیگنال")
    elif all_low:
        reasons.append("سه اندیکاتور هم‌زمان در ناحیه کم‌ریسک (RSI/Stoch RSI/MACD) قرار گرفته‌اند — الگوی پایه‌سازی")
    if acc_signal:
        reasons.append("جریان پول مثبت است ولی قیمت هنوز حرکت نکرده — نشانه جذب و ورود پول هوشمند")
    if macd_cross_up:
        reasons.append("کراس صعودی MACD (هیستوگرام از منفی به مثبت) — تایید شروع موج")
    elif macd_up:
        reasons.append("هیستوگرام MACD در حال بهبود است (واگرایی مثبت مومنتوم)")
    if flow_rising:
        reasons.append(f"جریان پول هوشمند در حال افزایش است (شاخص جریان: {flow_v:.0f})")
    if vol_sp > 1.6:
        reasons.append(f"حجم معاملات {vol_sp:.1f} برابر میانگین ۲۰ روزه — ورود پول واقعی")
    if squeeze > 60:
        reasons.append("فشردگی باندهای بولینگر — انرژی ذخیره‌شده برای حرکت انفجاری")
    if rs_v > 0.03:
        reasons.append(f"قدرت نسبی مثبت نسبت به شاخص ({rs_v*100:.1f}% بهتر از بازار در ۶۰ روز)")
    if close > ema200:
        reasons.append("قیمت بالای میانگین ۲۰۰ روزه — روند بلندمدت صعودی")
    if adx_v > 25 and _nz(S["pdi"][i]) > _nz(S["ndi"][i]):
        reasons.append(f"ADX={adx_v:.0f} با غلبه خریداران — روند صعودی تثبیت‌شده")
    if dist_signal:
        reasons.append("⚠️ توزیع/فروش سنگین توسط پول هوشمند با حجم بالا — احتیاط")
    if rsi_v > 78:
        reasons.append("RSI در اشباع خرید — ریسک اصلاح کوتاه‌مدت")
    if not reasons:
        reasons.append("سیگنال قوی مشاهده نمی‌شود؛ منتظر تایید جریان پول بمانید")

    detail = {
        "rsi": round(rsi_v, 1), "stoch_rsi": round(stoch_v, 1), "macd": round(macd_v, 3),
        "macd_signal": round(msig_v, 3), "macd_hist": round(hist_v, 3),
        "macd_hist_prev": round(hist_prev, 3),
        "flow": round(flow_v, 1), "flow_prev": round(flow_prev, 1),
        "adx": round(adx_v, 1), "vol_spike": round(vol_sp, 2), "cmf": round(cmf_v, 3),
        "mfi": round(_nz(S["mfi"][i], 50), 1), "rs": round(rs_v * 100, 2),
        "bb_width": round(bb_w, 2), "atr": round(atr_v, 2),
        "close": round(close, 2),
        "ema20": round(ema20, 2), "ema50": round(ema50, 2), "ema200": round(ema200, 2),
        "vwap": round(vwap, 2),
        "change_1d": round(_nz(S["ret"][i]) * 100, 2),
    }
    parts = {"exhaustion": round(exhaustion, 1), "flow": round(flow_score, 1),
             "reversal": round(reversal, 1), "trend": round(trend, 1),
             "volume": round(volume, 1), "squeeze": round(squeeze, 1),
             "core": round(core, 1)}
    trade = {
        "buy_zone": [round(buy_lo, 2), round(buy_hi, 2)],
        "stop": round(stop, 2),
        "targets": [round(x, 2) for x in targets],
        "rr": round(rr, 2),
        "position_note": ("ورود پله‌ای: ۴۰٪ در ناحیه خرید، ۳۰٪ بعد از تایید حجم، ۳۰٪ بعد از شکست سقف ۲۰ روزه"
                          if action in ("BUY", "ACCUMULATE") else
                          "تا فعال شدن سیگنال، فقط رصد کنید"),
        # --- بازه‌های صریح خرید/فروش + سطوح ساختاری ---
        "buy_range": [round(x, 2) for x in buy_range] if buy_range else None,
        "sell_range": [round(x, 2) for x in sell_range],
        "sell_ladder": sell_ladder,
        "support": round(support, 2), "resistance": round(resistance, 2),
        "buy_note": buy_note, "sell_note": sell_note,
        "entry": round(entry, 2),
        "risk_pct": round((1 - stop / close) * 100, 1),            # فاصلهٔ حد ضرر تا قیمت فعلی
        "entry_risk_pct": round((1 - stop / entry) * 100, 1),      # فاصلهٔ حد ضرر تا نقطهٔ ورود
        "reward_pct": [round((x / close - 1) * 100, 1) for x in targets],
        "buy_pct": [round((x / close - 1) * 100, 1) for x in buy_range] if buy_range else None,
        "sell_pct": [round((x / close - 1) * 100, 1) for x in sell_range],
    }
    return {
        "score": round(score, 1), "action": action, "action_fa": action_fa,
        "all_low": bool(all_low), "deep_low": bool(deep_low),
        "regime_mult": round(mult, 2), "thresholds": {"buy": round(thr_buy, 1), "acc": round(thr_acc, 1)},
        "flow": round(flow_v, 1), "flow_rising": bool(flow_rising),
        "acc_signal": bool(acc_signal), "dist_signal": bool(dist_signal),
        "exhaustion": round(exhaustion, 1), "reversal": round(reversal, 1),
        "trend": round(trend, 1), "volume_score": round(volume, 1),
        "squeeze": round(squeeze, 1), "parts": parts, "detail": detail,
        "trade": trade, "reasons": reasons,
        "recent_high": round(recent_high, 2), "recent_low": round(recent_low, 2),
    }


def signal_history(S, start=None, step=1, max_bars=420):
    """
    تاریخچه سیگنال‌ها برای نمایش روی نمودار:
    برای هر کندل، تحلیل همان لحظه (بدون نگاه به آینده) اجرا می‌شود و برچسب سیگنال ذخیره می‌گردد.
    """
    n = len(S["close"])
    start = max(60, (n - max_bars) if start is None else start)
    out = []
    for i in range(start, n, step):
        sub = {k: (v[:i + 1] if isinstance(v, np.ndarray) else v) for k, v in S.items()}
        try:
            A = analyze(sub)
        except Exception:  # noqa: BLE001
            continue
        out.append({
            "i": i, "bar": int(i), "ts": int(S["ts"][i]), "price": round(float(S["close"][i]), 2),
            "action": A["action"], "score": A["score"],
            "all_low": A["all_low"], "flow": A["flow"],
        })
    return out


def series_for_chart(S, limit=180, agg="روزانه"):
    """سری‌های سبک برای نمودار سمت مرورگر"""
    n = len(S["close"])
    sl = slice(max(0, n - limit), n) if limit and limit > 0 else slice(0, n)
    def r(a, d=2):
        return [None if (x is None or math.isnan(float(x))) else round(float(x), d) for x in a[sl]]
    dates = []
    for t in S["ts"][sl]:
        dates.append(int(t) * 1000)
    return {
        "agg": agg,
        "total_bars": n,
        "bar_offset": max(0, n - len(dates)),
        "dates": dates,
        "open": r(S["open"]), "high": r(S["high"]), "low": r(S["low"]),
        "close": r(S["close"]), "volume": r(S["vol"], 0),
        "ema20": r(S["ema20"]), "ema50": r(S["ema50"]), "ema200": r(S["ema200"]),
        "vwap": r(S["vwap"]),
        "rsi": r(S["rsi14"], 2), "rsi6": r(S["rsi6"], 2),
        "stoch": r(S["stoch"], 2), "stoch_d": r(S["stoch_d"], 2),
        "macd": r(S["macd"], 3), "macd_sig": r(S["macd_sig"], 3), "macd_hist": r(S["macd_hist"], 3),
        "flow": r(S["flow"], 2), "bb_up": r(S["bb_up"]), "bb_low": r(S["bb_low"]),
        "mfi": r(S["mfi"], 2),
    }


def sparkline(candles, n=90):
    c = [float(x[4]) for x in candles[-n:]]
    if not c:
        return []
    lo, hi = min(c), max(c)
    rng = (hi - lo) or 1
    return [round((x - lo) / rng * 100, 1) for x in c]
