'use strict';
/*
 * موتور داده — بازار تهران و بازارهای جهانی (پورت ۱:۱ از app/data.py)
 * - تلاش برای داده زنده (TSETMC / Yahoo Finance) با تایم‌اوت کوتاه
 * - در صورت نبود دسترسی، دادهٔ شبیه‌سازی‌شده (در نسخهٔ پایتون با NumPy PCG64 ساخته و در data/cache ذخیره شده؛
 *   Node همان فایل‌های کش را می‌خواند → اعداد یکسان. فقط اگر کش نباشد، سری شبیه‌سازی خودش را می‌سازد.)
 * - کش روی دیسک + به‌روزرسانی هنگام ورود به برنامه
 */
const fs = require('fs');
const path = require('path');
const { ensureDir, exists, readJSON, writeJSON, writeJSONAtomic, isoLocal, pyRound } = require('./py');
const { httpGetJSON, TimeoutError } = require('./http');

const BASE = path.join(__dirname, '..');
const CACHE = path.join(BASE, 'data', 'cache');
const IMPORT_DIR = path.join(BASE, 'data', 'imported');
ensureDir(CACHE);
ensureDir(IMPORT_DIR);

const CACHE_TTL = 15 * 60;          // ثانیه — بعد از این مدت، داده «کهنه» است
const LIVE_TIMEOUT = 5;
const _PREFLIGHT_TIMEOUT = 4;
const BARS = 780;                   // تعداد کندل تاریخی (حدود ۳ سال)

// ----------------------------------------------------------------------------
// فهرست نمادها
// ----------------------------------------------------------------------------
const TSE = [
  ['فولاد', 'فولاد مبارکه', 'فلزات اساسی'],
  ['فملی', 'ملی صنایع مس ایران', 'فلزات اساسی'],
  ['کگل', 'گل‌گهر', 'فلزات اساسی'],
  ['کچاد', 'چادرملو', 'فلزات اساسی'],
  ['ذوب', 'ذوب آهن اصفهان', 'فلزات اساسی'],
  ['شپنا', 'پالایش نفت اصفهان', 'فرآورده‌های نفتی'],
  ['شبندر', 'پالایش نفت بندرعباس', 'فرآورده‌های نفتی'],
  ['شتران', 'پالایش نفت تهران', 'فرآورده‌های نفتی'],
  ['شبریز', 'پالایش نفت تبریز', 'فرآورده‌های نفتی'],
  ['شفن', 'پتروشیمی فناوران', 'پتروشیمی'],
  ['شخارک', 'پتروشیمی خارک', 'پتروشیمی'],
  ['شغدیر', 'پتروشیمی غدیر', 'پتروشیمی'],
  ['کرماشا', 'پتروشیمی کرمانشاه', 'پتروشیمی'],
  ['خودرو', 'ایران خودرو', 'خودرو'],
  ['خساپا', 'سایپا', 'خودرو'],
  ['خپارس', 'پارس خودرو', 'خودرو'],
  ['وبملت', 'بانک ملت', 'بانک'],
  ['وتجارت', 'بانک تجارت', 'بانک'],
  ['وبصادر', 'بانک صادرات', 'بانک'],
  ['وپاسار', 'بانک پاسارگاد', 'بانک'],
  ['وپارس', 'بانک پارسیان', 'بانک'],
  ['همراه', 'همراه اول', 'مخابرات'],
  ['اخابر', 'مخابرات ایران', 'مخابرات'],
  ['شستا', 'سرمایه‌گذاری تأمین اجتماعی', 'سرمایه‌گذاری'],
  ['تاپیکو', 'سرمایه‌گذاری نفت و گاز تامین', 'سرمایه‌گذاری'],
  ['وغدیر', 'سرمایه‌گذاری غدیر', 'سرمایه‌گذاری'],
  ['شاخص کل', 'شاخص کل بورس تهران', 'شاخص'],
  ['خزامیا', 'زامیاد', 'خودرو'],
  ['کرمان', 'سرمایه‌گذاری کرمان', 'سرمایه‌گذاری'],
  ['فاسمین', 'کالسیمین', 'فلزات اساسی'],
  ['بوعلی', 'پتروشیمی بوعلی سینا', 'پتروشیمی'],
  ['قشکر', 'قند شکر', 'غذایی'],
  ['غبشهر', 'صنعتی بهشهر', 'غذایی'],
];

const GLOBAL = [
  ['AAPL', 'Apple', 'تکنولوژی'],
  ['MSFT', 'Microsoft', 'تکنولوژی'],
  ['NVDA', 'NVIDIA', 'نیمه‌هادی'],
  ['AMD', 'Advanced Micro Devices', 'نیمه‌هادی'],
  ['TSLA', 'Tesla', 'خودرو برقی'],
  ['AMZN', 'Amazon', 'خرده‌فروشی'],
  ['GOOGL', 'Alphabet', 'تکنولوژی'],
  ['META', 'Meta Platforms', 'تکنولوژی'],
  ['NFLX', 'Netflix', 'سرگرمی'],
  ['JPM', 'JPMorgan Chase', 'بانک'],
  ['XOM', 'Exxon Mobil', 'انرژی'],
  ['^GSPC', 'S&P 500', 'شاخص'],
  ['^IXIC', 'Nasdaq Composite', 'شاخص'],
  ['SPY', 'SPDR S&P 500 ETF', 'ETF'],
  ['GLD', 'SPDR Gold Shares', 'کالا'],
  ['GC=F', 'Gold Futures', 'کالا'],
  ['CL=F', 'Crude Oil Futures', 'انرژی'],
  ['BTC-USD', 'Bitcoin', 'کریپتو'],
  ['ETH-USD', 'Ethereum', 'کریپتو'],
  ['SOL-USD', 'Solana', 'کریپتو'],
  ['EURUSD=X', 'EUR/USD', 'فارکس'],
  ['IWM', 'Russell 2000 ETF', 'ETF'],
];

const MARKETS = {
  tse: { label: 'بورس تهران', currency: 'تومان', bench: 'شاخص کل',
         symbols: TSE.map(([symbol, name, sector]) => ({ symbol, name, sector })) },
  global: { label: 'بازارهای جهانی', currency: '$', bench: '^GSPC',
            symbols: GLOBAL.map(([symbol, name, sector]) => ({ symbol, name, sector })) },
};

function* all_symbols() {
  for (const mk of Object.keys(MARKETS)) for (const item of MARKETS[mk].symbols) yield [mk, item];
}

// ----------------------------------------------------------------------------
// تطبیق نماد: کاربر ممکن است نماد را با کد لاتین TSETMC (tapico)، با فاصله/خط تیره،
// یا با «ي/ك» عربی تایپ کند. همهٔ این‌ها باید به نماد رسمی فهرست بازار نگاشت شوند.
// ----------------------------------------------------------------------------
const ALIASES = {
  foolad: 'فولاد', fmeli: 'فملی', gohar: 'کگل', kchad: 'کچاد', zoob: 'ذوب',
  fasamin: 'فاسمین', khodro: 'خودرو', khsapa: 'خساپا', khapars: 'خپارس', khazamia: 'خزامیا',
  shepna: 'شپنا', shabandar: 'شبندر', shetran: 'شتران', shtran: 'شتران', shabriz: 'شبریز',
  shafn: 'شفن', shkharak: 'شخارک', shghadir: 'شغدیر', kermasha: 'کرماشا', boali: 'بوعلی',
  vamelt: 'وبملت', vtejarat: 'وتجارت', vtejart: 'وتجارت', vbsader: 'وبصادر',
  vpasar: 'وپاسار', vpars: 'وپارس',
  hamrah: 'همراه', akhaber: 'اخابر', shasta: 'شستا', tapico: 'تاپیکو',
  veghadir: 'وغدیر', kerman: 'کرمان', shakhes: 'شاخص کل', shakheskol: 'شاخص کل',
};

/** نرمال‌سازی برای مقایسه: حروف کوچک، حذف فاصله/خط تیره/نیم‌فاصله، یکسان‌سازی ي/ك عربی */
function norm_symbol(s) {
  return String(s || '').trim().replace(/[يك\u200c\-_ ]/g, (c) => ({ 'ي': 'ی', 'ك': 'ک' }[c] || '')).toLowerCase();
}

/** نماد ورودی (فارسی/لاتین/با فاصله یا خط تیره) → نماد رسمی فهرست بازار؛ اگر نشناخت، همان ورودی */
function resolve_symbol(market, s) {
  const n = norm_symbol(s);
  if (!n) return s;
  const known = {};
  for (const x of (MARKETS[market] || { symbols: [] }).symbols) known[norm_symbol(x.symbol)] = x.symbol;
  if (n in known) return known[n];
  if (market === 'tse' && n in ALIASES) return ALIASES[n];
  return s;
}

function is_known_symbol(market, s) {
  return (MARKETS[market] || { symbols: [] }).symbols.some((x) => norm_symbol(x.symbol) === norm_symbol(s));
}

function meta(market, symbol) {
  symbol = resolve_symbol(market, symbol);
  for (const item of MARKETS[market].symbols) if (item.symbol === symbol) return item;
  return { symbol, name: symbol, sector: '—' };
}

function bench_symbol(market) { return MARKETS[market].bench; }

// ----------------------------------------------------------------------------
// ابزار
// ----------------------------------------------------------------------------
function _hash(s) {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h;
}

// ----------------------------------------------------------------------------
// تولید داده شبیه‌سازی‌شده (فقط وقتی کش نیست؛ ساختار همان synth_candles پایتون، مولد تصادفی مستقل)
// ----------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function synth_candles(symbol, market, bars = BARS) {
  const rnd = mulberry32(_hash(`${market}:${symbol}`) % (2 ** 31));
  const gauss = () => { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v); };
  const uniform = (a, b) => a + (b - a) * rnd();
  const normal = (m, s) => m + s * gauss();
  const randint = (a, b) => a + Math.floor(rnd() * (b - a));
  const n = bars;
  const t = Array.from({ length: n }, (_, i) => i);
  const limit = market === 'tse' ? 0.049 : 0.20;

  const start = market === 'tse' ? uniform(1200, 9800) : uniform(18, 420);
  const drift = normal(0.00012, 0.00022);
  const ph1 = uniform(0, 2 * Math.PI), ph2 = uniform(0, 2 * Math.PI), ph3 = uniform(0, 2 * Math.PI);
  const p1 = uniform(220, 330), p2 = uniform(48, 78), p3 = uniform(14, 26);
  const a1 = uniform(0.18, 0.42), a2 = uniform(0.05, 0.14), a3 = uniform(0.015, 0.05);

  // نوسان خوشه‌ای
  const base_sig = market === 'tse' ? uniform(0.011, 0.019) : uniform(0.013, 0.026);
  const sig = new Array(n).fill(0);
  const eps = new Array(n);
  for (let i = 0; i < n; i++) eps[i] = gauss();
  sig[0] = base_sig;
  for (let i = 1; i < n; i++) sig[i] = Math.max(0.004, 0.90 * sig[i - 1] + 0.10 * base_sig * (1.0 + 1.4 * Math.abs(eps[i - 1])));
  const noise = new Array(n).fill(0);
  { let acc = 0; for (let i = 0; i < n; i++) { acc += Math.min(limit, Math.max(-limit, eps[i] * sig[i])); noise[i] = acc; } }

  // فازهای «تخلیه + پایه‌سازی»
  const dip = new Array(n).fill(0), boom = new Array(n).fill(0);
  const n_events = randint(3, 6);
  for (let e = 0; e < n_events; e++) {
    const center = randint(300, n - 80);
    const down = randint(26, 42);
    const depth = uniform(0.22, 0.36);
    const lo = Math.max(0, center - down);
    for (let i = lo; i < center; i++) { const u = (t[i] - lo) / Math.max(1, down - 1); dip[i] -= depth * Math.pow(u, 1.15); }
    const base_len = randint(6, 16);
    for (let i = center; i < Math.min(n, center + base_len); i++) dip[i] = dip[center - 1];
    if (rnd() < 0.7) {
      const up_len = randint(18, 38);
      const gain = uniform(0.22, 0.52);
      for (let k = 0; k < up_len && center + base_len + k < n; k++) boom[center + base_len + k] += gain * (1 - Math.exp(-k / (up_len / 2.6)));
    }
  }

  const close = new Array(n);
  for (let i = 0; i < n; i++) {
    const logp = 5.0 + drift * t[i] + a1 * Math.sin(2 * Math.PI * t[i] / p1 + ph1) + a2 * Math.sin(2 * Math.PI * t[i] / p2 + ph2) +
                 a3 * Math.sin(2 * Math.PI * t[i] / p3 + ph3) + noise[i] + dip[i] + boom[i];
    close[i] = Math.exp(logp);
  }
  for (let i = 0; i < n; i++) close[i] = close[i] / close[0] * start;

  const prev = new Array(n);
  prev[0] = close[0] * (1 - 0.01);
  for (let i = 1; i < n; i++) prev[i] = close[i - 1];
  const openp = new Array(n), high = new Array(n), low = new Array(n), vol = new Array(n);
  const base_vol = market === 'tse' ? uniform(2e6, 9e7) : uniform(3e6, 4e7);
  const grad = new Array(n).fill(0);
  for (let i = 0; i < n; i++) grad[i] = i === 0 ? (boom[1] - boom[0]) : (i === n - 1 ? (boom[n - 1] - boom[n - 2]) : (boom[i + 1] - boom[i - 1]) / 2);
  for (let i = 0; i < n; i++) {
    const gap = normal(0, market === 'tse' ? 0.004 : 0.003);
    openp[i] = Math.min(prev[i] * (1 + limit), Math.max(prev[i] * (1 - limit), prev[i] * (1 + gap)));
    high[i] = Math.max(openp[i], close[i]) * (1 + Math.abs(normal(0, 0.6)) * sig[i]);
    low[i] = Math.min(openp[i], close[i]) * (1 - Math.abs(normal(0, 0.6)) * sig[i]);
    low[i] = Math.min(low[i], Math.min(openp[i], close[i]) * 0.999);
    high[i] = Math.max(high[i], Math.max(openp[i], close[i]) * 1.001);
    let v = base_vol * Math.exp(normal(0, 0.45));
    v *= 1 + 1.5 * Math.abs(close[i] - prev[i]) / Math.max(prev[i], 1e-9) / Math.max(base_sig, 1e-9) * 0.15;
    const acc = Math.min(1.4, Math.max(0, -dip[i] / 0.12)) + Math.min(1.5, Math.max(0, grad[i] * 60));
    v *= 1 + 0.9 * acc;
    v *= Math.exp(normal(0, 0.3));
    vol[i] = v;
  }

  // تاریخ‌ها (روزهای کاری)
  const out = [];
  const d = new Date(Date.now() - Math.trunc(n * 1.45) * 86400000);
  for (let i = 0; i < n; i++) {
    while (d.getUTCDay() >= 5) d.setTime(d.getTime() + 86400000);
    out.push([Math.floor(d.getTime() / 1000), pyRound(openp[i], 2), pyRound(high[i], 2), pyRound(low[i], 2), pyRound(close[i], 2), pyRound(Math.max(vol[i], 1), 0)]);
    d.setTime(d.getTime() + 86400000);
  }
  return out;
}

// ----------------------------------------------------------------------------
// آداپتورهای داده زنده
// ----------------------------------------------------------------------------
async function live_yahoo(symbol) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) + '?range=3y&interval=1d';
  const js = await httpGetJSON(url, { timeout: LIVE_TIMEOUT, headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    Accept: 'application/json,text/plain,*/*' } });
  const res = ((js.chart || {}).result) || [];
  if (!res.length) throw new Error('empty');
  const r = res[0];
  const ts = r.timestamp || [];
  const q = (((r.indicators || {}).quote || [{}])[0]);
  const closes = q.close || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    let o, h, l, c, v;
    try { o = q.open[i]; h = q.high[i]; l = q.low[i]; c = q.close[i]; v = (q.volume || new Array(ts.length).fill(0))[i]; }
    catch (e) { continue; }
    if ([o, h, l, c].includes(null) || [o, h, l, c].includes(undefined)) continue;
    out.push([Math.trunc(ts[i]), pyRound(Number(o), 2), pyRound(Number(h), 2), pyRound(Number(l), 2), pyRound(Number(c), 2), Number(v || 0)]);
  }
  if (out.length < 120) throw new Error('too few bars');
  return out.slice(-BARS);
}

/** داده زنده بورس تهران از طریق app.sources (چند منبع + پروکسی/کوکی) */
async function live_tse(symbol) {
  const sources = require('./sources');
  const { candles } = await sources.fetch_tse(symbol);
  return candles;
}

async function fetch_live(market, symbol) {
  return market === 'global' ? live_yahoo(symbol) : live_tse(symbol);
}

// --- بررسی دسترسی شبکه (Preflight) ---
const _PREFLIGHT = { checked: 0.0, ok: null, yahoo: null, tsetmc: null, tsetmc_checked: 0.0 };

async function _probe_yahoo() {
  await httpGetJSON('https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=5d&interval=1d', { timeout: LIVE_TIMEOUT, headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' } });
}
async function _probe_tse() {
  const sources = require('./sources');
  await sources.fetch_tse('فولاد');
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new TimeoutError('preflight timed out')), ms))]);

/** کدام منبع واقعاً در دسترس است؟ (Yahoo / TSETMC) — با تایم‌اوت سخت و کش */
async function provider_status(force = false) {
  const now = Date.now() / 1000;
  if (!force && _PREFLIGHT.yahoo !== null && now - _PREFLIGHT.checked < 600) {
    return { yahoo: _PREFLIGHT.yahoo, tsetmc: _PREFLIGHT.tsetmc };
  }
  let ok_y = false, ok_t = false;
  try { await withTimeout(_probe_yahoo(), _PREFLIGHT_TIMEOUT * 1000); ok_y = true; } catch (e) { ok_y = false; }
  try { await withTimeout(_probe_tse(), _PREFLIGHT_TIMEOUT * 1000); ok_t = true; } catch (e) { ok_t = false; }
  Object.assign(_PREFLIGHT, { yahoo: ok_y, tsetmc: ok_t, checked: now, ok: ok_y || ok_t, tsetmc_checked: now });
  return { yahoo: ok_y, tsetmc: ok_t };
}

async function network_available(force = false) { const st = await provider_status(force); return !!(st.yahoo || st.tsetmc); }
async function market_online(market, force = false) { const st = await provider_status(force); return market === 'global' ? !!st.yahoo : !!st.tsetmc; }

// ----------------------------------------------------------------------------
// بدنه اصلی: کش + به‌روزرسانی
// ----------------------------------------------------------------------------
const STATUS = { last_refresh: null, running: false, log: [] };

function cache_path(market, symbol) {
  const safe = symbol.split('^').join('IDX_').split('=').join('_').split('-').join('_');
  return path.join(CACHE, `${market}__${safe}.json`);
}

function load_cached(market, symbol) {
  const p = cache_path(market, symbol);
  if (!exists(p)) return null;
  try { return readJSON(p); } catch (e) { return null; }
}

function save_cached(market, symbol, payload) {
  const p = cache_path(market, symbol);
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
  fs.renameSync(tmp, p);
}

/** مسیر فایل دادهٔ واقعی واردشده — نماد اول به نماد رسمی نگاشت می‌شود (tapico → تاپیکو) */
function import_path(market, symbol) {
  symbol = resolve_symbol(market, symbol);
  const safe = symbol.split('/').join('_').split('\\').join('_').trim();
  return path.join(IMPORT_DIR, `${market}__${safe}.json`);
}

/** داده واقعی وارد‌شده توسط کاربر (CSV کارگزاری) — بر همه منابع اولویت دارد */
function load_imported(market, symbol) {
  const p = import_path(market, symbol);
  if (!exists(p)) return null;
  try { const js = readJSON(p); return js.candles ? js : null; } catch (e) { return null; }
}

/** کندل‌ها را برمی‌گرداند: [candles, source, updated] */
async function get_candles(market, symbol, max_age = CACHE_TTL, allow_live = true) {
  const imp = load_imported(market, symbol);
  if (imp) return [imp.candles, 'imported', imp.updated || 0];
  const c = load_cached(market, symbol);
  const now = Date.now() / 1000;
  if (c && now - (c.updated || 0) < max_age) return [c.candles, c.source || 'cache', c.updated || now];

  allow_live = allow_live && (await market_online(market));
  let note = '';
  if (allow_live) {
    try {
      const candles = await fetch_live(market, symbol);
      save_cached(market, symbol, { symbol, market, source: 'live', updated: now, candles });
      return [candles, 'live', now];
    } catch (e) { note = `${symbol}: ${e.name || 'Error'}`; }
  }
  if (c) { c.source_note = allow_live ? note : ''; return [c.candles, c.source || 'cache', c.updated || now]; }
  const candles = synth_candles(symbol, market);
  save_cached(market, symbol, { symbol, market, source: 'sim', updated: now, candles, source_note: allow_live ? note : '' });
  return [candles, 'sim', now];
}

/** تلاش برای به‌روزرسانی همه نمادها از منبع زنده؛ در نبود شبکه به داده داخلی می‌افتد. */
async function refresh(market = null) {
  if (STATUS.running) return { ok: false, busy: true };
  STATUS.running = true;
  const started = Date.now();
  let live = 0, sim = 0;
  const errors = [];
  const st = await provider_status(true);
  const online = st.yahoo || st.tsetmc;
  try {
    for (const [mk, item] of all_symbols()) {
      if (market && mk !== market) continue;
      const provider_up = mk === 'global' ? st.yahoo : st.tsetmc;
      if (!provider_up) {
        const old = load_cached(mk, item.symbol);
        if (old && (old.candles || []).length > 120) { old.updated = Date.now() / 1000; save_cached(mk, item.symbol, old); }
        else save_cached(mk, item.symbol, { symbol: item.symbol, market: mk, source: 'sim', updated: Date.now() / 1000, candles: synth_candles(item.symbol, mk) });
        sim++;
        continue;
      }
      const sym = item.symbol;
      try {
        const candles = await fetch_live(mk, sym);
        save_cached(mk, sym, { symbol: sym, market: mk, source: 'live', updated: Date.now() / 1000, candles });
        live++;
      } catch (e) {
        errors.push(`${mk}/${sym}: ${e.name || 'Error'}`);
        const old = load_cached(mk, sym);
        if (old && (old.candles || []).length > 120) { old.source = old.source || 'sim'; old.updated = Date.now() / 1000; save_cached(mk, sym, old); }
        else save_cached(mk, sym, { symbol: sym, market: mk, source: 'sim', updated: Date.now() / 1000, candles: synth_candles(sym, mk) });
        sim++;
      }
    }
    STATUS.last_refresh = Date.now() / 1000;
    STATUS.log = errors.slice(0, 12);
    return { ok: true, live, fallback: sim, online, seconds: pyRound((Date.now() - started) / 1000, 1), errors: errors.slice(0, 12) };
  } finally {
    STATUS.running = false;
  }
}

function refresh_async(market = null) {
  return refresh(market).catch((e) => console.error('[refresh]', e.message || e));
}

function is_stale(market = null, max_age = CACHE_TTL) {
  const now = Date.now() / 1000;
  for (const [mk, item] of all_symbols()) {
    if (market && mk !== market) continue;
    const c = load_cached(mk, item.symbol);
    if (!c || now - (c.updated || 0) > max_age) return true;
  }
  return false;
}

function data_health() {
  const out = {};
  for (const mk of Object.keys(MARKETS)) {
    let live = 0, sim = 0, cats = 0, newest = 0;
    for (const item of MARKETS[mk].symbols) {
      const c = load_cached(mk, item.symbol);
      if (!c) continue;
      cats++;
      if (c.source === 'live') live++; else sim++;
      newest = Math.max(newest, c.updated || 0);
    }
    out[mk] = { total: MARKETS[mk].symbols.length, cached: cats, live, sim, last_update: newest ? isoLocal(newest) : null };
  }
  return out;
}

module.exports = {
  BASE, CACHE, IMPORT_DIR, CACHE_TTL, LIVE_TIMEOUT, BARS, TSE, GLOBAL, MARKETS, ALIASES, STATUS,
  all_symbols, norm_symbol, resolve_symbol, is_known_symbol, meta, bench_symbol, _hash,
  synth_candles, live_yahoo, live_tse, fetch_live, provider_status, network_available, market_online,
  cache_path, load_cached, save_cached, import_path, load_imported, get_candles, refresh, refresh_async, is_stale, data_health,
};
