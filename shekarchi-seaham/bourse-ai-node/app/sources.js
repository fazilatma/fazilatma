'use strict';
/*
 * منابع داده زنده بورس تهران + تنظیمات اتصال (پورت ۱:۱ از app/sources.py)
 * - چند منبع جایگزین (CDN جدید TSETMC، API قدیم، آدرس دلخواه JSON/CSV)
 * - پشتیبانی از پروکسی (http/https) و کوکی/هدر مرورگر برای دور زدن محدودیت‌ها
 * - تست اتصال هر منبع با گزارش زمان پاسخ و خطای دقیق
 */
const path = require('path');
const { ensureDir, exists, readJSON, writeJSON } = require('./py');
const { httpRequest } = require('./http');
const importer = require('./importer');

const BASE = path.join(__dirname, '..');
const DATA_DIR = path.join(BASE, 'data');
const SETTINGS_PATH = path.join(DATA_DIR, 'source_settings.json');
ensureDir(DATA_DIR);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const DEFAULT_SETTINGS = {
  tse: {
    enabled: true,
    order: ['cdn', 'old', 'custom_csv'],
    proxy: '',
    user_agent: UA,
    cookie: '',
    referer: 'https://www.tsetmc.com/',
    timeout: 8,
    custom_csv_url: '',        // مثال: https://mysite.ir/api/csv?symbol={symbol}
    custom_symbol_param: 'symbol',
    ins_code_overrides: {},    // {"فولاد": "46348559193224090"}
  },
  global: { enabled: true, proxy: '', timeout: 10 },
  last_test: {},
};

// کدهای شناخته‌شده (insCode) — بقیه از جست‌وجوی TSETMC گرفته می‌شود
const KNOWN_INS = {
  'فولاد': '46348559193224090',
  'فملی': '35425587644337450',
  'شپنا': '7745894403636165',
  'خودرو': '65883838195688438',
  'وبملت': '778253364357513',
  'همراه': '22844681877462641',
  'کگل': '35700344742885862',
  'کچاد': '38080169274442343',
  'شبندر': '39766323435458574',
  'شفن': '35339580192109486',
};

// ----------------------------------------------------------------------------
// تنظیمات
// ----------------------------------------------------------------------------
function _merge(base, upd) {
  const out = Object.assign({}, base);
  for (const k of Object.keys(upd || {})) {
    const v = upd[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = _merge(out[k], v);
    else out[k] = v;
  }
  return out;
}

function load_settings() {
  if (exists(SETTINGS_PATH)) { try { return _merge(DEFAULT_SETTINGS, readJSON(SETTINGS_PATH)); } catch (e) { /* fallthrough */ } }
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}

function save_settings(upd) {
  const cur = load_settings();
  const cfg = _merge(cur, upd || {});
  writeJSON(SETTINGS_PATH, cfg, 1);
  return cfg;
}

// ----------------------------------------------------------------------------
// HTTP با پروکسی/کوکی/هدر
// ----------------------------------------------------------------------------
/** معادل urllib.parse.quote (بدون encode کردن /) */
function pyQuote(s) { return encodeURIComponent(String(s)).replace(/%2F/g, '/'); }

async function http_get(url, cfg = {}, timeout = null, json_mode = false) {
  const headers = {
    'User-Agent': cfg.user_agent || DEFAULT_SETTINGS.tse.user_agent,
    Accept: 'application/json, text/plain, text/csv, */*',
    'Accept-Language': 'fa-IR,fa;q=0.9,en;q=0.8',
  };
  if (cfg.referer) headers.Referer = cfg.referer;
  if (cfg.cookie) headers.Cookie = cfg.cookie;
  const to = Number(timeout || cfg.timeout || 8);
  const r = await httpRequest(url, { headers, timeout: to, proxy: cfg.proxy || '' });
  return json_mode ? JSON.parse(r.text) : r.text;
}

// ----------------------------------------------------------------------------
// استخراج کندل از هر منبع
// ----------------------------------------------------------------------------
function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }

/** TSETMC «جدید»: cdn.tsetmc.com */
async function _from_cdn(ins_code, cfg) {
  const js = await http_get(`https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/${ins_code}/0`, cfg, null, true);
  const rows = js.closingPriceDaily || [];
  const out = [];
  for (const r of rows) {
    const c = r.pClosing || r.pDrCotVal;
    if (!c) continue;
    let ts;
    try {
      const d = String(r.dEven);
      ts = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000;
    } catch (e) { continue; }
    out.push([ts, num(r.priceFirst || c, c), num(r.priceMax || c, c), num(r.priceMin || c, c), Number(c), num(r.qTotTran5J || r.zTotTran || 0, 0)]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

/** TSETMC «قدیم»: خروجی متنی CSV از endpoint نمودار (date,open,high,low,close,volume با ; یا ,) */
async function _from_old(ins_code, cfg) {
  const url = `http://old.tsetmc.com/tsev2/chart/data/Financial.aspx?i=${ins_code}&t=ph&a=1`;
  const txt = await http_get(url, cfg);
  const rows = [];
  for (const line of txt.split('\r').join('').split(';')) {
    const parts = line.trim().split(',').filter((p) => p.trim() !== '');
    if (parts.length < 5) continue;
    const ts = importer.parse_date(parts[0]);
    const o = Number(parts[1]), h = Number(parts[2]), l = Number(parts[3]), c = Number(parts[4]);
    if (![o, h, l, c].every(Number.isFinite)) continue;
    const v = parts.length > 5 ? Number(parts[5]) : 0.0;
    if (ts && c > 0) rows.push([ts, o, h, l, c, Number.isFinite(v) ? v : NaN]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  return rows;
}

/** هر منبع دلخواهی که CSV تاریخچه قیمت برمی‌گرداند */
async function _from_custom_csv(symbol, cfg) {
  const tpl = String(cfg.custom_csv_url || '').trim();
  if (!tpl) throw new Error('آدرس منبع دلخواه تنظیم نشده');
  const param = cfg.custom_symbol_param || 'symbol';
  let url = tpl.split('{symbol}').join(pyQuote(symbol)).split('{symbol_raw}').join(symbol);
  if (!tpl.includes('{symbol}') && param) { const sep = tpl.includes('?') ? '&' : '?'; url = `${tpl}${sep}${param}=${pyQuote(symbol)}`; }
  const txt = await http_get(url, cfg);
  const { candles } = importer.parse_text(txt);
  return candles;
}

async function _ins_code(symbol, cfg) {
  const over = cfg.ins_code_overrides || {};
  if (symbol in over) return String(over[symbol]);
  if (symbol in KNOWN_INS) return KNOWN_INS[symbol];
  const js = await http_get('https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/' + pyQuote(symbol), cfg, null, true);
  let items = js.instrumentSearch || js.data || [];
  if (items && !Array.isArray(items) && typeof items === 'object') items = items.instrumentSearch || [];
  if (!items || !items.length) throw new Error(`کد نماد «${symbol}» پیدا نشد (insCode را دستی وارد کنید)`);
  const code = String(items[0].insCode !== undefined && items[0].insCode !== null ? items[0].insCode : items[0].InsCode);
  over[symbol] = code;
  cfg.ins_code_overrides = over;
  save_settings({ tse: { ins_code_overrides: over } });
  return code;
}

const PROVIDERS = {
  cdn: { name: 'TSETMC جدید (cdn.tsetmc.com)', fn: _from_cdn, needs_code: true },
  old: { name: 'TSETMC قدیم (old.tsetmc.com)', fn: _from_old, needs_code: true },
  custom_csv: { name: 'منبع دلخواه CSV', fn: _from_custom_csv, needs_code: false },
};

/** تلاش به ترتیب منابع تا یکی جواب بدهد → { candles, provider } */
async function fetch_tse(symbol, cfg = null) {
  cfg = cfg || (load_settings().tse || {});
  const order = (cfg.order || ['cdn', 'old', 'custom_csv']).filter((p) => p in PROVIDERS);
  const errors = [];
  let ins = null;
  for (const key of order) {
    const { fn, needs_code } = PROVIDERS[key];
    try {
      let candles;
      if (needs_code) { ins = ins || await _ins_code(symbol, cfg); candles = await fn(ins, cfg); }
      else candles = await fn(symbol, cfg);
      if (candles.length < 60) throw new Error(`داده کافی نبود (${candles.length} کندل)`);
      return { candles: candles.slice(-800), provider: key };
    } catch (e) { errors.push(`${key}: ${e.name || 'Error'}: ${e.message || e}`); }
  }
  throw new Error('همه منابع ناموفق بودند → ' + errors.slice(0, 3).join(' | '));
}

// ----------------------------------------------------------------------------
// تست اتصال‌ها (برای دکمه «تست اتصال» در رابط کاربری)
// ----------------------------------------------------------------------------
const errName = (e) => (e && e.name) ? e.name : 'Error';
const errMsg = (e) => String((e && e.message) || e);

async function test_tse_sources(symbol = 'فولاد') {
  const cfg = load_settings().tse || {};
  const results = [];
  let ins = null;
  for (const key of Object.keys(PROVIDERS)) {
    const { name, fn, needs_code } = PROVIDERS[key];
    const t0 = Date.now();
    const item = { key, name, ok: false, ms: 0, detail: '' };
    try {
      let candles;
      if (needs_code) { ins = ins || await _ins_code(symbol, cfg); candles = await fn(ins, cfg); }
      else candles = await fn(symbol, cfg);
      if (candles.length < 30) throw new Error(`فقط ${candles.length} کندل برگشت`);
      const last = candles[candles.length - 1];
      item.ok = true; item.bars = candles.length; item.last = pyRound2(last[4]);
      item.last_date = new Date(last[0] * 1000).toISOString().slice(0, 10);
      item.detail = 'داده سالم برگشت';
    } catch (e) { item.detail = `${errName(e)}: ${errMsg(e).slice(0, 140)}`; }
    item.ms = Math.trunc(Date.now() - t0);
    results.push(item);
  }
  cfg.last_test = { ts: Date.now() / 1000, results, symbol };
  save_settings({ tse: { last_test: cfg.last_test } });
  return results;
}
function pyRound2(x) { return Math.round(x * 100) / 100; }

async function test_global_source(symbol = 'AAPL') {
  const cfg = load_settings().global || {};
  const t0 = Date.now();
  try {
    const raw = await http_get(`https://query1.finance.yahoo.com/v8/finance/chart/${pyQuote(symbol)}?range=1y&interval=1d`,
                               Object.assign({}, cfg, { referer: 'https://finance.yahoo.com/' }), null, true);
    const n = (((((raw.chart || {}).result) || [{}])[0].timestamp) || []).length;
    return [{ key: 'yahoo', name: 'Yahoo Finance', ok: n > 0, ms: Math.trunc(Date.now() - t0), bars: n, detail: n ? 'داده سالم برگشت' : 'پاسخ خالی' }];
  } catch (e) {
    return [{ key: 'yahoo', name: 'Yahoo Finance', ok: false, ms: Math.trunc(Date.now() - t0), detail: `${errName(e)}: ${errMsg(e).slice(0, 140)}` }];
  }
}

module.exports = { DEFAULT_SETTINGS, KNOWN_INS, PROVIDERS, load_settings, save_settings, http_get, pyQuote,
                   fetch_tse, test_tse_sources, test_global_source, _ins_code };
