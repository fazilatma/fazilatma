"""
لایه هوش مصنوعی/استنتاج
- تشخیص رژیم بازار (صعودی / نزولی / رِنج) از شاخص
- سابقه آماری الگو: هر بار که «هر سه اندیکاتور در کف» بوده‌اند، قیمت در ۱۰/۲۰/۴۰ روز بعد چه کرده؟
- تولید توضیح فارسی، ریسک‌ها، و نقشه معاملاتی
"""
from __future__ import annotations

import math

import numpy as np


def _f(x, d=0.0):
    try:
        v = float(x)
        return d if (math.isnan(v) or math.isinf(v)) else v
    except Exception:  # noqa: BLE001
        return d


def _fp(x):
    """قالب قیمت برای متن فارسی (۰/۱/۲ رقم اعشار بسته به بزرگی عدد، با جداکنندهٔ هزارگان)"""
    x = _f(x)
    if x >= 1000:
        return f"{x:,.0f}"
    if x >= 10:
        return f"{x:,.1f}"
    return f"{x:,.2f}"


def clean(o):
    """تبدیل تایپ‌های numpy به تایپ‌های قابل JSON"""
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (np.floating,)):
        return round(float(o), 4)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    return o


def market_regime(S):
    c = S["close"]
    e50, e200 = S["ema50"][-1], S["ema200"][-1]
    adx_v = _f(S["adx"][-1], 20)
    ret20 = _f(c[-1] / c[-21] - 1) if len(c) > 21 else 0
    ret60 = _f(c[-1] / c[-61] - 1) if len(c) > 61 else 0
    above = c[-1] > e50
    long_above = c[-1] > e200
    if above and long_above and ret60 > 0.02:
        label, fa, risk = "bull", "صعودی", 1.0
    elif (not above) and (not long_above) and ret60 < -0.02:
        label, fa, risk = "bear", "نزولی", 0.55
    else:
        label, fa, risk = "range", "خنثی / رِنج", 0.8
    return {"label": label, "label_fa": fa, "adx": round(adx_v, 1),
            "ret20": round(ret20 * 100, 2), "ret60": round(ret60 * 100, 2),
            "risk_multiplier": risk,
            "note": {
                "bull": "شاخص بالای میانگین‌های ۵۰ و ۲۰۰ روزه است؛ خرید در اصلاح‌ها شانس بیشتری دارد.",
                "bear": "شاخص زیر میانگین‌های کلیدی است؛ سیگنال‌های خرید ضعیف‌تر عمل می‌کنند، حجم را کم کنید.",
                "range": "بازار بی‌جهت است؛ بهترین کار خرید در کف کانال و فروش در سقف کانال است.",
            }[label]}


def pattern_history(S, horizon=(10, 20, 40), lookback=520):
    """
    پیدا کردن نقطه‌های تاریخی مشابه وضعیت فعلی و محاسبه بازده بعدی.
    معیار تشابه: RSI پایین + Stoch RSI پایین + MACD زیر سیگنال + جریان پول نه‌منفی.
    """
    c = S["close"]
    rsi_v, st_v, hist = S["rsi14"], S["stoch"], S["macd_hist"]
    flow = S["flow"]
    atr_v = np.maximum(S["atr"], 1e-9)
    n = len(c)
    start = max(60, n - lookback)
    idx = []
    for i in range(start, n - max(horizon)):
        macd_n = _f(hist[i]) / _f(atr_v[i], 1.0)
        if (_f(rsi_v[i], 50) <= 37 and _f(st_v[i], 50) <= 32 and macd_n <= 0.12
                and _f(flow[i]) > -15):
            idx.append(i)
    # حذف نمونه‌های چسبیده به هم (حداقل ۱۰ کندل فاصله)
    uniq = []
    for i in idx:
        if not uniq or i - uniq[-1] > 10:
            uniq.append(i)
    out = {"count": len(uniq), "horizons": {}}
    for h in horizon:
        rets = [_f(c[i + h] / c[i] - 1) * 100 for i in uniq if i + h < n]
        if not rets:
            out["horizons"][str(h)] = {"n": 0}
            continue
        wins = sum(1 for r in rets if r > 0)
        out["horizons"][str(h)] = {
            "n": len(rets),
            "avg": round(float(np.mean(rets)), 2),
            "median": round(float(np.median(rets)), 2),
            "win_rate": round(wins / len(rets) * 100, 1),
            "best": round(float(np.max(rets)), 2),
            "worst": round(float(np.min(rets)), 2),
        }
    return out


def explain(symbol, meta, A, S, regime, hist_stats):
    """تولید روایت فارسی: چه خبر است، چرا، ریسک، نقشه راه"""
    d = A["detail"]
    name = f"{symbol} — {meta.get('name', '')}".strip(" —")
    p = A["parts"]
    score = A["score"]
    price = d["close"]

    big = []
    if A["deep_low"]:
        big.append(f"**{name}** دقیقاً در همان الگویی است که دنبالش هستید: هر سه اندیکاتور "
                   f"(RSI={d['rsi']}، StochRSI={d['stoch_rsi']}، MACD={d['macd_hist']}) در کف خود قرار دارند.")
    elif A["all_low"]:
        big.append(f"**{name}** در ناحیه اشباع فروش قرار گرفته؛ RSI={d['rsi']} و StochRSI={d['stoch_rsi']} "
                   f"پایین‌اند و MACD زیر خط سیگنال است — یعنی فشار فروش تخلیه شده است.")
    else:
        big.append(f"**{name}** فعلاً در ناحیه کف اندیکاتوری نیست؛ RSI={d['rsi']}، "
                   f"StochRSI={d['stoch_rsi']} و هیستوگرام MACD={d['macd_hist']}.")

    flow_txt = (
        f"جریان پول هوشمند روی {d['flow']:.0f} از ۱۰۰ است و "
        + ("در حال تقویت است" if A["flow_rising"] else "در حال تضعیف است")
        + ("، و نشانه جذب (ورود پول بدون رشد قیمت) دیده می‌شود؛ همین حالت معمولاً قبل از حرکت اصلی رخ می‌دهد."
           if A["acc_signal"] else ".")
    )
    big.append(flow_txt)

    if A["dist_signal"]:
        big.append("⚠️ نکته هشدار: حجم بالا همراه با جریان پول منفی است؛ این ترکیب اغلب «توزیع» (فروش پول هوشمند در قیمت بالا) است.")

    # سابقه آماری
    h20 = hist_stats["horizons"].get("20", {})
    if hist_stats["count"] >= 3 and h20.get("n", 0) >= 3:
        big.append(
            f"در {hist_stats['count']} نقطه مشابه در تاریخ همین سهم، میانگین بازده ۲۰ روز بعد "
            f"{h20['avg']:+.1f}٪ و نرخ برد {h20['win_rate']:.0f}٪ بوده است "
            f"(بازه: {h20['worst']:+.1f}٪ تا {h20['best']:+.1f}٪). این آمار تضمین نیست، اما تصویر احتمالی می‌دهد."
        )
    elif hist_stats["count"] < 3:
        big.append("سابقه آماری کافی برای این الگو در این سهم وجود ندارد؛ تصمیم را به تایید حجم و بازار بسپارید.")

    # نقشه معاملاتی
    t = A["trade"]
    br, sr = t.get("buy_range"), t.get("sell_range") or t["targets"][:2]
    br_txt = f"{_fp(br[0])} تا {_fp(br[1])}" if br else "—"
    plan = {
        "buy_zone": t["buy_zone"], "stop": t["stop"], "targets": t["targets"], "rr": t["rr"],
        "buy_range": br, "sell_range": sr,
    }
    if A["action"] in ("BUY", "ACCUMULATE"):
        plan["text"] = (
            f"بازه خرید: {br_txt} (پله‌ای وارد شوید). "
            f"بازه فروش: {_fp(sr[0])} تا {_fp(sr[1])} — ۴۰٪ در هدف اول، ۳۵٪ در هدف دوم، "
            f"۲۵٪ باقی با حد ضرر متحرک تا {_fp(t['targets'][2])}. "
            f"حد ضرر: {_fp(t['stop'])} ({t.get('entry_risk_pct', abs(1 - t['stop']/price)*100):.1f}٪ زیر نقطهٔ ورود). "
            f"سود/ریسک هدف اول از نقطهٔ ورود ≈ {t['rr']:.1f}. "
            f"مدیریت: بعد از هدف اول، حد ضرر را به نقطه سربه‌سر منتقل کنید."
        )
    elif A["action"] == "WATCH":
        plan["text"] = (
            f"هنوز وارد نشوید، اما آماده باشید: بازه خرید فقط در پولبک به {br_txt} "
            f"(نزدیک حمایت {_fp(t.get('support', 0))})، یا ورود در شکست سقف {_fp(A['recent_high'])} با حجم "
            f"بیش از ۱.۵ برابر میانگین. بازه فروش پس از ورود: {_fp(sr[0])} تا {_fp(sr[1])}. "
            f"حد ضرر زیر {_fp(t['stop'])}."
        )
    elif A["action"] == "HOLD":
        plan["text"] = (
            f"پوزیشن موجود را نگه دارید: حد ضرر متحرک زیر {_fp(t['stop'])} و بازه فروش پله‌ای {_fp(sr[0])} تا {_fp(sr[1])} "
            f"(۲۵٪ باقی با حد ضرر متحرک تا {_fp(t['targets'][2])}). افزودن به پوزیشن فقط در پولبک به {br_txt}. "
            f"اگر قیمت زیر میانگین ۲۰ روزه ({_fp(d['ema20'])}) تثبیت شد، در کاهش پوزیشن جدی باشید."
        )
    else:
        plan["text"] = (
            f"سیگنال خروج: فروش پله‌ای در بازه {_fp(sr[0])} تا {_fp(sr[1])} و بستن کامل زیر {_fp(t['stop'])}. "
            f"الان نخرید. ورود مجدد فقط پس از پایه‌سازی و بازگشت جریان پول به مثبت."
        )

    risks = []
    if d["rsi"] < 30 and A["reversal"] < 35:
        risks.append("اندیکاتورها در کف هستند اما «تایید بازگشت» هنوز نیامده؛ کف می‌تواند پایین‌تر برود (چاقو در حال سقوط).")
    if regime["label"] == "bear":
        risks.append("رژیم بازار نزولی است؛ در چنین بازاری حتی سیگنال‌های خوب هم ممکن است چند هفته عقب بیفتند.")
    if d["vol_spike"] < 0.8:
        risks.append("حجم زیر میانگین است؛ بدون ورود حجم، حرکت پایدار شکل نمی‌گیرد.")
    if d["rsi"] > 70:
        risks.append("RSI در اشباع خرید است؛ ریسک اصلاح کوتاه‌مدت بالاست.")
    if regime["label"] == "range":
        risks.append("بازار در فاز رِنج است؛ سودها را سریع‌تر ذخیره کنید و در سقف‌ها بفروشید.")
    if not risks:
        risks.append("ریسک اصلی، تایید نشدن سیگنال با حجم است؛ با حد ضرر مشخص وارد شوید.")

    return {
        "headline": _headline(A, regime, meta, symbol),
        "paragraphs": big,
        "plan": plan,
        "risks": risks,
        "regime": regime,
        "history": hist_stats,
        "disclaimer": "این ابزار تحلیل کمی است، نه توصیه سرمایه‌گذاری. تصمیم نهایی و ریسک آن با شماست.",
    }


def _headline(A, regime, meta, symbol):
    a = A["action"]
    if a == "BUY":
        return f"آماده خرید — الگوی تخلیه کامل و شروع بازگشت در {symbol}"
    if a == "ACCUMULATE":
        return f"پایهُ‌سازی با ورود پول — خرید پله‌ای در {symbol}"
    if a == "WATCH":
        return f"نزدیک نقطه ورود — {symbol} را زیر نظر بگیرید"
    if a == "HOLD":
        return f"نگهداری — {symbol} در وضعیت میانه"
    if a == "REDUCE":
        return f"کاهش تدریجی — {symbol} به سقف اشباع نزدیک است"
    return f"احتیاط/فروش — {symbol} سیگنال مثبت ندارد"


def portfolio_plan(items, capital=None):
    """تخصیص وزن پیشنهادی بر اساس امتیاز و ریسک"""
    active = [x for x in items if x["action"] in ("BUY", "ACCUMULATE")]
    if not active:
        active = sorted(items, key=lambda x: -x["score"])[:3]
        mode = "پیش‌نویس (سیگنال قوی نبود، سه گزینه برتر)"
    else:
        mode = "بر اساس سیگنال‌های فعال"
    raw = [max(1.0, (x["score"] - 40) * (1.0 if x["action"] in ("BUY", "ACCUMULATE") else 0.5)) for x in active]
    tot = sum(raw) or 1
    rows = []
    for x, w in zip(active, raw):
        weight = min(0.35, w / tot * 0.9)
        rows.append({
            "symbol": x["symbol"], "name": x.get("name", ""), "score": x["score"],
            "action": x["action_fa"], "weight": round(weight * 100, 1),
            "amount": round(capital * weight, 0) if capital else None,
            "buy_zone": x.get("buy_zone"), "stop": x.get("stop"),
        })
    return {"mode": mode, "rows": rows,
            "cash_reserve": max(0.0, round(100 - sum(r["weight"] for r in rows), 1)),
            "note": "هیچ پوزیشنی بیشتر از ۳۵٪ سرمایه نباشد؛ حد ضرر همه پوزیشن‌ها را ثبت کنید."}


def apply_history_bias(A, hist):
    """
    تعدیل امتیاز با سابقه آماری همان سهم: اگر این الگو در گذشته همین سهم بازده منفی داده،
    اعتماد کم می‌شود؛ اگر خوب کار کرده، کمی اعتماد اضافه می‌شود.
    """
    h = (hist.get("horizons") or {}).get("20") or {}
    n, win = h.get("n", 0), h.get("win_rate")
    if n < 5 or win is None:
        A["history_bias"] = 0.0
        return A
    if win >= 65:
        bias = +4
    elif win >= 55:
        bias = +2
    elif win < 35:
        bias = -10
    elif win < 45:
        bias = -5
    else:
        bias = 0
    A["history_bias"] = float(bias)
    A["score_history_raw"] = A["score"]
    A["score"] = round(max(0.0, min(100.0, A["score"] + bias)), 1)
    # تنزل سیگنال در صورت سابقه ضعیف
    if bias <= -5:
        order = ["BUY", "ACCUMULATE", "WATCH", "HOLD", "REDUCE", "SELL"]
        fa = {"BUY": "خرید", "ACCUMULATE": "خرید پله‌ای (آماده‌سازی)", "WATCH": "زیر نظر (نزدیک به نقطه ورود)",
              "HOLD": "نگهداری", "REDUCE": "کاهش تدریجی", "SELL": "فروش"}
        if A["action"] in order:
            i = min(len(order) - 1, order.index(A["action"]) + 1)
            A["action"] = order[i]
            A["action_fa"] = fa[order[i]]
            A["reasons"].insert(0, f"در تاریخ همین سهم، این الگو {n} بار رخ داده و فقط {win:.0f}٪ مواقع بازده مثبت داشته — "
                                   f"به همین دلیل سیگنال یک پله محافظه‌کارانه‌تر شد.")
    return A
