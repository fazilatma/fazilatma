'use strict';
/*
 * لایه هوش/استنتاج — پورت ۱:۱ از app/ai.py
 * - تشخیص رژیم بازار (صعودی / نزولی / رِنج) از شاخص
 * - سابقه آماری الگو: هر بار که «هر سه اندیکاتور در کف» بوده‌اند، قیمت در ۱۰/۲۰/۴۰ روز بعد چه کرده؟
 * - تولید توضیح فارسی، ریسک‌ها، و نقشه معاملاتی
 */
const { pyFixed, pyFixedComma, pySigned, pyRound, pyStr, stripChars, mean, median, max, min } = require('./py');

function _f(x, d = 0.0) {
  const v = Number(x);
  return (Number.isNaN(v) || !Number.isFinite(v)) ? d : v;
}

/** قالب قیمت برای متن فارسی (۰/۱/۲ رقم اعشار بسته به بزرگی عدد، با جداکنندهٔ هزارگان) */
function _fp(x) {
  x = _f(x);
  if (x >= 1000) return pyFixedComma(x, 0);
  if (x >= 10) return pyFixedComma(x, 1);
  return pyFixedComma(x, 2);
}

/** خروجی JSON-پسند: مقادیر غیرمتناهی → null (معادل تبدیل تایپ‌های numpy در نسخهٔ پایتون) */
function clean(o) {
  if (Array.isArray(o)) return o.map(clean);
  if (o && typeof o === 'object') { const r = {}; for (const k of Object.keys(o)) r[k] = clean(o[k]); return r; }
  if (typeof o === 'number' && !Number.isFinite(o)) return null;
  return o;
}

function market_regime(S) {
  const c = S.close;
  const e50 = S.ema50[S.ema50.length - 1], e200 = S.ema200[S.ema200.length - 1];
  const adx_v = _f(S.adx[S.adx.length - 1], 20);
  const ret20 = c.length > 21 ? _f(c[c.length - 1] / c[c.length - 21] - 1) : 0;
  const ret60 = c.length > 61 ? _f(c[c.length - 1] / c[c.length - 61] - 1) : 0;
  const above = c[c.length - 1] > e50;
  const long_above = c[c.length - 1] > e200;
  let label, fa, risk;
  if (above && long_above && ret60 > 0.02) { label = 'bull'; fa = 'صعودی'; risk = 1.0; }
  else if ((!above) && (!long_above) && ret60 < -0.02) { label = 'bear'; fa = 'نزولی'; risk = 0.55; }
  else { label = 'range'; fa = 'خنثی / رِنج'; risk = 0.8; }
  const NOTE = {
    bull: 'شاخص بالای میانگین‌های ۵۰ و ۲۰۰ روزه است؛ خرید در اصلاح‌ها شانس بیشتری دارد.',
    bear: 'شاخص زیر میانگین‌های کلیدی است؛ سیگنال‌های خرید ضعیف‌تر عمل می‌کنند، حجم را کم کنید.',
    range: 'بازار بی‌جهت است؛ بهترین کار خرید در کف کانال و فروش در سقف کانال است.',
  };
  return { label, label_fa: fa, adx: pyRound(adx_v, 1),
           ret20: pyRound(ret20 * 100, 2), ret60: pyRound(ret60 * 100, 2),
           risk_multiplier: risk, note: NOTE[label] };
}

function pattern_history(S, horizon = [10, 20, 40], lookback = 520) {
  // پیدا کردن نقطه‌های تاریخی مشابه وضعیت فعلی و محاسبه بازده بعدی.
  // معیار تشابه: RSI پایین + Stoch RSI پایین + MACD زیر سیگنال + جریان پول نه‌منفی.
  const c = S.close, rsi_v = S.rsi14, st_v = S.stoch, hist = S.macd_hist, flow = S.flow;
  const atr_v = S.atr.map((a) => Math.max(a, 1e-9));
  const n = c.length;
  const start = Math.max(60, n - lookback);
  const maxH = Math.max(...horizon);
  const idx = [];
  for (let i = start; i < n - maxH; i++) {
    const macd_n = _f(hist[i]) / _f(atr_v[i], 1.0);
    if (_f(rsi_v[i], 50) <= 37 && _f(st_v[i], 50) <= 32 && macd_n <= 0.12 && _f(flow[i]) > -15) idx.push(i);
  }
  // حذف نمونه‌های چسبیده به هم (حداقل ۱۰ کندل فاصله)
  const uniq = [];
  for (const i of idx) if (!uniq.length || i - uniq[uniq.length - 1] > 10) uniq.push(i);
  const out = { count: uniq.length, horizons: {} };
  for (const h of horizon) {
    const rets = [];
    for (const i of uniq) if (i + h < n) rets.push(_f(c[i + h] / c[i] - 1) * 100);
    if (!rets.length) { out.horizons[String(h)] = { n: 0 }; continue; }
    const wins = rets.filter((r) => r > 0).length;
    out.horizons[String(h)] = {
      n: rets.length, avg: pyRound(mean(rets), 2), median: pyRound(median(rets), 2),
      win_rate: pyRound(wins / rets.length * 100, 1), best: pyRound(max(rets), 2), worst: pyRound(min(rets), 2),
    };
  }
  return out;
}

function explain(symbol, meta, A, S, regime, hist_stats) {
  // تولید روایت فارسی: چه خبر است، چرا، ریسک، نقشه راه
  const d = A.detail;
  const name = stripChars(`${symbol} — ${meta.name || ''}`, ' —');
  const score = A.score;
  const price = d.close;

  const big = [];
  if (A.deep_low) {
    big.push(`**${name}** دقیقاً در همان الگویی است که دنبالش هستید: هر سه اندیکاتور (RSI=${pyStr(d.rsi)}، StochRSI=${pyStr(d.stoch_rsi)}، MACD=${pyStr(d.macd_hist)}) در کف خود قرار دارند.`);
  } else if (A.all_low) {
    big.push(`**${name}** در ناحیه اشباع فروش قرار گرفته؛ RSI=${pyStr(d.rsi)} و StochRSI=${pyStr(d.stoch_rsi)} پایین‌اند و MACD زیر خط سیگنال است — یعنی فشار فروش تخلیه شده است.`);
  } else {
    big.push(`**${name}** فعلاً در ناحیه کف اندیکاتوری نیست؛ RSI=${pyStr(d.rsi)}، StochRSI=${pyStr(d.stoch_rsi)} و هیستوگرام MACD=${pyStr(d.macd_hist)}.`);
  }

  const flow_txt = `جریان پول هوشمند روی ${pyFixed(d.flow, 0)} از ۱۰۰ است و ` +
                   (A.flow_rising ? 'در حال تقویت است' : 'در حال تضعیف است') +
                   (A.acc_signal ? '، و نشانه جذب (ورود پول بدون رشد قیمت) دیده می‌شود؛ همین حالت معمولاً قبل از حرکت اصلی رخ می‌دهد.' : '.');
  big.push(flow_txt);

  if (A.dist_signal) {
    big.push('⚠️ نکته هشدار: حجم بالا همراه با جریان پول منفی است؛ این ترکیب اغلب «توزیع» (فروش پول هوشمند در قیمت بالا) است.');
  }

  // سابقه آماری
  const h20 = hist_stats.horizons['20'] || {};
  if (hist_stats.count >= 3 && (h20.n || 0) >= 3) {
    big.push(`در ${hist_stats.count} نقطه مشابه در تاریخ همین سهم، میانگین بازده ۲۰ روز بعد ${pySigned(h20.avg, 1)}٪ و نرخ برد ${pyFixed(h20.win_rate, 0)}٪ بوده است (بازه: ${pySigned(h20.worst, 1)}٪ تا ${pySigned(h20.best, 1)}٪). این آمار تضمین نیست، اما تصویر احتمالی می‌دهد.`);
  } else if (hist_stats.count < 3) {
    big.push('سابقه آماری کافی برای این الگو در این سهم وجود ندارد؛ تصمیم را به تایید حجم و بازار بسپارید.');
  }

  // نقشه معاملاتی
  const t = A.trade;
  const br = t.buy_range, sr = t.sell_range || t.targets.slice(0, 2);
  const br_txt = br ? `${_fp(br[0])} تا ${_fp(br[1])}` : '—';
  const plan = {
    buy_zone: t.buy_zone, stop: t.stop, targets: t.targets, rr: t.rr,
    buy_range: br, sell_range: sr,
  };
  if (A.action === 'BUY' || A.action === 'ACCUMULATE') {
    plan.text = `بازه خرید: ${br_txt} (پله‌ای وارد شوید). ` +
                `بازه فروش: ${_fp(sr[0])} تا ${_fp(sr[1])} — ۴۰٪ در هدف اول، ۳۵٪ در هدف دوم، ` +
                `۲۵٪ باقی با حد ضرر متحرک تا ${_fp(t.targets[2])}. ` +
                `حد ضرر: ${_fp(t.stop)} (${pyFixed(t.entry_risk_pct !== undefined ? t.entry_risk_pct : Math.abs(1 - t.stop / price) * 100, 1)}٪ زیر نقطهٔ ورود). ` +
                `سود/ریسک هدف اول از نقطهٔ ورود ≈ ${pyFixed(t.rr, 1)}. ` +
                `مدیریت: بعد از هدف اول، حد ضرر را به نقطه سربه‌سر منتقل کنید.`;
  } else if (A.action === 'WATCH') {
    plan.text = `هنوز وارد نشوید، اما آماده باشید: بازه خرید فقط در پولبک به ${br_txt} (نزدیک حمایت ${_fp(t.support !== undefined ? t.support : 0)})، یا ورود در شکست سقف ${_fp(A.recent_high)} با حجم بیش از ۱.۵ برابر میانگین. بازه فروش پس از ورود: ${_fp(sr[0])} تا ${_fp(sr[1])}. حد ضرر زیر ${_fp(t.stop)}.`;
  } else if (A.action === 'HOLD') {
    plan.text = `پوزیشن موجود را نگه دارید: حد ضرر متحرک زیر ${_fp(t.stop)} و بازه فروش پله‌ای ${_fp(sr[0])} تا ${_fp(sr[1])} (۲۵٪ باقی با حد ضرر متحرک تا ${_fp(t.targets[2])}). افزودن به پوزیشن فقط در پولبک به ${br_txt}. اگر قیمت زیر میانگین ۲۰ روزه (${_fp(d.ema20)}) تثبیت شد، در کاهش پوزیشن جدی باشید.`;
  } else {
    plan.text = `سیگنال خروج: فروش پله‌ای در بازه ${_fp(sr[0])} تا ${_fp(sr[1])} و بستن کامل زیر ${_fp(t.stop)}. الان نخرید. ورود مجدد فقط پس از پایه‌سازی و بازگشت جریان پول به مثبت.`;
  }

  const risks = [];
  if (d.rsi < 30 && A.reversal < 35) risks.push('اندیکاتورها در کف هستند اما «تایید بازگشت» هنوز نیامده؛ کف می‌تواند پایین‌تر برود (چاقو در حال سقوط).');
  if (regime.label === 'bear') risks.push('رژیم بازار نزولی است؛ در چنین بازاری حتی سیگنال‌های خوب هم ممکن است چند هفته عقب بیفتند.');
  if (d.vol_spike < 0.8) risks.push('حجم زیر میانگین است؛ بدون ورود حجم، حرکت پایدار شکل نمی‌گیرد.');
  if (d.rsi > 70) risks.push('RSI در اشباع خرید است؛ ریسک اصلاح کوتاه‌مدت بالاست.');
  if (regime.label === 'range') risks.push('بازار در فاز رِنج است؛ سودها را سریع‌تر ذخیره کنید و در سقف‌ها بفروشید.');
  if (!risks.length) risks.push('ریسک اصلی، تایید نشدن سیگنال با حجم است؛ با حد ضرر مشخص وارد شوید.');

  return {
    headline: _headline(A, regime, meta, symbol),
    paragraphs: big,
    plan,
    risks,
    regime,
    history: hist_stats,
    disclaimer: 'این ابزار تحلیل کمی است، نه توصیه سرمایه‌گذاری. تصمیم نهایی و ریسک آن با شماست.',
  };
}

function _headline(A, regime, meta, symbol) {
  const a = A.action;
  if (a === 'BUY') return `آماده خرید — الگوی تخلیه کامل و شروع بازگشت در ${symbol}`;
  if (a === 'ACCUMULATE') return `پایهُ‌سازی با ورود پول — خرید پله‌ای در ${symbol}`;
  if (a === 'WATCH') return `نزدیک نقطه ورود — ${symbol} را زیر نظر بگیرید`;
  if (a === 'HOLD') return `نگهداری — ${symbol} در وضعیت میانه`;
  if (a === 'REDUCE') return `کاهش تدریجی — ${symbol} به سقف اشباع نزدیک است`;
  return `احتیاط/فروش — ${symbol} سیگنال مثبت ندارد`;
}

function portfolio_plan(items, capital = null) {
  // تخصیص وزن پیشنهادی بر اساس امتیاز و ریسک
  let active = items.filter((x) => x.action === 'BUY' || x.action === 'ACCUMULATE');
  let mode;
  if (!active.length) {
    active = items.slice().sort((a, b) => b.score - a.score).slice(0, 3);
    mode = 'پیش‌نویس (سیگنال قوی نبود، سه گزینه برتر)';
  } else {
    mode = 'بر اساس سیگنال‌های فعال';
  }
  const raw = active.map((x) => Math.max(1.0, (x.score - 40) * ((x.action === 'BUY' || x.action === 'ACCUMULATE') ? 1.0 : 0.5)));
  const tot = sum(raw) || 1;
  const rows = active.map((x, i) => {
    const weight = Math.min(0.35, raw[i] / tot * 0.9);
    return {
      symbol: x.symbol, name: x.name || '', score: x.score,
      action: x.action_fa, weight: pyRound(weight * 100, 1),
      amount: capital ? pyRound(capital * weight, 0) : null,
      buy_zone: x.buy_zone !== undefined ? x.buy_zone : null, stop: x.stop !== undefined ? x.stop : null,
    };
  });
  return { mode, rows,
           cash_reserve: Math.max(0.0, pyRound(100 - sum(rows.map((r) => r.weight)), 1)),
           note: 'هیچ پوزیشنی بیشتر از ۳۵٪ سرمایه نباشد؛ حد ضرر همه پوزیشن‌ها را ثبت کنید.' };
}

function sum(a) { let s = 0; for (const v of a) s += v; return s; }

function apply_history_bias(A, hist) {
  // تعدیل امتیاز با سابقه آماری همان سهم
  const h = (hist.horizons || {})['20'] || {};
  const n = h.n || 0, win = h.win_rate;
  if (n < 5 || win === null || win === undefined) { A.history_bias = 0.0; return A; }
  let bias;
  if (win >= 65) bias = 4;
  else if (win >= 55) bias = 2;
  else if (win < 35) bias = -10;
  else if (win < 45) bias = -5;
  else bias = 0;
  A.history_bias = Number(bias);
  A.score_history_raw = A.score;
  A.score = pyRound(Math.max(0.0, Math.min(100.0, A.score + bias)), 1);
  // تنزل سیگنال در صورت سابقه ضعیف
  if (bias <= -5) {
    const order = ['BUY', 'ACCUMULATE', 'WATCH', 'HOLD', 'REDUCE', 'SELL'];
    const fa = { BUY: 'خرید', ACCUMULATE: 'خرید پله‌ای (آماده‌سازی)', WATCH: 'زیر نظر (نزدیک به نقطه ورود)', HOLD: 'نگهداری', REDUCE: 'کاهش تدریجی', SELL: 'فروش' };
    if (order.includes(A.action)) {
      const i = Math.min(order.length - 1, order.indexOf(A.action) + 1);
      A.action = order[i];
      A.action_fa = fa[order[i]];
      A.reasons.unshift(`در تاریخ همین سهم، این الگو ${n} بار رخ داده و فقط ${pyFixed(win, 0)}٪ مواقع بازده مثبت داشته — به همین دلیل سیگنال یک پله محافظه‌کارانه‌تر شد.`);
    }
  }
  return A;
}

module.exports = { _f, _fp, clean, market_regime, pattern_history, explain, _headline, portfolio_plan, apply_history_bias };
