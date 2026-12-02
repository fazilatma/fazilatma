#!/usr/bin/env python3
"""
ساخت CSV تاریخچه برای شکارچی سهام — بدون نصب هیچ پکیجی.

سه حالت کار:

۱) ساخت فایل نمونه / قالب خالی (برای تمرین یا برای پر کردن با مترجم آگاه):
   python3 tools/make_history.py --template out/sample.csv --rows 260

۲) اگر فایل CSV خام TSETMC یا هر فایل شبه‌CSV را دارید (خروجی اکسل، ستون‌ها فارسی):
   python3 tools/make_history.py --convert raw.csv --symbol شغدیر --out out/shghadir.csv --order desc

۳) شکستن یک فایل مادر چندنمادی (مثلاً خروجی «تاریخچه همه نمادها») به فایل تک‌نمادی:
   python3 tools/make_history.py --split all_symbols.csv --dir out/incoming

خروجی حالت ۱ و ۲ همیشه ۶ ستون استاندارد است:
   date,open,high,low,close,volume      (تاریخ شمسی ۱۴۰۴/۰۹/۰۹ یا میلادی)
"""
from __future__ import annotations

import argparse
import csv
import io
import math
import os
import re
import sys
from datetime import date, timedelta

# ---------------------------------------------------------------- تاریخ شمسی
def jalali_to_gregorian(jy: int, jm: int, jd: int) -> date:
    """تبدیل تاریخ شمسی به میلادی (همان فرمول importer.py)"""
    y2 = jy + 1595
    v = -355668 + 365 * y2 + (y2 // 33) * 8 + ((y2 % 33) + 3) // 4 + jd
    v += (m := (jm - 1) * 31 if jm < 7 else ((jm - 7) * 30) + 186)
    return date(2024, 3, 20) + timedelta(days=v - 739330)


def gregorian_to_jalali(d: date):
    """تبدیل میلادی به شمسی (معکوس)"""
    target = (d - date(2024, 3, 20)).days + 739330
    jy = 1403
    while True:
        nxt = jalali_days_in_year(jy)
        start = _jal_year_start_value(jy)
        if target >= start + nxt:
            jy += 1
            continue
        if target < start:
            jy -= 1
            continue
        rem = target - start
        jm = 1
        while True:
            dim = 31 if jm <= 6 else (30 if jm <= 11 else (30 if is_leap(jy) else 29))
            if rem < dim:
                return jy, jm, rem + 1
            rem -= dim
            jm += 1


def is_leap(jy: int) -> bool:
    return jalali_days_in_year(jy) == 366


def jalali_days_in_year(jy: int):
    return (_jal_year_start_value(jy + 1) - _jal_year_start_value(jy))


def _jal_year_start_value(jy: int):
    y2 = jy + 1595
    return -355668 + 365 * y2 + (y2 // 33) * 8 + ((y2 % 33) + 3) // 4 + 1


# ---------------------------------------------------------------- کمکی‌ها
FA_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def num(x):
    if x is None:
        return None
    s = str(x).translate(FA_DIGITS).replace(",", "").replace("٬", "").replace("٫", ".")
    s = s.replace("تومان", "").replace("ریال", "").replace("%", "").strip()
    if s in ("", "-", "—", "nan", "None"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


ALIASES = {
    "date": ["date", "تاریخ", "تاریخ میلادی", "روز", "day", "تاریخشمسی"],
    "symbol": ["symbol", "نماد", "کد", "ticker", "inscode", "نامنماد"],
    "open": ["open", "باز", "اول", "قیمت باز", "openprice", "pf", "pricefirst"],
    "high": ["high", "بیشترین", "بالاترین", "سقف", "max", "pmax", "pricemax"],
    "low": ["low", "کمترین", "پایین‌ترین", "کف", "min", "pmin", "pricemin"],
    "close": ["close", "پایانی", "قیمت پایانی", "آخرین", "قیمت", "pclosing", "pclose", "final"],
    "volume": ["volume", "vol", "حجم", "حجم معاملات", "تعداد", "qtottran", "volumetraded"],
}


def norm(s):
    s = str(s).strip().lower().translate(FA_DIGITS)
    s = re.sub(r"[\s_\-()‌]+", "", s)
    return s


def map_columns(header):
    cols = {}
    for i, h in enumerate(header):
        nh = norm(h)
        if not nh:
            continue
        for key, names in ALIASES.items():
            if key in cols:
                continue
            if any(nh == norm(n) or norm(n) in nh for n in names):
                cols[key] = i
                break
    return cols


def read_rows(path):
    raw = open(path, "rb").read()
    text = None
    for enc in ("utf-8-sig", "utf-8", "cp1256", "windows-1256"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        text = raw.decode("utf-8", "replace")
    text = text.strip()
    first = text.splitlines()[0] if text else ""
    delim = "\t" if first.count("\t") > first.count(",") else (
        ";" if first.count(";") > first.count(",") else ",")
    rows = [r for r in csv.reader(io.StringIO(text), delimiter=delim) if any(str(x).strip() for x in r)]
    return rows


def fmt_date(ts_like: str, out_style: str):
    """تاریخ را به سبک خواسته‌شده برمی‌گرداند: jalali | iso"""
    s = str(ts_like).translate(FA_DIGITS).strip()
    s = s.split(" ")[0].split("T")[0].replace(".", "/").replace("-", "/")
    parts = [p for p in s.split("/") if p]
    if len(parts) == 1 and re.fullmatch(r"\d{8}", s):
        parts = [s[:4], s[4:6], s[6:]]
    if len(parts) != 3:
        return ts_like
    try:
        a, b, c = (int(p) for p in parts)
    except ValueError:
        return ts_like
    if a > 1900:  # میلادی
        d = date(a, b, c)
        jy, jm, jd = gregorian_to_jalali(d)
    else:         # شمسی
        jy, jm, jd = a, b, c
        d = jalali_to_gregorian(a, b, c)
    if out_style == "iso":
        return d.isoformat()
    return f"{jy:04d}/{jm:02d}/{jd:02d}"


# ---------------------------------------------------------------- حالت ۱: نمونه
def make_sample(path, rows=260, symbol="نمونه", start_price=100000.0, out_style="jalali"):
    os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
    # روزهای کاری میلادی رو به عقب
    days = []
    d = date.today() - timedelta(days=1)      # از دیروز به عقب (امروز ممکن است معامله نشده باشد)
    while len(days) < rows:
        if d.weekday() < 5:          # دوشنبه..جمعه
            days.append(d)
        d -= timedelta(days=1)
    days.reverse()

    px = start_price
    out = [["date", "open", "high", "low", "close", "volume"]]
    for i, d in enumerate(days):
        drift = 0.0012 * math.sin(i / 21.0) + 0.0006
        vol = 0.012 + 0.006 * abs(math.sin(i / 13.0))
        o = px
        c = px * (1 + drift + vol * math.sin(i * 1.7) * 0.6)
        h = max(o, c) * (1 + abs(math.sin(i * 2.3)) * 0.006)
        l = min(o, c) * (1 - abs(math.cos(i * 1.9)) * 0.006)
        v = int(2_000_000 * (0.4 + abs(math.sin(i / 9.0)) * 1.6))
        jy, jm, jd = gregorian_to_jalali(d)
        ds = d.isoformat() if out_style == "iso" else f"{jy:04d}/{jm:02d}/{jd:02d}"
        out.append([ds, f"{o:.0f}", f"{h:.0f}", f"{l:.0f}", f"{c:.0f}", str(v)])
        px = c
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        csv.writer(f).writerows(out)
    return len(out) - 1


# ---------------------------------------------------------------- حالت ۲: تبدیل
def convert(src, dst, symbol=None, order=None, out_style="jalali"):
    rows = read_rows(src)
    if len(rows) < 2:
        raise SystemExit("فایل خالی است")
    header, body = rows[0], rows[1:]
    cols = map_columns(header)
    if "date" not in cols or "close" not in cols:
        # بدون سرستون: فرض ترتیب تاریخ, باز, بیشترین, کمترین, پایانی, حجم
        if any(num(cell) is not None for cell in header[:5]):
            cols = {"date": 0, "open": 1, "high": 2, "low": 3, "close": 4, "volume": 5}
            body = rows
        else:
            raise SystemExit(f"ستون تاریخ/پایانی پیدا نشد. سرستون‌های یافت‌شده: {header}")

    def cell(r, key):
        i = cols.get(key)
        return r[i] if i is not None and i < len(r) else None

    out, skipped = [], 0
    for r in body:
        c = num(cell(r, "close"))
        dt = cell(r, "date")
        if c is None or dt is None:
            skipped += 1
            continue
        o = num(cell(r, "open"))
        h = num(cell(r, "high"))
        l = num(cell(r, "low"))
        v = num(cell(r, "volume")) or 0
        sym = cell(r, "symbol")
        if symbol and sym and norm(sym) != norm(symbol):
            continue
        out.append([fmt_date(dt, out_style), f"{o if o is not None else c:.0f}",
                    f"{h if h is not None else max(o or c, c):.0f}",
                    f"{l if l is not None else min(o or c, c):.0f}",
                    f"{c:.0f}", str(int(v))])

    # مرتب‌سازی بر اساس تاریخ (تبدیل به کلید عددی)
    def key(row):
        y, m, d = (int(x) for x in re.split(r"[^\d]+", row[0])[:3])
        return y * 10000 + m * 100 + d

    out.sort(key=key, reverse=(order == "desc"))
    if order is None:
        # تشخیص خودکار: اگر اولین ردیف تاریخ بزرگ‌تر از آخرین بود، نزولی بوده
        out.sort(key=key)
    os.makedirs(os.path.dirname(os.path.abspath(dst)) or ".", exist_ok=True)
    with open(dst, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "open", "high", "low", "close", "volume"])
        w.writerows(out)
    return len(out), skipped


# ---------------------------------------------------------------- حالت ۳: شکستن
def split(src, outdir, out_style="jalali"):
    rows = read_rows(src)
    if len(rows) < 2:
        raise SystemExit("فایل خالی است")
    header, body = rows[0], rows[1:]
    cols = map_columns(header)
    if "symbol" not in cols or "date" not in cols:
        raise SystemExit("برای شکستن، فایل باید ستون «نماد/symbol» و «تاریخ» داشته باشد")
    os.makedirs(outdir, exist_ok=True)
    groups = {}
    for r in body:
        sym = str(r[cols["symbol"]]).translate(FA_DIGITS).strip()
        if not re.search(r"[\w\u0600-\u06FF]", sym):
            continue
        groups.setdefault(sym, []).append(r)
    made = []
    for sym, rs in groups.items():
        tmp = os.path.join(outdir, f"_tmp_{len(made)}.csv")
        with open(tmp, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.writer(f)
            w.writerow(header)
            w.writerows(rs)
        dst = os.path.join(outdir, f"{sym}.csv")
        try:
            n, _ = convert(tmp, dst, out_style=out_style)
            if n < 30:
                os.remove(dst)
            else:
                made.append((sym, n))
        finally:
            os.remove(tmp)
    return made


# ---------------------------------------------------------------- CLI
def main():
    ap = argparse.ArgumentParser(description="ساخت/تبدیل CSV تاریخچه برای شکارچی سهام")
    ap.add_argument("--template", metavar="OUT", help="ساخت فایل نمونه با سرستون استاندارد")
    ap.add_argument("--rows", type=int, default=260, help="تعداد کندل نمونه (پیش‌فرض ۲۶۰)")
    ap.add_argument("--convert", metavar="SRC", help="تبدیل فایل CSV خام به فرمت استاندارد")
    ap.add_argument("--out", metavar="DST", help="مسیر خروجی برای حالت --convert")
    ap.add_argument("--symbol", help="فقط ردیف‌های این نماد (برای فایل چندنمادی)")
    ap.add_argument("--split", metavar="SRC", help="شکستن فایل چندنمادی به فایل‌های تک‌نمادی")
    ap.add_argument("--dir", help="پوشه خروجی برای --split (مثلاً out/incoming)")
    ap.add_argument("--order", choices=["asc", "desc", "auto"], default="auto",
                    help="ترتیب تاریخ در فایل مبدأ")
    ap.add_argument("--date-style", choices=["jalali", "iso"], default="jalali")
    a = ap.parse_args()

    if a.template:
        n = make_sample(a.template, a.rows, out_style=a.date_style)
        print(f"✅ {n} ردیف نمونه ساخته شد → {a.template}")
    elif a.convert:
        dst = a.out or os.path.splitext(a.convert)[0] + "_std.csv"
        order = None if a.order == "auto" else a.order
        n, skipped = convert(a.convert, dst, a.symbol, order, a.date_style)
        print(f"✅ {n} کندل معتبر نوشته شد → {dst}  (ردیف نامعتبر: {skipped})")
        if n < 30:
            print("⚠️ کمتر از ۳۰ کندل: برنامه حداقل ۳۰ و برای اندیکاتورها بهتر است ۱۲۰+ داشته باشد")
    elif a.split:
        made = split(a.split, a.dir or "out/incoming", a.date_style)
        print(f"✅ {len(made)} نماد ساخته شد در {a.dir or 'out/incoming'}")
        for s, n in made[:40]:
            print(f"   {s}: {n} کندل")
    else:
        ap.print_help()


if __name__ == "__main__":
    main()
