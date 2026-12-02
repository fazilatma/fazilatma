"""
بازتولید داده داخلی (شبیه‌سازی) با چرخه‌های واقع‌گرایانه‌تر — نیاز به شبکه ندارد.
اجرا:  python3 seed.py
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from app import data  # noqa: E402


def main():
    t0 = time.time()
    n = 0
    for mk, item in data.all_symbols():
        sym = item["symbol"]
        data.save_cached(mk, sym, {"symbol": sym, "market": mk, "source": "sim",
                                   "updated": time.time(),
                                   "candles": data.synth_candles(sym, mk)})
        n += 1
    print(f"seeded {n} symbols in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
