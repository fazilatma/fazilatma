'use strict';
/*
 * اندیکاتورها، جریان پول (Smart Money Flow) و موتور امتیازدهی/تحلیل
 * پورت ۱:۱ از app/analytics.py — همه‌چیز با O(n) و حلقه‌های ساده محاسبه می‌شود (بدون NumPy).
 */
const { pyFixed, pyFixedComma, pySigned, pyRound, std, nanstd, nanmin, nanmax, percentile, clip, clipArr,
        linspace, interp, polyfitSlope, sum } = require('./py');

// ----------------------------------------------------------------------------
// ابزار برداری کوچک (معادل عملیات NumPy)
// ----------------------------------------------------------------------------
const diffPrepend = (x, x0) => { const o = new Array(x.length); if (!x.length) return o; o[0] = x[0] - x0; for (let i = 1; i < x.length; i++) o[i] = x[i] - x[i - 1]; return o; };
const cumsum = (x) => { const o = new Array(x.length); let s = 0; for (let i = 0; i < x.length; i++) { s += x[i]; o[i] = s; } return o; };

// ----------------------------------------------------------------------------
// اندیکاتورهای پایه
// ----------------------------------------------------------------------------
function ema(x, n) {
  const a = 2.0 / (n + 1.0);
  const out = new Array(x.length);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = a * x[i] + (1 - a) * out[i - 1];
  return out;
}

function rma(x, n) {
  const a = 1.0 / n;
  const out = new Array(x.length);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = a * x[i] + (1 - a) * out[i - 1];
  return out;
}

/** میانگین متحرک ساده — مقاوم به NaN (پنجره‌های حاوی NaN نادیده گرفته می‌شوند) */
function sma(x, n) {
  const len = x.length;
  const out = new Array(len).fill(NaN);
  if (len < 1 || n < 1) return out;
  const need = Math.max(1, Math.floor(n / 2));
  for (let i = 0; i < len; i++) {
    const lo = Math.max(0, i - n + 1);
    let s = 0, cnt = 0;
    for (let j = lo; j <= i; j++) { const v = x[j]; if (v === v) { s += v; cnt++; } }
    if (cnt >= need) out[i] = s / cnt;
  }
  return out;
}

function rolling_std(x, n) {
  const out = new Array(x.length).fill(NaN);
  for (let i = n - 1; i < x.length; i++) {
    const w = x.slice(i - n + 1, i + 1);
    const m = sum(w) / w.length;
    let s = 0; for (const v of w) { const d = v - m; s += d * d; }
    out[i] = Math.sqrt(s / w.length);
  }
  return out;
}

function rsi(close, n = 14) {
  const d = diffPrepend(close, close[0]);
  const up = rma(clipArr(d, 0, Infinity), n);
  const dn = rma(clipArr(d.map((v) => -v), 0, Infinity), n);
  const rs = up.map((u, i) => (dn[i] > 1e-12 ? u / dn[i] : 100.0));
  return rs.map((r) => 100 - 100 / (1 + r));
}

function stoch_rsi(close, n = 14, k = 3, d = 3) {
  const r = rsi(close, n);
  const len = r.length;
  const lo = new Array(len).fill(NaN), hi = new Array(len).fill(NaN);
  for (let i = n - 1; i < len; i++) {
    let mn = Infinity, mx = -Infinity;
    for (let j = i - n + 1; j <= i; j++) { if (r[j] < mn) mn = r[j]; if (r[j] > mx) mx = r[j]; }
    lo[i] = mn; hi[i] = mx;
  }
  const st = r.map((v, i) => ((hi[i] - lo[i]) > 1e-9 ? (v - lo[i]) / (hi[i] - lo[i]) * 100 : 50.0));
  for (let i = 0; i < n - 1 && i < len; i++) st[i] = NaN;
  const kk = sma(st, k);
  const dd = sma(kk, d);
  return [st, kk, dd];
}

function macd(close, fast = 12, slow = 26, sig = 9) {
  const ef = ema(close, fast), es = ema(close, slow);
  const line = ef.map((v, i) => v - es[i]);
  const signal = ema(line, sig);
  const hist = line.map((v, i) => v - signal[i]);
  return [line, signal, hist];
}

function atr(high, low, close, n = 14) {
  const pc = [close[0], ...close.slice(0, -1)];
  const tr = high.map((h, i) => Math.max(h - low[i], Math.max(Math.abs(h - pc[i]), Math.abs(low[i] - pc[i]))));
  return rma(tr, n);
}

function adx(high, low, close, n = 14) {
  const up = diffPrepend(high, high[0]);
  const dn = diffPrepend(low, low[0]).map((v) => -v);
  const pdm = up.map((u, i) => ((u > dn[i] && u > 0) ? u : 0.0));
  const ndm = dn.map((v, i) => ((v > up[i] && v > 0) ? v : 0.0));
  const a = atr(high, low, close, n);
  const pdi = rma(pdm, n).map((v, i) => 100 * v / Math.max(a[i], 1e-12));
  const ndi = rma(ndm, n).map((v, i) => 100 * v / Math.max(a[i], 1e-12));
  const dx = pdi.map((p, i) => 100 * Math.abs(p - ndi[i]) / Math.max(p + ndi[i], 1e-12));
  return [rma(dx, n), pdi, ndi];
}

function bollinger(close, n = 20, k = 2.0) {
  const m = sma(close, n);
  const s = rolling_std(close, n);
  return [m, m.map((v, i) => v + k * s[i]), m.map((v, i) => v - k * s[i])];
}

function obv(close, vol) {
  const d = diffPrepend(close, close[0]).map((v) => Math.sign(v));
  return cumsum(d.map((v, i) => v * vol[i]));
}

function mfi(high, low, close, vol, n = 14) {
  const tp = close.map((c, i) => (high[i] + low[i] + c) / 3);
  const rmf = tp.map((t, i) => t * vol[i]);
  const d = diffPrepend(tp, tp[0]);
  const pos = rma(d.map((v, i) => (v > 0 ? rmf[i] : 0.0)), n);
  const neg = rma(d.map((v, i) => (v < 0 ? rmf[i] : 0.0)), n);
  return pos.map((p, i) => 100 - 100 / (1 + (neg[i] > 1e-9 ? p / neg[i] : 1e9)));
}

function mfmSeries(high, low, close) {
  return close.map((c, i) => ((high[i] - low[i]) > 1e-12 ? ((c - low[i]) - (high[i] - c)) / (high[i] - low[i]) : 0.0));
}

function cmf(high, low, close, vol, n = 20) {
  const mfm = mfmSeries(high, low, close);
  const pv = sma(mfm.map((m, i) => m * vol[i]), n);
  const vv = sma(vol, n).map((v) => Math.max(v, 1e-12));
  return pv.map((p, i) => p / vv[i]);
}

function chaikin_osc(high, low, close, vol, fast = 3, slow = 10) {
  const mfm = mfmSeries(high, low, close);
  const adv = cumsum(mfm.map((m, i) => m * vol[i]));
  const ef = ema(adv, fast), es = ema(adv, slow);
  return ef.map((v, i) => v - es[i]);
}

function vwap_roll(high, low, close, vol, n = 20) {
  const tp = close.map((c, i) => (high[i] + low[i] + c) / 3);
  const pv = sma(tp.map((t, i) => t * vol[i]), n);
  const v = sma(vol, n);
  return pv.map((p, i) => (v[i] > 0 ? p / v[i] : tp[i]));
}

function smart_money_flow(high, low, close, vol, n = 20) {
  // «جریان پول هوشمند»: ترکیب فشار خرید/فروش درون‌روزی (CLV)، شیب OBV، همبستگی حجم با حرکت قیمت
  // و ناهمسویی حجم با افت قیمت (جذب/Accumulation). خروجی: آرایه‌ای بین -100 تا +100 برای هر کندل
  const clv = mfmSeries(high, low, close);
  const sv = sma(vol, n).map((v) => Math.max(v, 1e-12));
  const pressure = sma(clv.map((m, i) => m * vol[i]), n).map((p, i) => p / sv[i] * 100);
  const o = obv(close, vol);
  const obv_slope = new Array(close.length).fill(0);
  const x = Array.from({ length: n }, (_, i) => i);
  for (let i = n; i < close.length; i++) {
    const w = o.slice(i - n + 1, i + 1);
    obv_slope[i] = polyfitSlope(x, w) / Math.max(std(w), 1e-9) * 30;
  }
  const ch = chaikin_osc(high, low, close, vol);
  const ch_std = ch.length > 120 ? nanstd(ch.slice(-120)) : (nanstd(ch) || 1);
  const denom = Math.max(ch_std, 1e-9);
  const ch_n = ch.map((v) => v / denom * 25);
  const mf = mfi(high, low, close, vol);
  const raw = pressure.map((p, i) => 0.32 * p + 0.26 * clip(obv_slope[i], -40, 40) + 0.20 * clip(ch_n[i], -40, 40) + 0.22 * (mf[i] - 50) * 0.9);
  return [clipArr(raw, -100, 100), pressure, obv_slope, mf];
}

function volume_spike(vol, n = 20) {
  const v = sma(vol, n);
  return vol.map((x, i) => (v[i] > 0 ? x / v[i] : 1.0));
}

function relative_strength(close, bench_close, n = 60) {
  // قدرت نسبی در برابر شاخص: بازده سهم منهای شاخص
  return close.map((c, i) => {
    const r1 = c / (i < n ? close[0] : close[i - n]) - 1;
    const r2 = bench_close[i] / (i < n ? bench_close[0] : bench_close[i - n]) - 1;
    return r1 - r2;
  });
}

function hhll_structure(close, look = 30) {
  const out = new Array(close.length).fill(0);
  for (let i = look; i < close.length; i++) {
    const w = close.slice(i - look + 1, i + 1);
    const up = close[i] > Math.max(...w) * 0.999;
    out[i] = up ? 1 : (close[i] < Math.min(...w) * 1.001 ? 2 : 0);
  }
  return out;
}

// ----------------------------------------------------------------------------
// ساخت سری کامل اندیکاتورها
// ----------------------------------------------------------------------------
function build(candles, bench_candles) {
  const n = candles.length;
  const ts = new Array(n), o = new Array(n), h = new Array(n), l = new Array(n), c = new Array(n), v = new Array(n);
  for (let i = 0; i < n; i++) {
    ts[i] = Number(candles[i][0]); o[i] = Number(candles[i][1]); h[i] = Number(candles[i][2]);
    l[i] = Number(candles[i][3]); c[i] = Number(candles[i][4]); v[i] = Math.max(Number(candles[i][5]), 1.0);
  }
  let bc = bench_candles.map((r) => Number(r[4]));
  if (bc.length !== c.length) bc = interp(linspace(0, 1, c.length), linspace(0, 1, bc.length), bc);

  const r14 = rsi(c, 14);
  const r6 = rsi(c, 6);
  const [st, st_k, st_d] = stoch_rsi(c, 14, 3, 3);
  const [m_line, m_sig, m_hist] = macd(c);
  const e20 = ema(c, 20), e50 = ema(c, 50), e200 = ema(c, 200);
  const a14 = atr(h, l, c, 14);
  const [adx_v, pdi, ndi] = adx(h, l, c, 14);
  const [bb_m, bb_u, bb_l] = bollinger(c, 20, 2.0);
  const bb_width = bb_u.map((u, i) => (u - bb_l[i]) / Math.max(bb_m[i], 1e-9) * 100);
  const [smf, pressure, obv_slope, mf] = smart_money_flow(h, l, c, v, 20);
  const vs = volume_spike(v, 20);
  const cmf_v = cmf(h, l, c, v, 20);
  const vwap = vwap_roll(h, l, c, v, 20);
  const rs = relative_strength(c, bc, 60);
  const struct = hhll_structure(c, 30);

  // نوسان تاریخی و افراط در نزول
  const ret = c.map((x, i) => (x - (i ? c[i - 1] : c[0])) / Math.max(i ? c[i - 1] : c[0], 1e-9));

  return {
    ts, open: o, high: h, low: l, close: c, vol: v,
    rsi14: r14, rsi6: r6, stoch: st_k, stoch_d: st_d, stoch_raw: st,
    macd: m_line, macd_sig: m_sig, macd_hist: m_hist,
    ema20: e20, ema50: e50, ema200: e200,
    atr: a14, adx: adx_v, pdi, ndi,
    bb_mid: bb_m, bb_up: bb_u, bb_low: bb_l, bb_width: bb_width,
    flow: smf, pressure, obv_slope, mfi: mf,
    vol_spike: vs, cmf: cmf_v, vwap, rs, struct,
    ret, bench: bc,
  };
}

// ----------------------------------------------------------------------------
// امتیازدهی
// ----------------------------------------------------------------------------
const RECENT = 120;   // طول نمونه اخیر برای نرمال‌سازی رتبه‌ای

function _recent(S, key, i = -1, k = RECENT) {
  let a = S[key];
  a = (i >= 0 ? a.slice(0, i + 1) : a.slice(i + 1));
  a = a.slice(-k);
  return a.filter((x) => x === x);
}

function _rankscore(arr, v, invert = false) {
  // رتبه درصدی v در توزیع اخیر arr (۰..۱). مقاوم و بدون توزیع فرضی.
  arr = arr.filter((x) => x === x);
  if (arr.length < 20) return 0.5;
  let cnt = 0; for (const x of arr) if (x < v) cnt++;
  const r = cnt / arr.length;
  return invert ? 1.0 - r : r;
}

function _zscore(arr, v) {
  arr = arr.filter((x) => x === x);
  if (arr.length < 20) return 0.0;
  const s = std(arr);
  if (s < 1e-12) return 0.0;
  return (v - sum(arr) / arr.length) / s;
}

function _nz(x, d = 0.0) {
  const f = Number(x);
  return (Number.isNaN(f) || !Number.isFinite(f)) ? d : f;
}

function _norm(v, lo, hi) {
  // نرمال‌سازی به بازه 0..1 (hi می‌تواند کمتر از lo باشد = معکوس)
  if (hi === lo) return 0.5;
  const x = (v - lo) / (hi - lo);
  return Math.max(0.0, Math.min(1.0, x));
}

function fp(x) {
  // قالب‌بندی قیمت برای متن فارسی: بسته به بزرگی قیمت، ۰/۱/۲ رقم اعشار با جداکنندهٔ هزارگان
  x = Number(x);
  if (x >= 1000) return pyFixedComma(x, 0);
  if (x >= 10) return pyFixedComma(x, 1);
  return pyFixedComma(x, 2);
}

function idxFrom(arr, k) { return arr[arr.length + k]; }   // arr[k] با k منفی مثل پایتون

function analyze(S, regime_mult = 1.0) {
  // تحلیل کامل آخرین وضعیت + امتیاز ۰..۱۰۰ + سیگنال خرید/نگهداری/فروش
  const close = S.close[S.close.length - 1];
  const rsi_v = _nz(S.rsi14.at(-1), 50);
  const stoch_v = _nz(S.stoch.at(-1), 50);
  const macd_v = _nz(S.macd.at(-1));
  const msig_v = _nz(S.macd_sig.at(-1));
  const hist_v = _nz(S.macd_hist.at(-1));
  const hist_prev = _nz(S.macd_hist.length > 1 ? idxFrom(S.macd_hist, -2) : idxFrom(S.macd_hist, -1));
  const flow_v = _nz(S.flow.at(-1));
  const flow_prev = _nz(S.flow.length > 6 ? idxFrom(S.flow, -6) : S.flow[0]);
  const vol_sp = _nz(S.vol_spike.at(-1), 1);
  const adx_v = _nz(S.adx.at(-1), 20);
  const rs_v = _nz(S.rs.at(-1));
  const atr_v = _nz(S.atr.at(-1), close * 0.02);
  const adx_rising = _nz(S.adx.at(-1)) > _nz(S.adx.length > 6 ? idxFrom(S.adx, -6) : S.adx[0]);
  const bb_w = _nz(S.bb_width.at(-1), 3);
  const bb_w_pct = S.bb_width.length > 10 ? percentile(S.bb_width.slice(-120), 40) : 3;
  const ema20 = _nz(S.ema20.at(-1), close);
  const ema50 = _nz(S.ema50.at(-1), close);
  const ema200 = _nz(S.ema200.at(-1), close);
  const vwap = _nz(S.vwap.at(-1), close);
  const cmf_v = _nz(S.cmf.at(-1));

  // --- اشباع نزولی (منطق اصلی کاربر: هر سه اندیکاتور در کف مطلق) ---
  const macd_dist = (macd_v - msig_v) / Math.max(atr_v, 1e-9);
  const _m = S.macd.slice(-RECENT), _g = S.macd_sig.slice(-RECENT), _a = S.atr.slice(-RECENT);
  const macd_dist_ser = _m.map((m, i) => (m - _g[i]) / Math.max(_a[i], 1e-9));
  const rsi_ext = 1.0 - _rankscore(_recent(S, 'rsi14'), rsi_v);
  const stoch_ext = 1.0 - _rankscore(_recent(S, 'stoch'), stoch_v);
  const macd_ext = 1.0 - _rankscore(macd_dist_ser, macd_dist);
  const exhaustion = (rsi_ext * 0.32 + stoch_ext * 0.32 + macd_ext * 0.20 +
                      (_norm(rsi_v, 60, 15) * 0.08 + _norm(stoch_v, 55, 0) * 0.08)) * 100;

  const all_low = (rsi_v <= 32) && (stoch_v <= 25) && (macd_dist <= 0.05);
  const deep_low = (rsi_v <= 25) && (stoch_v <= 12);

  // --- برگشت / مومنتوم: «توقف ریزش + چرخش به بالا» ---
  const hist1 = _nz(idxFrom(S.macd_hist, -2));
  const hist2 = S.macd_hist.length > 2 ? _nz(idxFrom(S.macd_hist, -3)) : hist1;
  const hist_r2 = hist_v > hist1 && hist1 > hist2;
  const macd_up = hist_v > hist1;
  const macd_cross_up = hist_v > 0 && 0 >= hist1;
  const ema5 = _nz(ema(S.close, 5).at(-1), close);   // میانگین ۵ روزهٔ محلی
  const low = S.low; const nbar = low.length;
  const no_new_low = (nbar > 12 && nanmin(low.slice(-3)) > nanmin(low.slice(-12, -3)));
  const higher_low = (nbar > 7 && nanmin(low.slice(-3)) > nanmin(low.slice(-7, -2)));
  const st_prev = _nz(idxFrom(S.stoch, -2), stoch_v);
  const st_rising = stoch_v > st_prev && stoch_v < 50;
  const near_low = close < nanmax(S.high.slice(-60)) * 0.97;

  let reversal = 0.0;
  reversal += hist_r2 ? 28 : (macd_up ? 16 : 0);
  reversal += macd_cross_up ? 10 : 0;
  reversal += close > ema5 ? 18 : 0;
  reversal += no_new_low ? 12 : (higher_low ? 6 : 0);
  reversal += st_rising ? 14 : 0;
  reversal += close > _nz(S.open.at(-1)) ? 8 : 0;
  reversal += close > vwap ? 10 : 0;
  reversal += near_low ? 6 : 0;
  reversal = Math.min(100.0, reversal);
  // وزنه‌ی «تخلیه» به‌عنوان شرط تقویت، نه محرک اصلی
  const exhaustion_boost = 0.93 + 0.14 * (exhaustion / 100.0);

  // --- جریان پول هوشمند ---
  const flow_rank = _rankscore(_recent(S, 'flow'), flow_v);
  const flow_abs = _norm(_zscore(_recent(S, 'flow'), flow_v), -1.6, 1.6);
  const flow_score = (0.55 * flow_rank + 0.45 * flow_abs) * 100;
  const flow_rising = flow_v > flow_prev;
  const acc_signal = (flow_v > 0 && _nz(S.ret.at(-1)) < 0.004) || (flow_v > 20 && vol_sp > 1.3);
  const dist_signal = (flow_v < -20 && vol_sp > 1.5);

  // --- مومنتوم و روند ---
  let trend = 0.0;
  trend += close > ema20 ? 25 : 0;
  trend += ema20 > ema50 ? 20 : 0;
  trend += close > ema200 ? 15 : 0;
  trend += (adx_rising || close > ema50) ? 20 * _norm(adx_v, 12, 32) : 10 * _norm(adx_v, 12, 32);
  trend += 20 * _norm(rs_v, -0.12, 0.16);
  trend = Math.min(100.0, trend);

  // --- ورود پول/حجم ---
  let volume = 0.0;
  volume += 45 * _norm(vol_sp, 0.7, 2.6);
  volume += 30 * _norm(cmf_v, -0.08, 0.16);
  volume += 25 * _norm(_nz(S.mfi.at(-1), 50), 30, 70);
  volume = Math.min(100.0, volume);

  // --- ارزش و فشردگی نوسان (قبل از انفجار) ---
  const squeeze = 100 * _norm(bb_w, bb_w_pct * 2.2, bb_w_pct * 0.45);

  // ترکیب نهایی (کالیبره‌شده با backtest)
  const core = reversal;
  let score = (reversal * 0.62 + flow_score * 0.16 + trend * 0.11 + volume * 0.06 + squeeze * 0.05) * exhaustion_boost;

  // جریمه/پاداش
  if (dist_signal) score -= 14;
  if (acc_signal) score += 8;
  if (rsi_v > 78) score -= 18;
  if (flow_v < -30 && rsi_v > 60) score -= 10;
  if (all_low) score += 6;
  score = Math.max(0.0, Math.min(100.0, score));

  // سیگنال — آستانه‌ها با رژیم بازار سخت‌گیرتر/آسان‌تر می‌شوند
  const mult = Math.max(0.4, Math.min(1.15, Number(regime_mult || 1.0)));
  const thr_buy = 68 + (1.0 - mult) * 30;
  const thr_acc = 56 + (1.0 - mult) * 24;
  const thr_watch = 48 + (1.0 - mult) * 12;
  let action, action_fa;
  if (score >= thr_buy && reversal >= 65 && !dist_signal && flow_v > -12) { action = 'BUY'; action_fa = 'خرید'; }
  else if (score >= thr_acc && reversal >= 45 && flow_v > -8 && !dist_signal) { action = 'ACCUMULATE'; action_fa = 'خرید پله‌ای (آماده‌سازی)'; }
  else if (score >= thr_watch) { action = 'WATCH'; action_fa = 'زیر نظر (نزدیک به نقطه ورود)'; }
  else if (score >= 38) { action = 'HOLD'; action_fa = 'نگهداری'; }
  else if (rsi_v > 72 && flow_v < 0) { action = 'REDUCE'; action_fa = 'کاهش تدریجی'; }
  else { action = 'SELL'; action_fa = 'فروش'; }

  // --- سطوح معامله ---
  const recent_low = nanmin(S.low.slice(-20));
  const recent_high = nanmax(S.high.slice(-20));
  const lo_arr = S.low, hi_arr = S.high;
  const low60 = lo_arr.length >= 60 ? nanmin(lo_arr.slice(-60)) : recent_low;
  const high60 = hi_arr.length >= 60 ? nanmax(hi_arr.slice(-60)) : recent_high;
  const low120 = lo_arr.length >= 120 ? nanmin(lo_arr.slice(-120)) : low60;
  const high120 = hi_arr.length >= 120 ? nanmax(hi_arr.slice(-120)) : high60;
  const bb_lo_v = _nz(S.bb_low.at(-1), close - 2 * atr_v);
  const bb_up_v = _nz(S.bb_up.at(-1), close + 2 * atr_v);

  // حمایت = نزدیک‌ترین سطح معنادار «زیر» قیمت
  const sup_cands = [recent_low, low60, low120, bb_lo_v, ema20, ema50].filter((x) => x < close * 0.995);
  const support = sup_cands.length ? Math.max(...sup_cands) : recent_low;
  // مقاومت = نزدیک‌ترین سطح معنادار «بالای» قیمت
  const res_cands = [recent_high, high60, high120, bb_up_v, ema20, ema50].filter((x) => x > close * 1.005);
  const resistance = res_cands.length ? Math.min(...res_cands) : Math.max(recent_high, close + atr_v);

  const buy_lo = Math.max(recent_low, close - 0.85 * atr_v);
  let buy_hi = close + 0.12 * atr_v;
  if (buy_hi <= buy_lo) buy_hi = buy_lo * 1.008;
  // ریسک هر معامله بین ۱٫۲ تا ۲٫۲ برابر ATR — نقطه ابطال، پایین‌تر از کف اخیر
  const risk_atr = Math.min(2.2, Math.max(1.2, (close - recent_low) / Math.max(atr_v, 1e-9)));
  let stop = close - risk_atr * atr_v;
  const targets = [close + risk_atr * atr_v * 2.0, close + risk_atr * atr_v * 3.5, close + risk_atr * atr_v * 5.5];

  // --- بازهٔ صریح خرید ---
  let buy_range;
  if (action === 'BUY' || action === 'ACCUMULATE') {
    buy_range = [buy_lo, buy_hi];
  } else if (action === 'WATCH' || action === 'HOLD') {
    const br_hi = Math.min(Math.max(support + 0.25 * atr_v, close - 0.6 * atr_v), close - 0.05 * atr_v);
    const br_lo = Math.max(support - 0.15 * atr_v, close - 2.0 * atr_v);
    buy_range = [br_lo, br_hi <= br_lo ? br_lo * 1.01 : br_hi];
  } else {
    buy_range = null;
  }

  // --- نقطهٔ ورود، حد ضرر و سود/ریسک — همگی نسبت به «بازهٔ خرید» ---
  const entry = buy_range ? (buy_range[0] + buy_range[1]) / 2.0 : close;
  if (buy_range) stop = Math.min(stop, buy_range[0] - 0.5 * atr_v);
  const risk = Math.max(entry - stop, 1e-9);
  const rr = (targets[0] - entry) / risk;

  let buy_note;
  if (action === 'BUY' || action === 'ACCUMULATE') {
    buy_note = `در ${fp(buy_range[0])} تا ${fp(buy_range[1])} پله‌ای بخرید (۴۰٪ / ۳۰٪ / ۳۰٪) — ` +
               `از ${pyFixed((1 - buy_range[0] / close) * 100, 1)}٪ پایین‌تر تا ${pyFixed((buy_range[1] / close - 1) * 100, 1)}٪ بالاتر از قیمت فعلی. ` +
               `حد ضرر ${fp(stop)} (${pyFixed((1 - stop / entry) * 100, 1)}٪ زیر نقطهٔ ورود)؛ شکست آن یعنی تحلیل باطل است.`;
  } else if (action === 'WATCH' || action === 'HOLD') {
    buy_note = `الان در قیمت بازار نخرید؛ منتظر پولبک به ${fp(buy_range[0])}–${fp(buy_range[1])} بمانید ` +
               `(نزدیک حمایت ${fp(support)}). حد ضرر این ورود ${fp(stop)} (${pyFixed((1 - stop / entry) * 100, 1)}٪ زیر ورود). ` +
               `ورود جایگزین: شکست ${fp(resistance)} با حجم بیش از ۱٫۵ برابر میانگین.`;
  } else {
    buy_note = 'سیگنال خرید نیست؛ فعلاً وارد نشوید. ورود مجدد فقط پس از تخلیهٔ فروش، پایانه‌سازی و بازگشت جریان پول به مثبت.';
  }

  // --- بازهٔ صریح فروش ---
  let sell_range, sell_note, sell_ladder;
  if (action === 'REDUCE' || action === 'SELL') {
    const sr_lo = close - 0.1 * atr_v;
    let sr_hi = Math.min(close + 0.8 * atr_v, Math.max(resistance, close + 0.2 * atr_v));
    if (sr_hi <= sr_lo) sr_hi = sr_lo * 1.01;
    sell_range = [sr_lo, sr_hi];
    sell_note = `خروج پله‌ای از همین قیمت تا ${fp(sr_hi)} (تا مقاومت ${fp(resistance)}) و بستن کامل زیر ${fp(stop)}. ` +
                `منتظر سود بیشتر نمانید؛ سود/ریسک این وضعیت مناسب نیست.`;
    sell_ladder = [
      { price: pyRound(close, 2), pct: 50, label: 'همین حالا (نصف پوزیشن)' },
      { price: pyRound(sr_hi, 2), pct: 50, label: `تا مقاومت ${fp(sr_hi)}` },
    ];
  } else {
    sell_range = [targets[0], targets[1]];
    let res_hint = '';
    if (close * 1.01 < resistance) {
      if (resistance < sell_range[0]) {
        res_hint = ` ⚠️ مقاومت ساختاری ${fp(resistance)} قبل از هدف اول است؛ اگر با حجم شکست نشد، بخشی از سود را زیر همان بگیرید.`;
      } else if (resistance <= sell_range[1]) {
        res_hint = ` مقاومت ساختاری ${fp(resistance)} داخل بازهٔ فروش است — واکنش قیمت به آن را ببین.`;
      }
    }
    sell_note = `فروش پله‌ای: ۴۰٪ حدود ${fp(targets[0])}، ۳۵٪ حدود ${fp(targets[1])}، ` +
                `۲۵٪ باقی با حد ضرر متحرک تا ${fp(targets[2])}. ` +
                `بازهٔ اصلی خروج ${fp(sell_range[0])} تا ${fp(sell_range[1])} ` +
                `(${pySigned((sell_range[0] / close - 1) * 100, 1)}٪ تا ${pySigned((sell_range[1] / close - 1) * 100, 1)}٪ سود).` + res_hint;
    sell_ladder = [
      { price: pyRound(targets[0], 2), pct: 40, label: 'هدف ۱ — شروع فروش' },
      { price: pyRound(targets[1], 2), pct: 35, label: 'هدف ۲ — پایان بازهٔ اصلی' },
      { price: pyRound(targets[2], 2), pct: 25, label: 'هدف ۳ — حد ضرر متحرک' },
    ];
  }

  const reasons = [];
  if (deep_low) reasons.push('هر سه اندیکاتور در کف مطلق: آر‌اس‌آی و استوکاستیک در اشباع فروش شدید و MACD زیر سیگنال');
  else if (all_low) reasons.push('سه اندیکاتور هم‌زمان در ناحیه کم‌ریسک (RSI/Stoch RSI/MACD) قرار گرفته‌اند — الگوی پایه‌سازی');
  if (acc_signal) reasons.push('جریان پول مثبت است ولی قیمت هنوز حرکت نکرده — نشانه جذب و ورود پول هوشمند');
  if (macd_cross_up) reasons.push('کراس صعودی MACD (هیستوگرام از منفی به مثبت) — تایید شروع موج');
  else if (macd_up) reasons.push('هیستوگرام MACD در حال بهبود است (واگرایی مثبت مومنتوم)');
  if (flow_rising) reasons.push(`جریان پول هوشمند در حال افزایش است (شاخص جریان: ${pyFixed(flow_v, 0)})`);
  if (vol_sp > 1.6) reasons.push(`حجم معاملات ${pyFixed(vol_sp, 1)} برابر میانگین ۲۰ روزه — ورود پول واقعی`);
  if (squeeze > 60) reasons.push('فشردگی باندهای بولینگر — انرژی ذخیره‌شده برای حرکت انفجاری');
  if (rs_v > 0.03) reasons.push(`قدرت نسبی مثبت نسبت به شاخص (${pyFixed(rs_v * 100, 1)}% بهتر از بازار در ۶۰ روز)`);
  if (close > ema200) reasons.push('قیمت بالای میانگین ۲۰۰ روزه — روند بلندمدت صعودی');
  if (adx_v > 25 && _nz(S.pdi.at(-1)) > _nz(S.ndi.at(-1))) reasons.push(`ADX=${pyFixed(adx_v, 0)} با غلبه خریداران — روند صعودی تثبیت‌شده`);
  if (dist_signal) reasons.push('⚠️ توزیع/فروش سنگین توسط پول هوشمند با حجم بالا — احتیاط');
  if (rsi_v > 78) reasons.push('RSI در اشباع خرید — ریسک اصلاح کوتاه‌مدت');
  if (!reasons.length) reasons.push('سیگنال قوی مشاهده نمی‌شود؛ منتظر تایید جریان پول بمانید');

  const detail = {
    rsi: pyRound(rsi_v, 1), stoch_rsi: pyRound(stoch_v, 1), macd: pyRound(macd_v, 3),
    macd_signal: pyRound(msig_v, 3), macd_hist: pyRound(hist_v, 3),
    macd_hist_prev: pyRound(hist_prev, 3),
    flow: pyRound(flow_v, 1), flow_prev: pyRound(flow_prev, 1),
    adx: pyRound(adx_v, 1), vol_spike: pyRound(vol_sp, 2), cmf: pyRound(cmf_v, 3),
    mfi: pyRound(_nz(S.mfi.at(-1), 50), 1), rs: pyRound(rs_v * 100, 2),
    bb_width: pyRound(bb_w, 2), atr: pyRound(atr_v, 2),
    close: pyRound(close, 2),
    ema20: pyRound(ema20, 2), ema50: pyRound(ema50, 2), ema200: pyRound(ema200, 2),
    vwap: pyRound(vwap, 2),
    change_1d: pyRound(_nz(S.ret.at(-1)) * 100, 2),
  };
  const parts = { exhaustion: pyRound(exhaustion, 1), flow: pyRound(flow_score, 1),
                  reversal: pyRound(reversal, 1), trend: pyRound(trend, 1),
                  volume: pyRound(volume, 1), squeeze: pyRound(squeeze, 1),
                  core: pyRound(core, 1) };
  const trade = {
    buy_zone: [pyRound(buy_lo, 2), pyRound(buy_hi, 2)],
    stop: pyRound(stop, 2), targets: targets.map((x) => pyRound(x, 2)),
    rr: pyRound(rr, 2),
    position_note: ((action === 'BUY' || action === 'ACCUMULATE')
                    ? 'ورود پله‌ای: ۴۰٪ در ناحیه خرید، ۳۰٪ بعد از تایید حجم، ۳۰٪ بعد از شکست سقف ۲۰ روزه'
                    : 'تا فعال شدن سیگنال، فقط رصد کنید'),
    buy_range: buy_range ? buy_range.map((x) => pyRound(x, 2)) : null,
    sell_range: sell_range.map((x) => pyRound(x, 2)),
    sell_ladder,
    support: pyRound(support, 2), resistance: pyRound(resistance, 2),
    buy_note, sell_note,
    entry: pyRound(entry, 2),
    risk_pct: pyRound((1 - stop / close) * 100, 1),
    entry_risk_pct: pyRound((1 - stop / entry) * 100, 1),
    reward_pct: targets.map((x) => pyRound((x / close - 1) * 100, 1)),
    buy_pct: buy_range ? buy_range.map((x) => pyRound((x / close - 1) * 100, 1)) : null,
    sell_pct: sell_range.map((x) => pyRound((x / close - 1) * 100, 1)),
  };
  return {
    score: pyRound(score, 1), action, action_fa,
    all_low: !!all_low, deep_low: !!deep_low,
    regime_mult: pyRound(mult, 2), thresholds: { buy: pyRound(thr_buy, 1), acc: pyRound(thr_acc, 1) },
    flow: pyRound(flow_v, 1), flow_rising: !!flow_rising,
    acc_signal: !!acc_signal, dist_signal: !!dist_signal,
    exhaustion: pyRound(exhaustion, 1), reversal: pyRound(reversal, 1),
    trend: pyRound(trend, 1), volume_score: pyRound(volume, 1),
    squeeze: pyRound(squeeze, 1), parts, detail,
    trade, reasons,
    recent_high: pyRound(recent_high, 2), recent_low: pyRound(recent_low, 2),
  };
}

function signal_history(S, start = null, step = 1, max_bars = 420) {
  // تاریخچه سیگنال‌ها برای نمایش روی نمودار: برای هر کندل، تحلیل همان لحظه (بدون نگاه به آینده)
  const n = S.close.length;
  if (start === null) start = Math.max(60, n - max_bars);
  else start = Math.max(60, start);
  const out = [];
  const keys = Object.keys(S);
  for (let i = start; i < n; i += step) {
    const sub = {};
    for (const k of keys) sub[k] = S[k].slice(0, i + 1);
    let A;
    try { A = analyze(sub); } catch (e) { continue; }
    out.push({
      i, bar: i, ts: Math.trunc(S.ts[i]), price: pyRound(Number(S.close[i]), 2),
      action: A.action, score: A.score, all_low: A.all_low, flow: A.flow,
    });
  }
  return out;
}

function series_for_chart(S, limit = 180, agg = 'روزانه') {
  // سری‌های سبک برای نمودار سمت مرورگر
  const n = S.close.length;
  const from = (limit && limit > 0) ? Math.max(0, n - limit) : 0;
  const r = (a, d = 2) => { const o = []; for (let i = from; i < n; i++) { const x = a[i]; o.push((x === null || x === undefined || Number.isNaN(Number(x))) ? null : pyRound(Number(x), d)); } return o; };
  const dates = []; for (let i = from; i < n; i++) dates.push(Math.trunc(S.ts[i]) * 1000);
  return {
    agg,
    total_bars: n,
    bar_offset: Math.max(0, n - dates.length),
    dates,
    open: r(S.open), high: r(S.high), low: r(S.low), close: r(S.close), volume: r(S.vol, 0),
    ema20: r(S.ema20), ema50: r(S.ema50), ema200: r(S.ema200),
    vwap: r(S.vwap),
    rsi: r(S.rsi14, 2), rsi6: r(S.rsi6, 2),
    stoch: r(S.stoch, 2), stoch_d: r(S.stoch_d, 2),
    macd: r(S.macd, 3), macd_sig: r(S.macd_sig, 3), macd_hist: r(S.macd_hist, 3),
    flow: r(S.flow, 2), bb_up: r(S.bb_up), bb_low: r(S.bb_low),
    mfi: r(S.mfi, 2),
  };
}

function sparkline(candles, n = 90) {
  const c = candles.slice(-n).map((x) => Number(x[4]));
  if (!c.length) return [];
  const lo = Math.min(...c), hi = Math.max(...c);
  const rng = (hi - lo) || 1;
  return c.map((x) => pyRound((x - lo) / rng * 100, 1));
}

module.exports = {
  ema, rma, sma, rolling_std, rsi, stoch_rsi, macd, atr, adx, bollinger, obv, mfi, cmf, chaikin_osc,
  vwap_roll, smart_money_flow, volume_spike, relative_strength, hhll_structure,
  build, fp, analyze, signal_history, series_for_chart, sparkline, _nz, _norm, RECENT,
};
