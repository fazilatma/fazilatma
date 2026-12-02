"""
کالیبراسیون و اعتبارسنجی موتور امتیازدهی
برای هر نقطه از تاریخ، امتیاز را «همان‌طور که در آن لحظه محاسبه می‌شد» می‌گیریم
(بدون نگاه به آینده) و با بازده واقعی ۱۰/۲۰/۴۰ روز بعد مقایسه می‌کنیم.
اجرا:  python3 backtest.py
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from app import analytics, data  # noqa: E402


def analyze_at(S, i):
    sub = {k: (v[:i + 1] if isinstance(v, np.ndarray) else v) for k, v in S.items()}
    return analytics.analyze(sub)


def main(limit_per_market=12, step=7):
    rows = []
    for mk, cfg in data.MARKETS.items():
        bench = data.bench_symbol(mk)
        bc, _, _ = data.get_candles(mk, bench)
        for item in cfg["symbols"][:limit_per_market]:
            if item["symbol"] == bench:
                continue
            c, _, _ = data.get_candles(mk, item["symbol"])
            S = analytics.build(c, bc)
            n = len(S["close"])
            for i in range(300, n - 45, step):
                try:
                    A = analyze_at(S, i)
                except Exception:  # noqa: BLE001
                    continue
                rows.append({
                    "score": A["score"], "exh": A["exhaustion"], "flow": A["flow"],
                    "all_low": A["all_low"], "action": A["action"],
                    "f10": (S["close"][i + 10] / S["close"][i] - 1) * 100,
                    "f20": (S["close"][i + 20] / S["close"][i] - 1) * 100,
                    "f40": (S["close"][i + 40] / S["close"][i] - 1) * 100,
                })
    if not rows:
        print("داده‌ای برای آزمون نیست")
        return
    sc = np.array([r["score"] for r in rows])
    print(f"\nتعداد نمونه: {len(rows)}   |  امتیاز: میانه {np.median(sc):.1f}، صدک۹۹ {np.percentile(sc, 99):.1f}")
    print("\n--- بازده بر حسب امتیاز (۲۰ روز) ---")
    print(f"{'بازه امتیاز':>14} | {'تعداد':>6} | {'میانگین بازده':>13} | {'نرخ برد':>8} | {'میانه':>8}")
    for lo, hi in [(0, 30), (30, 40), (40, 50), (50, 60), (60, 70), (70, 101)]:
        m = (sc >= lo) & (sc < hi)
        if m.sum() < 5:
            continue
        f = np.array([r["f20"] for r in rows])[m]
        print(f"{lo:>6}-{hi-1:<6} | {m.sum():>6} | {f.mean():>12.2f}٪ | {(f > 0).mean()*100:>7.1f}٪ | {np.median(f):>7.2f}٪")
    print("\n--- سیگنال‌ها ---")
    for act in ["BUY", "ACCUMULATE", "WATCH", "HOLD", "REDUCE", "SELL"]:
        m = np.array([r["action"] == act for r in rows])
        if m.sum() < 3:
            continue
        f20 = np.array([r["f20"] for r in rows])[m]
        f40 = np.array([r["f40"] for r in rows])[m]
        print(f"{act:<11} n={m.sum():>5} | ۲۰روز: {f20.mean():>6.2f}٪ (برد {(f20>0).mean()*100:>4.1f}٪) | "
              f"۴۰روز: {f40.mean():>6.2f}٪")
    m = np.array([r["all_low"] for r in rows])
    if m.sum() >= 5:
        f20 = np.array([r["f20"] for r in rows])[m]
        print(f"\n🎯 الگوی «هر سه در کف»: n={m.sum()}  →  میانگین ۲۰ روز {f20.mean():.2f}٪، "
              f"نرخ برد {(f20>0).mean()*100:.1f}٪")
    # همبستگی رتبه‌ای اسپیرمن
    f20 = np.array([r["f20"] for r in rows])
    rc = np.corrcoef(np.argsort(np.argsort(sc)), np.argsort(np.argsort(f20)))[0, 1]
    print(f"همبستگی رتبه‌ای امتیاز با بازده ۲۰ روزه: {rc:.3f}")


if __name__ == "__main__":
    main()
