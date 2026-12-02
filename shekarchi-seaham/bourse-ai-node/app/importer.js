'use strict';
/*
 * ورود داده واقعی کاربر (CSV / متن کپی‌شده از سایت کارگزاری مثل آگاه) — پورت ۱:۱ از app/importer.py
 * فایل/متن باید ستون‌های تاریخ، قیمت باز/بیشترین/کمترین/پایانی و حجم داشته باشد.
 * تاریخ می‌تواند شمسی (۱۴۰۴/۰۹/۰۹ یا 14040909) یا میلادی (2025-11-30) باشد.
 */
const fs = require('fs');
const path = require('path');
const { ensureDir, exists, readText, writeJSON, utcTimestamp } = require('./py');

// نام‌های رایج ستون‌ها (انگلیسی/فارسی) → کلید داخلی (ترتیب کلیدها مهم است — مثل پایتون)
const ALIASES = {
  date: ['date', 'تاریخ', 'تاريخ', 'day', 'روز', 'd'],
  open: ['open', 'o', 'باز', 'اول', 'قیمت باز', 'openprice', 'pricefirst'],
  high: ['high', 'h', 'بیشترین', 'بالاترین', 'سقف', 'max', 'pricemax', 'highprice'],
  low: ['low', 'l', 'کمترین', 'پایین‌ترین', 'کف', 'min', 'pricemin', 'lowprice'],
  close: ['close', 'c', 'پایانی', 'آخرین', 'قیمت', 'قیمت پایانی', 'closing', 'pclosing', 'priceclose', 'last', 'final'],
  volume: ['volume', 'vol', 'v', 'حجم', 'حجم معاملات', 'تعداد', 'qtotran5j', 'volumetraded'],
};

const FA_DIGITS_FROM = '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS_TO = '01234567890123456789';
function faDigits(s) {
  let out = '';
  for (const ch of String(s)) { const i = FA_DIGITS_FROM.indexOf(ch); out += i >= 0 ? FA_DIGITS_TO[i] : ch; }
  return out;
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function _clean_num(x) {
  if (x === null || x === undefined) return null;
  let s = faDigits(x);
  s = s.split(',').join('').split('٬').join('').split('٫').join('.').split(' ').join('');
  s = s.split('تومان').join('').split('ریال').join('').split('%').join('');
  if (['', '-', '—', 'nan', 'None'].includes(s)) return null;
  const t = s.trim();
  if (!NUM_RE.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

function _norm(s) {
  return faDigits(s).trim().toLowerCase().replace(/[\s_\-()]+/g, '');
}

function _jdn(y, m, d) {
  const y2 = y + 1595;
  let v = -355668 + 365 * y2 + Math.floor(y2 / 33) * 8 + Math.floor((pymod(y2, 33) + 3) / 4) + d;
  v += (m < 7) ? (m - 1) * 31 : ((m - 7) * 30) + 186;
  return v;
}
function pymod(a, b) { return a - b * Math.floor(a / b); }

// نقطه مرجع: ۱۴۰۳/۰۱/۰۱ = 2024-03-20 (مقدار فرمول: 739330)
const _JAL_BASE_VALUE = 739330;
const _JAL_BASE_UTC = Date.UTC(2024, 2, 20);   // ماه‌ها از صفر

/** تاریخ شمسی → timestamp نیمه‌شب UTC میلادی (میلی‌ثانیه) */
function jalali_to_gregorian_ms(jy, jm, jd) {
  return _JAL_BASE_UTC + (_jdn(jy, jm, jd) - _JAL_BASE_VALUE) * 86400000;
}

/** تاریخ شمسی یا میلادی → timestamp ثانیه (UTC) یا null */
function parse_date(s) {
  let raw = faDigits(s).trim();
  raw = raw.split('T').join(' ').split(' ')[0].split('-').join('/').split('.').join('/');
  let parts = raw.split('/').filter((p) => p !== '');
  if (parts.length < 3) {
    if (/^\d{8}$/.test(raw)) parts = [raw.slice(0, 4), raw.slice(4, 6), raw.slice(6)];
    else return null;
  }
  const nums = [];
  for (const p of parts.slice(0, 3)) { if (!/^[+-]?\d+$/.test(p.trim())) return null; nums.push(Number(p.trim())); }
  const [a, b, c] = nums;
  let ms;
  if (a > 1900) {                                   // میلادی — باید معتبر باشد (مثل date(a, b, c))
    ms = Date.UTC(a, b - 1, c);
    const d = new Date(ms);
    if (d.getUTCFullYear() !== a || d.getUTCMonth() !== b - 1 || d.getUTCDate() !== c) return null;
  } else {                                          // شمسی
    ms = jalali_to_gregorian_ms(a, b, c);
  }
  return ms / 1000;
}

/** نگاشت نام ستون → کلید داخلی */
function detect_columns(header) {
  const cols = {};
  header.forEach((h, i) => {
    const nh = _norm(h);
    for (const key of Object.keys(ALIASES)) {
      if (key in cols) continue;
      if (ALIASES[key].some((n) => nh === _norm(n) || nh.includes(_norm(n)))) { cols[key] = i; break; }
    }
  });
  return cols;
}

/** تجزیهٔ CSV سبک پایتون (quotechar "، doublequote، فیلدهای چندخطی) */
function csvParse(text, delim) {
  const rows = []; let row = []; let field = ''; let i = 0; let inQ = false;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } inQ = false; i++; continue; }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === '') { inQ = true; i++; continue; }
    if (ch === delim) { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { if (text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += ch; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function _split_lines(text) {
  text = text.trim();
  if (!text) return [[], []];
  const first = text.split(/\r\n|\n|\r/)[0];
  const delim = first.includes('\t') ? '\t' : (first.includes(';') && (first.split(';').length - 1) > 2 ? ';' : ',');
  let rows = csvParse(text, delim).filter((r) => r.some((x) => String(x).trim() !== ''));
  return rows.length ? [rows[0], rows.slice(1)] : [[], []];
}

/** برمی‌گرداند: { candles: [[ts,o,h,l,c,v],...], stats } مرتب‌شده */
function parse_text(text) {
  let [header, rest] = _split_lines(text);
  if (!header.length) throw new Error('متنی برای خواندن پیدا نشد');
  let cols = detect_columns(header);
  const has_header = ('close' in cols) || ('date' in cols);

  let rows;
  if (!has_header) {
    // بدون سرستون: فرض ترتیب تاریخ, باز, بیشترین, کمترین, پایانی, حجم
    rows = [header, ...rest];
    cols = { date: 0, open: 1, high: 2, low: 3, close: 4, volume: 5 };
  } else {
    rows = rest;
  }

  const out = []; let bad = 0;
  for (const r of rows) {
    const g = (key) => { const i = cols[key]; if (i === undefined || i >= r.length) return null; return _clean_num(r[i]); };
    const ts = (('date' in cols) && cols.date < r.length) ? parse_date(r[cols.date]) : null;
    const c = g('close');
    if (ts === null || c === null) { bad++; continue; }
    let o = g('open'), h = g('high'), l = g('low');
    const v = g('volume') || 0.0;
    o = o === null ? c : o;
    h = h === null ? Math.max(c, o) : h;
    l = l === null ? Math.min(c, o) : l;
    out.push([Number(ts), Number(o), Number(h), Number(l), Number(c), Number(v)]);
  }

  // حذف تکراری‌ها و مرتب‌سازی
  const uniq = new Map();
  for (const r of out) uniq.set(r[0], r);
  let result = Array.from(uniq.values()).sort((a, b) => a[0] - b[0]);
  result = result.filter((r) => r[4] > 0);

  const stats = {
    rows: result.length, skipped: bad,
    columns: Object.fromEntries(Object.entries(cols).filter(([, i]) => i < header.length).map(([k, i]) => [k, header[i]])),
    first_date: result.length ? result[0][0] : null, last_date: result.length ? result[result.length - 1][0] : null,
    last_close: result.length ? result[result.length - 1][4] : null,
    min_close: result.length ? Math.min(...result.map((r) => r[4])) : null,
    max_close: result.length ? Math.max(...result.map((r) => r[4])) : null,
  };
  if (result.length < 30) {
    throw new Error(`فقط ${result.length} کندل معتبر خوانده شد؛ حداقل ۳۰ کندل لازم است. ستون‌ها باید شامل تاریخ و قیمت پایانی باشند.`);
  }
  return { candles: result, stats };
}

/** فشرده‌سازی کندل‌ها با حفظ اطلاعات (مثل چارت‌های بزرگ) */
function sample_candles(candles, max_points = 170) {
  const n = candles.length;
  if (n <= max_points) return candles.slice();
  candles = candles.slice().sort((a, b) => a[0] - b[0]);
  const size = n / max_points;
  const out = [];
  for (let k = 0; k < max_points; k++) {
    const lo = Math.trunc(k * size);
    const hi = Math.max(lo + 1, Math.trunc((k + 1) * size));
    const chunk = candles.slice(lo, hi).filter((c) => c[4] !== null && c[4] > 0);
    if (!chunk.length) continue;
    out.push([chunk[chunk.length - 1][0], chunk[0][1], Math.max(...chunk.map((x) => x[2])), Math.min(...chunk.map((x) => x[3])), chunk[chunk.length - 1][4], chunk.reduce((s, x) => s + x[5], 0)]);
  }
  return out;
}

/** تجمیع کندل‌ها به بازه بزرگ‌تر (مثلاً هفتگی) برای نمودارهای طولانی */
function resample_daily(candles, factor) {
  if (factor <= 1) return candles;
  const out = [];
  for (let i = 0; i < candles.length; i += factor) {
    const chunk = candles.slice(i, i + factor);
    if (!chunk.length) continue;
    out.push([chunk[chunk.length - 1][0], chunk[0][1], Math.max(...chunk.map((x) => x[2])), Math.min(...chunk.map((x) => x[3])), chunk[chunk.length - 1][4], chunk.reduce((s, x) => s + x[5], 0)]);
  }
  return out;
}

// ----------------------------------------------------------------------------
// همگام‌سازی خودکار فایل‌های CSV که در پوشه data/incoming قرار می‌گیرند
// نام فایل:  <نماد>.csv   یا   <market>__<نماد>.csv     (مثلاً: تاپیکو.csv)
// ----------------------------------------------------------------------------
function sync_incoming(base_dir, logger = null) {
  const log = (m) => { if (logger) logger(m); };
  const incoming = path.join(base_dir, 'data', 'incoming');
  const imported = path.join(base_dir, 'data', 'imported');
  const done = path.join(incoming, '_processed');
  ensureDir(incoming); ensureDir(imported); ensureDir(done);

  const results = [];
  const files = fs.readdirSync(incoming).sort();
  for (const fn of files) {
    const low = fn.toLowerCase();
    if (!(low.endsWith('.csv') || low.endsWith('.tsv')) || low.startsWith('readme') || low.startsWith('_') || low.startsWith('.')) continue;
    const stem = fn.slice(0, fn.lastIndexOf('.'));
    let market = 'tse';
    let symbol = stem;
    if (stem.includes('__')) { const [m, s] = stem.split('__'); market = m; symbol = s; }
    if (market !== 'tse' && market !== 'global') market = 'tse';
    const p = path.join(incoming, fn);
    try {
      const text = readText(p);
      const { candles, stats } = parse_text(text);
      // نماد را به نماد رسمی فهرست بازار نگاشت کن (tapico → تاپیکو) — مثل /api/import
      try { symbol = require('./data').resolve_symbol(market, symbol); } catch (e) { /* بدون data.js: همان نام */ }
      const payload = { symbol, market, rows: stats.rows, candles, first_date: stats.first_date, last_date: stats.last_date,
                        last_close: stats.last_close, columns: stats.columns, updated: Date.now() / 1000, via: 'incoming' };
      const safe = symbol.split('/').join('_').trim();
      writeJSON(path.join(imported, `${market}__${safe}.json`), payload);
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      fs.renameSync(p, path.join(done, `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${fn}`));
      results.push({ file: fn, symbol, rows: stats.rows, ok: true });
      log(`[incoming] ${symbol}: ${stats.rows} کندل به‌روزرسانی شد`);
    } catch (e) {
      results.push({ file: fn, symbol, ok: false, error: String(e.message || e) });
      log(`[incoming] ${fn}: خطا — ${e.message || e}`);
    }
  }
  return results;
}

module.exports = {
  ALIASES, faDigits, _clean_num, _norm, _jdn, jalali_to_gregorian_ms, parse_date, detect_columns, csvParse,
  _split_lines, parse_text, sample_candles, resample_daily, sync_incoming,
};
