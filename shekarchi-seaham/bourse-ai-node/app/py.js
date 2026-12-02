'use strict';
/*
 * لایهٔ سازگاری با پایتون/NumPy
 * هدف: خروجی Node.js «دقیقاً» همان اعداد و همان متن‌هایی را بدهد که نسخهٔ پایتون می‌داد.
 *  - round() پایتون: گرد کردن نیم‌به‌زوج (round-half-even) روی مقدار باینری دقیق
 *  - f"{x:.2f}" / f"{x:,.0f}" / f"{x:+.1f}": قالب‌بندی دقیقاً مثل format پایتون
 *  - str(float) پایتون: نمایش کوتاهِ بازگشت‌پذیر (۵٫۰ → "5.0")
 *  - آمار پایهٔ NumPy: mean/std (جامعه)، median، percentile خطی، interp، polyfit درجه ۱، corrcoef
 */
const fs = require('fs');

const FRAC_MASK = (1n << 52n) - 1n;
const HIDDEN = 1n << 52n;
const POW5 = [1n];
for (let i = 1; i <= 40; i++) POW5.push(POW5[i - 1] * 5n);

const _dv = new DataView(new ArrayBuffer(8));

/** تجزیهٔ ax > 0 به M × 2^E با M فرد (دقیق) */
function decompose(ax) {
  _dv.setFloat64(0, ax);
  const bits = _dv.getBigUint64(0);
  const expBits = Number((bits >> 52n) & 0x7FFn);
  let M, E;
  if (expBits === 0) { M = bits & FRAC_MASK; E = -1074; }
  else { M = (bits & FRAC_MASK) | HIDDEN; E = expBits - 1075; }
  if (M === 0n) return [0n, 0];
  while ((M & 1n) === 0n) { M >>= 1n; E += 1; }
  return [M, E];
}

/**
 * اگر ax × 10^d دقیقاً برابر k + 0.5 باشد (tie)، مقدار گردشدهٔ نیم‌به‌زوج را به‌صورت BigInt
 * برمی‌گرداند؛ در غیر این صورت null. شرط tie: ax = M × 2^E با M فرد و E + d + 1 === 0
 */
function tieScaled(ax, d) {
  const [M, E] = decompose(ax);
  if (M === 0n) return null;
  if (E + d + 1 !== 0) return null;
  const k = (M * POW5[d] - 1n) / 2n;
  return (k % 2n === 0n) ? k : k + 1n;
}

/** معادل format(x, f'.{d}f') پایتون (گرد کردن صحیح + نیم‌به‌زوج) */
function pyFixed(x, d = 0) {
  x = Number(x);
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  const neg = x < 0 || Object.is(x, -0);
  const ax = Math.abs(x);
  let s;
  const t = tieScaled(ax, d);
  if (t !== null) {
    s = t.toString();
    if (d > 0) {
      s = s.padStart(d + 1, '0');
      s = s.slice(0, -d) + '.' + s.slice(-d);
    }
  } else {
    s = ax.toFixed(d);
  }
  return (neg ? '-' : '') + s;
}

function withCommas(s) {
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  const [ip, fp] = s.split('.');
  const grouped = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + grouped + (fp !== undefined ? '.' + fp : '');
}

/** معادل f"{x:,.0f}" پایتون (با جداکنندهٔ هزارگان) */
function pyFixedComma(x, d = 0) { return withCommas(pyFixed(x, d)); }

/** معادل f"{x:+.1f}" پایتون (علامت همیشه) */
function pySigned(x, d = 0) { const s = pyFixed(x, d); return s.startsWith('-') ? s : '+' + s; }

/** معادل round(x, d) پایتون برای اعداد اعشاری */
function pyRound(x, d = 0) {
  if (typeof x !== 'number') return x;
  if (!Number.isFinite(x)) return x;
  if (d === 0 && Number.isInteger(x)) return x;
  return Number(pyFixed(x, d));
}

/** معادل int(x) پایتون برای float (بریدن اعشار) */
function pyInt(x) { return Math.trunc(x); }

/** معادل str()/repr() پایتون برای float: مقدار صحیح → "5.0" */
function pyStr(v) {
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'nan';
    if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
    if (Number.isInteger(v) && Math.abs(v) < 1e16) return (Object.is(v, -0) ? '-' : '') + v.toFixed(1);
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v === null || v === undefined) return 'None';
  return String(v);
}

/** باقی‌مانده به سبک پایتون (علامت از مقسوم‌علیه) */
function pymod(a, b) { return a - b * Math.floor(a / b); }

/** معادل s.strip(chars) پایتون */
function stripChars(s, chars) {
  const set = new Set(Array.from(chars));
  const arr = Array.from(s);
  let a = 0, b = arr.length;
  while (a < b && set.has(arr[a])) a++;
  while (b > a && set.has(arr[b - 1])) b--;
  return arr.slice(a, b).join('');
}

// ----------------------------------------------------------------------------
// فایل/JSON
// ----------------------------------------------------------------------------
function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); return p; }
function exists(p) { try { fs.statSync(p); return true; } catch (e) { return false; } }
function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function readJSON(p) { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); }
function readText(p) { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); }
function writeJSON(p, obj, indent) {
  ensureDir(require('path').dirname(p));
  fs.writeFileSync(p, JSON.stringify(obj, null, indent === undefined ? 0 : indent), 'utf8');
}
/** نوشتن اتمیک (مثل الگوی tmp + os.replace در نسخهٔ پایتون) */
function writeJSONAtomic(p, obj) {
  ensureDir(require('path').dirname(p));
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
  fs.renameSync(tmp, p);
}
/** حذف فایل در صورت وجود */
function removeFile(p) { try { fs.unlinkSync(p); } catch (e) { /* مثل FileNotFoundError: نادیده */ } }

// ----------------------------------------------------------------------------
// آمار پایه (معادل توابع NumPy)
// ----------------------------------------------------------------------------
function isNum(v) { return typeof v === 'number' && !Number.isNaN(v); }
function nanToNull(v) { return (typeof v === 'number' && !Number.isFinite(v)) ? null : v; }

function sum(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }
function mean(a) { return a.length ? sum(a) / a.length : NaN; }
/** np.std — انحراف معیار جامعه (ddof=0) */
function std(a) {
  const n = a.length; if (!n) return NaN;
  const m = sum(a) / n; let s = 0;
  for (let i = 0; i < n; i++) { const d = a[i] - m; s += d * d; }
  return Math.sqrt(s / n);
}
function filterNaN(a) { const o = []; for (let i = 0; i < a.length; i++) if (isNum(a[i])) o.push(a[i]); return o; }
function nanmean(a) { return mean(filterNaN(a)); }
function nanstd(a) { return std(filterNaN(a)); }
function nanmin(a) { const f = filterNaN(a); return f.length ? Math.min(...f) : NaN; }
function nanmax(a) { const f = filterNaN(a); return f.length ? Math.max(...f) : NaN; }
function min(a) { return a.length ? Math.min(...a) : NaN; }
function max(a) { return a.length ? Math.max(...a) : NaN; }

/** np.median */
function median(a) {
  if (!a.length) return NaN;
  const s = Array.from(a).sort((x, y) => x - y);
  const h = s.length >> 1;
  return (s.length % 2) ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** np.percentile / np.nanpercentile با روش پیش‌فرض «خطی» */
function percentile(a, q) {
  const x = filterNaN(a);
  if (!x.length) return NaN;
  x.sort((p, r) => p - r);
  const vi = (x.length - 1) * q / 100;
  const lo = Math.floor(vi), hi = Math.ceil(vi);
  const t = vi - lo;
  const A = x[lo], B = x[hi];
  if (t >= 0.5) return B - (B - A) * (1 - t);
  return A + (B - A) * t;
}

function clip(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function clipArr(a, lo, hi) { return a.map((x) => clip(x, lo, hi)); }

/** np.linspace(start, stop, num) */
function linspace(start, stop, num) {
  if (num === 1) return [start];
  const step = (stop - start) / (num - 1);
  const y = new Array(num);
  for (let i = 0; i < num; i++) y[i] = i * step + start;
  y[num - 1] = stop;
  return y;
}

/** np.interp(x, xp, fp) — xp صعودی */
function interp(x, xp, fp) {
  const n = xp.length;
  const out = new Array(x.length);
  for (let k = 0; k < x.length; k++) {
    const v = x[k];
    if (Number.isNaN(v)) { out[k] = NaN; continue; }
    if (v <= xp[0]) { out[k] = fp[0]; continue; }
    if (v >= xp[n - 1]) { out[k] = fp[n - 1]; continue; }
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xp[mid] <= v) lo = mid; else hi = mid; }
    const slope = (fp[hi] - fp[lo]) / (xp[hi] - xp[lo]);
    let r = slope * (v - xp[lo]) + fp[lo];
    if (slope && ((slope < 0 && r < fp[hi]) || (slope > 0 && r > fp[hi]))) r = fp[hi];
    out[k] = r;
  }
  return out;
}

/** شیب خط رگرسیون (np.polyfit(x, y, 1)[0]) */
function polyfitSlope(x, y) {
  const n = x.length;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
  const mx = sx / n, my = sy / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx; num += dx * (y[i] - my); den += dx * dx; }
  return den ? num / den : 0;
}

/** np.corrcoef(a, b)[0, 1] — همبستگی پیرسون */
function corrcoef(a, b) {
  const n = a.length; if (n < 2) return NaN;
  const ma = mean(a), mb = mean(b);
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  return sab / Math.sqrt(saa * sbb);
}

/** مرتب‌سازی پایدار (مثل sorted پایتون) با کلید */
function sortedBy(arr, keyFn, reverse = false) {
  const idx = arr.map((v, i) => [v, i]);
  idx.sort((p, r) => {
    const a = keyFn(p[0]), b = keyFn(r[0]);
    if (a < b) return -1; if (a > b) return 1; return p[1] - r[1];
  });
  const out = idx.map((p) => p[0]);
  return reverse ? out.reverse() : out;
}

/** datetime.fromtimestamp(ts).isoformat(timespec='seconds') پایتون — به وقت محلی، بدون offset */
function isoLocal(ts) {
  const d = new Date(ts * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** تبدیل مختصات UTC → timestamp ثانیه */
function utcTimestamp(y, m, d, hh = 0, mm = 0, ss = 0) {
  return Date.UTC(y, m - 1, d, hh, mm, ss) / 1000;
}

/** strftime('%Y%m%d_%H%M%S') به وقت محلی */
function stampLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

module.exports = {
  decompose, tieScaled, pyFixed, pyFixedComma, pySigned, pyRound, pyInt, pyStr, pymod, stripChars,
  ensureDir, exists, isFile, readJSON, readText, writeJSON, writeJSONAtomic, removeFile,
  isNum, nanToNull, sum, mean, std, nanmean, nanstd, nanmin, nanmax, min, max, median, percentile,
  clip, clipArr, linspace, interp, polyfitSlope, corrcoef, sortedBy, isoLocal, utcTimestamp, stampLocal,
};
