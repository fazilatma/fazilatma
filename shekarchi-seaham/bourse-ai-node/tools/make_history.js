#!/usr/bin/env node
'use strict';
/*
 * ساخت CSV تاریخچه برای شکارچی سهام — بدون نصب هیچ پکیجی (پورت ۱:۱ از tools/make_history.py)
 *
 * سه حالت کار:
 *
 * ۱) ساخت فایل نمونه / قالب خالی (برای تمرین یا برای پر کردن با مترجم آگاه):
 *    node tools/make_history.js --template out/sample.csv --rows 260
 *
 * ۲) اگر فایل CSV خام TSETMC یا هر فایل شبه‌CSV را دارید (خروجی اکسل، ستون‌ها فارسی):
 *    node tools/make_history.js --convert raw.csv --symbol شغدیر --out out/shghadir.csv --order desc
 *
 * ۳) شکستن یک فایل مادر چندنمادی (مثلاً خروجی «تاریخچه همه نمادها») به فایل تک‌نمادی:
 *    node tools/make_history.js --split all_symbols.csv --dir out/incoming
 *
 * خروجی حالت ۱ و ۲ همیشه ۶ ستون استاندارد است:
 *    date,open,high,low,close,volume      (تاریخ شمسی ۱۴۰۴/۰۹/۰۹ یا میلادی)
 */
const fs = require('fs');
const path = require('path');
const { csvParse, faDigits, jalali_to_gregorian_ms } = require('../app/importer');
const { pyFixed } = require('../app/py');

// ---------------------------------------------------------------- تاریخ شمسی
const DAY = 86400000;
function jdn(jy, jm, jd) {
  const y2 = jy + 1595;
  let v = -355668 + 365 * y2 + Math.floor(y2 / 33) * 8 + Math.floor((((y2 % 33) + 3) / 4)) + jd;
  v += (jm < 7) ? (jm - 1) * 31 : ((jm - 7) * 30) + 186;
  return v;
}
function jalaliYearStart(jy) {
  const y2 = jy + 1595;
  return -355668 + 365 * y2 + Math.floor(y2 / 33) * 8 + Math.floor((((y2 % 33) + 3) / 4)) + 1;
}
function jalaliDaysInYear(jy) { return jalaliYearStart(jy + 1) - jalaliYearStart(jy); }
function isLeap(jy) { return jalaliDaysInYear(jy) === 366; }
/** شمسی → میلادی (تعداد روز از 2024-03-20) */
function jalaliToDays(jy, jm, jd) { return jdn(jy, jm, jd) - 739330; }
/** میلادی (Date UTC) → [jy, jm, jd] */
function gregorianToJalali(d) {
  // از مختصات محلیِ تاریخ استفاده می‌کنیم تا ساعتِ روز نتیجه را جابه‌جا نکند
  const target = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2024, 2, 20)) / DAY) + 739330;
  let jy = 1403;
  for (;;) {
    const nxt = jalaliDaysInYear(jy), start = jalaliYearStart(jy);
    if (target >= start + nxt) { jy++; continue; }
    if (target < start) { jy--; continue; }
    let rem = target - start, jm = 1;
    for (;;) {
      const dim = jm <= 6 ? 31 : (jm <= 11 ? 30 : (isLeap(jy) ? 30 : 29));
      if (rem < dim) return [jy, jm, rem + 1];
      rem -= dim; jm++;
    }
  }
}

// ---------------------------------------------------------------- کمکی‌ها
function num(x) {
  if (x === null || x === undefined) return null;
  let s = faDigits(x).split(',').join('').split('٬').join('').split('٫').join('.');
  s = s.split('تومان').join('').split('ریال').join('').split('%').join('').trim();
  if (['', '-', '—', 'nan', 'None'].includes(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

const ALIASES = {
  date: ['date', 'تاریخ', 'تاریخ میلادی', 'روز', 'day', 'تاریخشمسی'],
  symbol: ['symbol', 'نماد', 'کد', 'ticker', 'inscode', 'نامنماد'],
  open: ['open', 'باز', 'اول', 'قیمت باز', 'openprice', 'pf', 'pricefirst'],
  high: ['high', 'بیشترین', 'بالاترین', 'سقف', 'max', 'pmax', 'pricemax'],
  low: ['low', 'کمترین', 'پایین‌ترین', 'کف', 'min', 'pmin', 'pricemin'],
  close: ['close', 'پایانی', 'قیمت پایانی', 'آخرین', 'قیمت', 'pclosing', 'pclose', 'final'],
  volume: ['volume', 'vol', 'حجم', 'حجم معاملات', 'تعداد', 'qtotran', 'volumetraded'],
};

function norm(s) { return faDigits(s).trim().toLowerCase().replace(/[\s_\-()\u200c]+/g, ''); }

function map_columns(header) {
  const cols = {};
  header.forEach((h, i) => {
    const nh = norm(h);
    if (!nh) return;
    for (const key of Object.keys(ALIASES)) {
      if (key in cols) continue;
      if (ALIASES[key].some((n) => nh === norm(n) || nh.includes(norm(n)))) { cols[key] = i; break; }
    }
  });
  return cols;
}

function decodeBuffer(raw) {
  // مثل پایتون: utf-8-sig → utf-8 → cp1256 (اگر TextDecoder پشتیبانی کند) → جایگزینی
  for (const enc of ['utf-8', 'windows-1256']) {
    try { return new TextDecoder(enc, { fatal: true }).decode(raw); } catch (e) { /* بعدی */ }
  }
  return raw.toString('utf8');
}

function read_rows(p) {
  const text = decodeBuffer(fs.readFileSync(p)).trim();
  const first = text ? text.split(/\r\n|\n|\r/)[0] : '';
  const cnt = (s, ch) => s.split(ch).length - 1;
  const delim = cnt(first, '\t') > cnt(first, ',') ? '\t' : (cnt(first, ';') > cnt(first, ',') ? ';' : ',');
  return csvParse(text, delim).filter((r) => r.some((x) => String(x).trim() !== ''));
}

/** تاریخ را به سبک خواسته‌شده برمی‌گرداند: jalali | iso */
function fmt_date(ts_like, out_style) {
  let s = faDigits(ts_like).trim();
  s = s.split(' ')[0].split('T')[0].split('.').join('/').split('-').join('/');
  let parts = s.split('/').filter(Boolean);
  if (parts.length === 1 && /^\d{8}$/.test(s)) parts = [s.slice(0, 4), s.slice(4, 6), s.slice(6)];
  if (parts.length !== 3) return ts_like;
  const nums = parts.slice(0, 3).map((p) => (/^[+-]?\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some(Number.isNaN)) return ts_like;
  const [a, b, c] = nums;
  let jy, jm, jd, d;
  if (a > 1900) { d = new Date(Date.UTC(a, b - 1, c)); [jy, jm, jd] = gregorianToJalali(d); }
  else { jy = a; jm = b; jd = c; d = new Date(Date.UTC(2024, 2, 20) + jalaliToDays(a, b, c) * DAY); }
  if (out_style === 'iso') return d.toISOString().slice(0, 10);
  return `${String(jy).padStart(4, '0')}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
}

/** نوشتن CSV مثل csv.writer پایتون (جداکننده ، نقل‌قول فقط در صورت نیاز، انتهای خط \r\n) و BOM utf-8-sig */
function write_csv(p, rows) {
  fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
  const q = (f) => {
    const s = String(f);
    return (/[",\r\n]/.test(s) || s === '') ? '"' + s.split('"').join('""') + '"' : s;
  };
  fs.writeFileSync(p, '\uFEFF' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n', 'utf8');
}

// ---------------------------------------------------------------- حالت ۱: نمونه
function make_sample(p, rows = 260, symbol = 'نمونه', start_price = 100000.0, out_style = 'jalali') {
  // روزهای کاری میلادی رو به عقب
  const days = [];
  const d = new Date(Date.now() - DAY);          // از دیروز به عقب (امروز ممکن است معامله نشده باشد)
  while (days.length < rows) {
    const dow = d.getDay();                        // 0=یکشنبه … 6=شنبه
    if (dow >= 1 && dow <= 5) days.push(new Date(d.getTime()));
    d.setTime(d.getTime() - DAY);
  }
  days.reverse();
  let px = start_price;
  const out = [['date', 'open', 'high', 'low', 'close', 'volume']];
  days.forEach((dd, i) => {
    const drift = 0.0012 * Math.sin(i / 21.0) + 0.0006;
    const vol = 0.012 + 0.006 * Math.abs(Math.sin(i / 13.0));
    const o = px;
    const c = px * (1 + drift + vol * Math.sin(i * 1.7) * 0.6);
    const h = Math.max(o, c) * (1 + Math.abs(Math.sin(i * 2.3)) * 0.006);
    const l = Math.min(o, c) * (1 - Math.abs(Math.cos(i * 1.9)) * 0.006);
    const v = Math.trunc(2000000 * (0.4 + Math.abs(Math.sin(i / 9.0)) * 1.6));
    const [jy, jm, jd] = gregorianToJalali(dd);
    const isoLocal = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
    const ds = out_style === 'iso' ? isoLocal : `${String(jy).padStart(4, '0')}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
    out.push([ds, pyFixed(o, 0), pyFixed(h, 0), pyFixed(l, 0), pyFixed(c, 0), String(v)]);
    px = c;
  });
  write_csv(p, out);
  return out.length - 1;
}

// ---------------------------------------------------------------- حالت ۲: تبدیل
function convert(src, dst, symbol = null, order = null, out_style = 'jalali') {
  const rows = read_rows(src);
  if (rows.length < 2) { console.log('فایل خالی است'); process.exit(1); }
  let header = rows[0], body = rows.slice(1);
  let cols = map_columns(header);
  if (!('date' in cols) || !('close' in cols)) {
    // بدون سرستون: فرض ترتیب تاریخ, باز, بیشترین, کمترین, پایانی, حجم
    if (header.slice(0, 5).some((cell) => num(cell) !== null)) { cols = { date: 0, open: 1, high: 2, low: 3, close: 4, volume: 5 }; body = rows; }
    else { console.log(`ستون تاریخ/پایانی پیدا نشد. سرستون‌های یافت‌شده: ${header}`); process.exit(1); }
  }
  const cell = (r, key) => { const i = cols[key]; return (i !== undefined && i < r.length) ? r[i] : null; };
  const out = []; let skipped = 0;
  for (const r of body) {
    const c = num(cell(r, 'close'));
    const dt = cell(r, 'date');
    if (c === null || dt === null) { skipped++; continue; }
    const o = num(cell(r, 'open')), h = num(cell(r, 'high')), l = num(cell(r, 'low'));
    const v = num(cell(r, 'volume')) || 0;
    const sym = cell(r, 'symbol');
    if (symbol && sym && norm(sym) !== norm(symbol)) continue;
    out.push([fmt_date(dt, out_style), pyFixed(o !== null ? o : c, 0), pyFixed(h !== null ? h : Math.max(o || c, c), 0),
              pyFixed(l !== null ? l : Math.min(o || c, c), 0), pyFixed(c, 0), String(Math.trunc(v))]);
  }
  const key = (row) => { const [y, m, d] = String(row[0]).split(/\D+/).filter(Boolean).slice(0, 3).map(Number); return y * 10000 + m * 100 + d; };
  // مرتب‌سازی بر اساس تاریخ (پایدار)
  const idx = out.map((row, i) => [row, i]);
  idx.sort((a, b) => (key(a[0]) - key(b[0])) || (a[1] - b[1]));
  let sorted = idx.map((x) => x[0]);
  if (order === 'desc') sorted = sorted.reverse();
  write_csv(dst, [['date', 'open', 'high', 'low', 'close', 'volume'], ...sorted]);
  return [sorted.length, skipped];
}

// ---------------------------------------------------------------- حالت ۳: شکستن
function split(src, outdir, out_style = 'jalali') {
  const rows = read_rows(src);
  if (rows.length < 2) { console.log('فایل خالی است'); process.exit(1); }
  const header = rows[0], body = rows.slice(1);
  const cols = map_columns(header);
  if (!('symbol' in cols) || !('date' in cols)) { console.log('برای شکستن، فایل باید ستون «نماد/symbol» و «تاریخ» داشته باشد'); process.exit(1); }
  fs.mkdirSync(outdir, { recursive: true });
  const groups = new Map();
  for (const r of body) {
    const sym = faDigits(String(r[cols.symbol])).trim();
    if (!/[\w\u0600-\u06FF]/.test(sym)) continue;
    if (!groups.has(sym)) groups.set(sym, []);
    groups.get(sym).push(r);
  }
  const made = [];
  let k = 0;
  for (const [sym, rs] of groups) {
    const tmp = path.join(outdir, `_tmp_${k++}.csv`);
    write_csv(tmp, [header, ...rs]);
    const dst = path.join(outdir, `${sym}.csv`);
    try {
      const [n] = convert(tmp, dst, null, null, out_style);
      if (n < 30) { try { fs.unlinkSync(dst); } catch (e) { /* نادیده */ } }
      else made.push([sym, n]);
    } finally { try { fs.unlinkSync(tmp); } catch (e) { /* نادیده */ } }
  }
  return made;
}

// ---------------------------------------------------------------- CLI
function parseArgs(argv) {
  const a = { rows: 260, order: 'auto', 'date-style': 'jalali' };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (!t.startsWith('--')) continue;
    const k = t.slice(2);
    const v = (i + 1 < argv.length && !argv[i + 1].startsWith('--')) ? argv[++i] : 'true';
    a[k] = v;
  }
  return a;
}
function usage() {
  console.log(`استفاده: node tools/make_history.js
  --template OUT          ساخت فایل نمونه با سرستون استاندارد
  --rows N                تعداد کندل نمونه (پیش‌فرض ۲۶۰)
  --convert SRC           تبدیل فایل CSV خام به فرمت استاندارد
  --out DST               مسیر خروجی برای حالت --convert
  --symbol S              فقط ردیف‌های این نماد (برای فایل چندنمادی)
  --split SRC             شکستن فایل چندنمادی به فایل‌های تک‌نمادی
  --dir DIR               پوشه خروجی برای --split (مثلاً out/incoming)
  --order asc|desc|auto   ترتیب تاریخ در فایل مبدأ
  --date-style jalali|iso`);
}

const a = parseArgs(process.argv.slice(2));
if (a.template) {
  const n = make_sample(a.template, Number(a.rows), undefined, undefined, a['date-style']);
  console.log(`✅ ${n} ردیف نمونه ساخته شد → ${a.template}`);
} else if (a.convert) {
  const dst = a.out || a.convert.replace(/\.[^.]+$/, '') + '_std.csv';
  const order = a.order === 'auto' ? null : a.order;
  const [n, skipped] = convert(a.convert, dst, a.symbol, order, a['date-style']);
  console.log(`✅ ${n} کندل معتبر نوشته شد → ${dst}  (ردیف نامعتبر: ${skipped})`);
  if (n < 30) console.log('⚠️ کمتر از ۳۰ کندل: برنامه حداقل ۳۰ و برای اندیکاتورها بهتر است ۱۲۰+ داشته باشد');
} else if (a.split) {
  const made = split(a.split, a.dir || 'out/incoming', a['date-style']);
  console.log(`✅ ${made.length} نماد ساخته شد در ${a.dir || 'out/incoming'}`);
  for (const [s, n] of made.slice(0, 40)) console.log(`   ${s}: ${n} کندل`);
} else usage();

module.exports = { make_sample, convert, split, gregorianToJalali, jalaliToDays, read_rows, fmt_date, write_csv };
