#!/usr/bin/env node
'use strict';
/*
 * سرور — فقط ماژول‌های استاندارد Node.js (بدون نیاز به نصب هیچ پکیجی)
 * اجرا:  node server.js   →  http://localhost:8000      (پورت با متغیر PORT قابل تغییر است)
 * پورت ۱:۱ از server.py (نسخهٔ پایتون) — همان مسیرها، همان قالب JSON، همان پیام‌های خطا
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const STATIC = path.join(ROOT, 'static');

const ai = require('./app/ai');
const alerts = require('./app/alerts');
const analytics = require('./app/analytics');
const data = require('./app/data');
const importer = require('./app/importer');
const sources = require('./app/sources');
const { isFile, readJSON, pyRound } = require('./app/py');

const PORT = Number(process.env.PORT || 8000);
const IMPORT_DIR = data.IMPORT_DIR;
const SCAN_CACHE = { tse: null, global: null };
const SCAN_TTL = 90;   // ثانیه

// ---------------------------------------------------------------------------
function save_imported(market, symbol, payload) {
  fs.writeFileSync(data.import_path(market, symbol), JSON.stringify(payload), 'utf8');
}

async function load_series(market, symbol, max_age = data.CACHE_TTL) {
  const imp = data.load_imported(market, symbol);
  if (imp && imp.candles) {
    const bench = data.bench_symbol(market);
    const [bcandles] = await data.get_candles(market, bench, max_age);
    return [analytics.build(imp.candles, bcandles), imp.candles, 'imported', imp.updated || 0];
  }
  const bench = data.bench_symbol(market);
  const [candles, source, updated] = await data.get_candles(market, symbol, max_age);
  const [bcandles] = await data.get_candles(market, bench, max_age);
  return [analytics.build(candles, bcandles), candles, source, updated];
}

async function symbol_report(market, symbol, range_key = '1') {
  symbol = data.resolve_symbol(market, symbol);
  const meta = data.meta(market, symbol);
  const [S, candles, source, updated] = await load_series(market, symbol);
  const [bS] = await load_series(market, data.bench_symbol(market));
  let mn = Infinity, mx = -Infinity;
  for (const c of candles) { if (c[4] < mn) mn = c[4]; if (c[4] > mx) mx = c[4]; }
  const full_range = { min: mn, max: mx, slots: candles.length };
  const regime = ai.market_regime(bS);
  let A = analytics.analyze(S, regime.risk_multiplier);
  const hist = ai.pattern_history(S);
  A = ai.apply_history_bias(A, hist);
  const narrative = ai.explain(symbol, meta, A, S, regime, hist);
  A.score_market = pyRound(A.score * regime.risk_multiplier, 1);

  // --- نمایش چارت: نمونه‌گیری اگر تاریخ طولانی باشد ---
  const n_bars = candles.length;
  let resampled, agg, chart_limit;
  if (n_bars > 3200) {
    const target = { 1: 1, 2: 2, 5: 5 }[String(range_key)] || 1;
    const factor = Math.max(target, Math.floor(n_bars / 1800));
    resampled = importer.resample_daily(candles, factor);
    agg = `${factor} روزه`;
    chart_limit = -1;
  } else {
    resampled = candles;
    agg = 'روزانه';
    chart_limit = n_bars <= 320 ? 180 : 420;
  }

  // --- تاریخچه سیگنال‌ها برای نشانه‌گذاری روی نمودار ---
  let sig_hist = analytics.signal_history(S, null, 1, 420);
  if (chart_limit <= 0) sig_hist = [];          // داده تجمیع‌شده: نشانه‌گذاری کندلی معنا ندارد
  else { const chart_start = Math.max(0, n_bars - chart_limit); sig_hist = sig_hist.filter((x) => x.i >= chart_start); }

  // --- هشدار داده غیرواقعی: سیگنال خرید روی داده شبیه‌سازی معتبر نیست ---
  let warning = null;
  if (source === 'sim') {
    warning = 'این نماد روی «داده داخلی شبیه‌سازی‌شده» است، نه داده واقعی بازار. سیگنال و امتیاز آن را مبنای خرید و فروش نگذارید؛ داده واقعی را از تب «ورود داده واقعی» وارد کنید (خروجی CSV کارگزاری).';
    if (A.action === 'BUY' || A.action === 'ACCUMULATE') { A.action_display = 'UNVERIFIED'; A.action_fa_display = 'سیگنال غیرقابل‌استناد (داده شبیه‌سازی)'; }
  } else {
    A.action_display = A.action;
    A.action_fa_display = A.action_fa;
  }
  return ai.clean({
    symbol, name: meta.name, sector: meta.sector,
    market, market_label: data.MARKETS[market].label,
    currency: data.MARKETS[market].currency,
    source, updated,
    analysis: A, narrative,
    signals: ai.clean(sig_hist),
    chart: analytics.series_for_chart(resampled !== candles ? analytics.build(resampled, resampled) : S, chart_limit, agg),
    fallback_live: source === 'imported',
    data_warning: warning,
    range: full_range,
    spark: analytics.sparkline(candles),
  });
}

async function scan(market) {
  const c = SCAN_CACHE[market];
  const now = Date.now() / 1000;
  if (c && now - c.ts < SCAN_TTL) return c.payload;
  const cfg = data.MARKETS[market];
  const bench = data.bench_symbol(market);
  const [bcandles] = await data.get_candles(market, bench);
  const bS = analytics.build(bcandles, bcandles);
  const regime = ai.market_regime(bS);
  const rows = [];
  for (const item of cfg.symbols) {
    const sym = item.symbol;
    if (sym === bench) continue;
    try {
      const imp = data.load_imported(market, sym);
      let candles, source, updated;
      if (imp && imp.candles) { candles = imp.candles; source = 'imported'; updated = imp.updated || 0; }
      else [candles, source, updated] = await data.get_candles(market, sym);
      const S = analytics.build(candles, bcandles);
      const A = analytics.analyze(S, regime.risk_multiplier);
      const hist = ai.pattern_history(S);
      const h20 = hist.horizons['20'] || {};
      const unverified = source === 'sim' && (A.action === 'BUY' || A.action === 'ACCUMULATE');
      rows.push(ai.clean({
        symbol: sym, name: item.name, sector: item.sector,
        price: A.detail.close, change: A.detail.change_1d,
        score: A.score,
        score_market: pyRound(A.score * regime.risk_multiplier, 1),
        reversal: A.reversal,
        action: A.action, action_fa: A.action_fa,
        verified: source !== 'sim',
        data_source: source,
        action_display: unverified ? 'UNVERIFIED' : A.action,
        action_fa_display: unverified ? 'غیرقابل‌استناد (داده شبیه‌سازی)' : A.action_fa,
        rsi: A.detail.rsi, stoch: A.detail.stoch_rsi, macd_hist: A.detail.macd_hist, flow: A.flow,
        all_low: A.all_low, deep_low: A.deep_low,
        acc: A.acc_signal, dist: A.dist_signal,
        vol_spike: A.detail.vol_spike,
        win20: h20.win_rate !== undefined ? h20.win_rate : null, avg20: h20.avg !== undefined ? h20.avg : null, n: h20.n || 0,
        spark: analytics.sparkline(candles, 60),
        source,
        buy_zone: A.trade.buy_zone, stop: A.trade.stop,
        sell_range: A.trade.sell_range, buy_range: A.trade.buy_range,
      }));
    } catch (e) {
      rows.push({ symbol: sym, name: item.name, sector: item.sector, error: e.name || 'Error' });
    }
  }
  rows.sort((a, b) => (b.score !== undefined ? b.score : -1) - (a.score !== undefined ? a.score : -1));
  const payload = ai.clean({ market, market_label: cfg.label, regime, rows, count: rows.length, generated_at: Date.now() / 1000 });
  SCAN_CACHE[market] = { ts: Date.now() / 1000, payload };
  return payload;
}

async function heatmap(market) {
  const rows = (await scan(market)).rows;
  return ai.clean(rows.map((r) => Object.fromEntries(['symbol', 'name', 'sector', 'score', 'action', 'rsi', 'flow', 'change', 'price'].map((k) => [k, r[k]]))));
}

// ---------------------------------------------------------------------------
/** ساخت کندل از ورودی کاربر: closes "110800,112000,..." یا ohlc "o h l c; o h l c; ..." + حجم اختیاری */
/** معادل float(x) پایتون: رشتهٔ نامعتبر → خطا (نه NaN) */
function pyFloat(x) {
  const t = String(x).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) && !/^[+-]?(inf|infinity|nan)$/i.test(t)) {
    throw new Error(`could not convert string to float: '${x}'`);
  }
  return Number(t);
}

function quickcheck_candles(ohlc, closes, vol) {
  const vols = vol ? vol.split(/[,;\s]+/).filter((x) => x.trim()).map(pyFloat) : [];
  let out = [];
  if (ohlc) {
    const rows = ohlc.split(/[;\n]+/).filter((r) => r.trim());
    for (const r of rows) {
      let parts = r.trim().split(/[,\s]+/).filter((x) => x.trim()).map(pyFloat);
      parts = parts.length >= 4 ? parts.slice(-4) : parts;
      let o, h, l, c;
      if (parts.length === 4) [o, h, l, c] = parts;
      else if (parts.length === 1) o = h = l = c = parts[0];
      else throw new Error('هر سطر باید ۴ عدد باشد: open high low close');
      out.push([o, h, l, c]);
    }
  } else {
    const vals = closes.split(/[,;\s]+/).filter((x) => x.trim()).map(pyFloat);
    out = vals.map((c, i) => { const o = i ? vals[i - 1] : c; return [o, Math.max(o, c) * 1.004, Math.min(o, c) * 0.996, c]; });
  }
  const candles = [];
  out.forEach(([o, h, l, c], i) => {
    let v;
    if (i < vols.length) v = vols[i];
    else { const base = Math.max(o, c, 1e-9); v = 1000.0 * (1.0 + 60.0 * Math.abs(h - l) / base + 40.0 * Math.abs(c - o) / base); }
    candles.push([i, Number(o), Number(h), Number(l), Number(c), Number(v)]);
  });
  return candles;
}

// ---------------------------------------------------------------------------
const MIME = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/vnd.microsoft.icon',
  '.txt': 'text/plain', '.woff': 'application/font-woff', '.woff2': 'font/woff2', '.map': 'application/json',
};

function sendJSON(res, obj, code = 200, compact = true) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendFile(res, p) {
  if (!isFile(p)) { res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end('{"error": "not found"}'); }
  const body = fs.readFileSync(p);
  const ctype = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': ctype, 'Content-Length': body.length });
  res.end(body);
}

const errType = (e) => `${e.name || 'Error'}: ${e.message || e}`;

// مسیرهای GET → همان ترتیب server.py
async function handleGET(u, q, res) {
  const p = u.pathname;
  const qp = (k, d) => { const v = q.get(k); return (v === null || v === '') ? d : v; };

  if (p === '/' || p.startsWith('/index')) return sendFile(res, path.join(STATIC, 'index.html'));
  if (p.startsWith('/static/')) { const rel = p.slice('/static/'.length).split('..').join(''); return sendFile(res, path.join(STATIC, rel)); }

  if (p === '/api/health') {
    return sendJSON(res, ai.clean({
      ok: true, data: data.data_health(), status: data.STATUS,
      markets: Object.fromEntries(Object.entries(data.MARKETS).map(([k, v]) => [k, { label: v.label, currency: v.currency, count: v.symbols.length }])),
      online: await data.network_available(), providers: await data.provider_status(),
    }));
  }
  if (p === '/api/symbols') return sendJSON(res, ai.clean(Object.fromEntries(Object.entries(data.MARKETS).map(([k, v]) => [k, v.symbols]))));

  if (p === '/api/scan') {
    const mk = qp('market', 'tse');
    if (!(mk in data.MARKETS)) return sendJSON(res, { error: 'market?' }, 400);
    if (qp('force', '0') === '1') delete SCAN_CACHE[mk];
    return sendJSON(res, await scan(mk));
  }
  if (p === '/api/heatmap') return sendJSON(res, { rows: await heatmap(qp('market', 'tse')) });

  if (p === '/api/report') {
    const mk = qp('market', 'tse');
    const sym = qp('symbol', '');
    if (!sym) return sendJSON(res, { error: 'symbol required' }, 400);
    if (!(mk in data.MARKETS)) return sendJSON(res, { error: 'market?' }, 400);
    return sendJSON(res, await symbol_report(mk, sym, qp('range', '1')));
  }

  if (p === '/api/portfolio') {
    const mk = qp('market', 'tse');
    const cap = qp('capital', '0');
    const rows = (await scan(mk)).rows;
    let report = [];
    for (const r of rows) {
      if (r.error) continue;
      if (r.data_source === 'sim') continue;        // دادهٔ شبیه‌سازی: هرگز مبنای تشکیل سبد نباشد
      const rep = await symbol_report(mk, r.symbol);
      const a = rep.analysis;
      if (rep.source === 'sim') continue;
      report.push({ symbol: r.symbol, name: r.name, score: a.score, action: a.action, action_fa: a.action_fa,
                    buy_zone: a.trade.buy_zone, stop: a.trade.stop, targets: a.trade.targets });
    }
    report = report.slice(0, 5);                     // حداکثر ۵ پوزیشن
    const cap_n = cap ? Number(cap) : null;
    return sendJSON(res, ai.clean({ regime: (await scan(mk)).regime, plan: ai.portfolio_plan(report, cap_n) }));
  }

  if (p === '/api/import_info') {
    const mk = qp('market', 'tse');
    const items = [];
    let files = [];
    try { files = fs.readdirSync(IMPORT_DIR).sort(); } catch (e) { files = []; }
    for (const fn of files) {
      if (!fn.startsWith(mk + '__') || !fn.endsWith('.json')) continue;
      try {
        const js = readJSON(path.join(IMPORT_DIR, fn));
        items.push({ symbol: js.symbol, rows: js.rows, last_close: js.last_close, last_date: js.last_date, updated: js.updated, first_date: js.first_date });
      } catch (e) { continue; }
    }
    return sendJSON(res, ai.clean({ ok: true, imported: items }));
  }

  if (p === '/api/sync_incoming') {
    const results = importer.sync_incoming(ROOT, (m) => console.log(m));
    SCAN_CACHE.tse = null; SCAN_CACHE.global = null;
    return sendJSON(res, ai.clean({ ok: true, results }));
  }

  if (p === '/api/sources') {
    return sendJSON(res, ai.clean({
      settings: sources.load_settings(),
      providers: Object.fromEntries(Object.entries(sources.PROVIDERS).map(([k, v]) => [k, { name: v.name, needs_code: v.needs_code }])),
      known_codes: sources.KNOWN_INS,
    }));
  }

  if (p === '/api/alerts') {
    return sendJSON(res, ai.clean({ config: alerts.public_config(), next: alerts.next_run_info(), history: alerts.history(15),
                                    tz_now: alerts.now_tehran().strftime('%Y-%m-%d %H:%M') }));
  }

  if (p === '/api/alerts_report') {
    const name = (qp('name', '')).split('/').join('').split('..').join('');
    return sendFile(res, path.join(alerts.LOG_HTML, name));
  }

  if (p === '/api/refresh') {
    const mk = qp('market', null);
    const res_ = await data.refresh(mk in data.MARKETS ? mk : null);
    SCAN_CACHE.tse = null; SCAN_CACHE.global = null;
    return sendJSON(res, ai.clean(res_));
  }

  if (p === '/api/quickcheck') {
    // تحلیل سریع یک نماد با «داده‌ای که کاربر از چارت واقعی می‌فرستد» — بدون نیاز به دسترسی شبکه
    const sym = qp('symbol', '').trim();
    let mk = qp('market', 'tse');
    if (!(mk in data.MARKETS)) mk = 'tse';
    const ohlc = qp('ohlc', '').trim(), closes = qp('closes', '').trim(), vol = qp('vol', '').trim();
    if (!(ohlc || closes)) return sendJSON(res, { error: 'داده لازم است (closes یا ohlc)' }, 400);
    let candles;
    try { candles = quickcheck_candles(ohlc, closes, vol); }
    catch (e) { return sendJSON(res, { error: `داده نامعتبر: ${e.message || e}` }, 400); }
    if (candles.length < 40) return sendJSON(res, { error: 'حداقل ۴۰ کندل لازم است (اندیکاتورها به تاریخچه نیاز دارند)' }, 400);
    const [bench] = await data.get_candles(mk, data.bench_symbol(mk));
    const S = analytics.build(candles, bench);
    const bS = analytics.build(bench, bench);
    const regime = ai.market_regime(bS);
    let A = analytics.analyze(S, regime.risk_multiplier);
    const hist = ai.pattern_history(S);
    A = ai.apply_history_bias(A, hist);
    const meta = { name: 'داده ورودی شما', sector: '—' };
    const narrative = ai.explain(sym || 'نماد', meta, A, S, regime, hist);
    A.score_market = pyRound(A.score * regime.risk_multiplier, 1);
    A.action_display = A.action;
    A.action_fa_display = A.action_fa;
    const sig_hist = analytics.signal_history(S, null, 1, 420);
    let mn = Infinity, mx = -Infinity;
    for (const c of candles) { if (c[4] < mn) mn = c[4]; if (c[4] > mx) mx = c[4]; }
    const result = {
      symbol: sym || 'نماد', name: 'داده ورودی شما', sector: '—',
      market: mk, market_label: data.MARKETS[mk].label, currency: data.MARKETS[mk].currency,
      source: 'userinput', updated: 0,
      analysis: A, narrative, signals: ai.clean(sig_hist),
      chart: analytics.series_for_chart(S, 180, 'روزانه'),
      data_warning: null,
      range: { min: mn, max: mx, slots: candles.length },
      spark: analytics.sparkline(candles),
      quickcheck: { bars: candles.length, market: mk },
    };
    return sendJSON(res, ai.clean(result));
  }

  if (p === '/api/refresh_async') {
    const mk = qp('market', null);
    data.refresh_async(mk in data.MARKETS ? mk : null);
    SCAN_CACHE.tse = null; SCAN_CACHE.global = null;
    return sendJSON(res, { started: true });
  }

  return sendJSON(res, { error: 'unknown endpoint', path: p }, 404);
}

async function handlePOST(u, body, res) {
  const p = u.pathname;
  if (!['/api/import', '/api/import_delete', '/api/alerts_save', '/api/alerts_run', '/api/alerts_test', '/api/sources_save', '/api/sources_test'].includes(p)) {
    return sendJSON(res, { error: 'unknown endpoint' }, 404);
  }

  if (p === '/api/sources_save') return sendJSON(res, ai.clean({ ok: true, settings: sources.save_settings(body || {}) }));

  if (p === '/api/sources_test') {
    const mkt = body.market || 'tse';
    const sym = body.symbol || (mkt === 'tse' ? 'فولاد' : 'AAPL');
    const result = mkt === 'tse' ? await sources.test_tse_sources(sym) : await sources.test_global_source(sym);
    return sendJSON(res, ai.clean({ ok: true, results: result, symbol: sym }));
  }

  if (p.startsWith('/api/alerts')) {
    if (p === '/api/alerts_save') {
      const cur = alerts.load_config();
      const merged = alerts._merge(cur, body || {});
      for (const name of ['telegram', 'bale']) {
        const t = ((merged.channels || {})[name] || {}).token || '';
        if (t && (t.includes('…') || t === '•••')) merged.channels[name].token = cur.channels[name].token;
      }
      const pw = ((merged.channels || {}).email || {}).password || '';
      if (pw === '•••') merged.channels.email.password = cur.channels.email.password;
      alerts.save_config(merged);
      return sendJSON(res, ai.clean({ ok: true, config: alerts.public_config(), next: alerts.next_run_info() }));
    }
    if (p === '/api/alerts_run') {
      const result = await alerts.run_once(true, body.market, !!body.dry_run);
      if (!result.results || !result.results.length) result.results = [{ channel: '—', ok: true, detail: 'گزارش ساخته شد (ارسال نشد؛ هیچ کانالی فعال نیست)' }];
      return sendJSON(res, ai.clean(result));
    }
    if (p === '/api/alerts_test') {
      const name = body.channel;
      const result = await alerts.dispatch('<b>🔔 پیام آزمایشی شکارچی سهام</b>\nاتصال این کانال درست کار می‌کند.', 'پیام آزمایشی', '<b>آزمایش</b>', name);
      return sendJSON(res, ai.clean({ ok: true, results: result }));
    }
    return sendJSON(res, { error: 'unknown alerts endpoint' }, 404);
  }

  const market = body.market || 'tse';
  const symbol = String(body.symbol || '').trim();
  if (!(market in data.MARKETS)) return sendJSON(res, { error: 'بازار نامعتبر' }, 400);
  if (!symbol) return sendJSON(res, { error: 'نماد را وارد کنید' }, 400);

  if (p === '/api/import_delete') {
    try { fs.unlinkSync(data.import_path(market, symbol)); } catch (e) { /* نادیده */ }
    SCAN_CACHE.tse = null; SCAN_CACHE.global = null;
    return sendJSON(res, { ok: true });
  }

  const text = body.text || '';
  let parsed;
  try { parsed = importer.parse_text(text); }
  catch (e) { return sendJSON(res, { error: String(e.message || e) }, 400); }
  const { candles, stats } = parsed;

  // نماد را به نماد رسمی فهرست بازار نگاشت کن (tapico / «تاپیکو» با فاصله → تاپیکو)
  const canonical = data.resolve_symbol(market, symbol);
  const payload = { symbol: canonical, code: canonical, market, rows: stats.rows, candles,
                    first_date: stats.first_date, last_date: stats.last_date, last_close: stats.last_close,
                    columns: stats.columns, updated: Date.now() / 1000 };
  save_imported(market, canonical, payload);
  // اگر نماد در فهرست رسمی نیست، به‌عنوان نماد «دستی» اضافه می‌شود (با نام و گروه خود کاربر)
  if (!data.MARKETS[market].symbols.some((x) => x.symbol === canonical)) {
    data.MARKETS[market].symbols.push({ symbol: canonical, name: body.name || canonical, sector: body.sector || 'دستی' });
  }
  SCAN_CACHE.tse = null; SCAN_CACHE.global = null;
  return sendJSON(res, ai.clean({ ok: true, symbol: canonical, rows: stats.rows, skipped: stats.skipped, columns: stats.columns,
                                  first_date: stats.first_date, last_date: stats.last_date, last_close: stats.last_close }));
}

// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  res.on('error', () => { /* BrokenPipe معادل پایتون: نادیده */ });
  try {
    const u = new URL(req.url, 'http://localhost');
    const q = u.searchParams;
    if (req.method === 'GET') return await handleGET(u, q, res);
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 12 * 1024 * 1024) { req.destroy(); return; }
        chunks.push(chunk);
      }
      const length = Number(req.headers['content-length'] || size);
      if (length <= 0 || length > 12 * 1024 * 1024) return sendJSON(res, { error: 'حجم داده نامعتبر است (حداکثر ۱۲ مگابایت)' }, 400);
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch (e) { return sendJSON(res, { error: `بدنه درخواست خوانده نشد: ${e.message || e}` }, 400); }
      return await handlePOST(u, body || {}, res);
    }
    return sendJSON(res, { error: 'Unsupported method' }, 501);
  } catch (e) {
    console.error(e);
    try { return sendJSON(res, { error: errType(e) }, 500); } catch (e2) { /* اتصال بسته شده */ }
  }
});

async function main() {
  // اگر کش خالی است، در پس‌زمینه داده بساز/به‌روز کن
  try { importer.sync_incoming(ROOT, (m) => console.log(m)); }
  catch (e) { console.log(`[incoming] ${e.message || e}`); }
  if (data.is_stale()) data.refresh_async(null);
  try { alerts.start_scheduler(); }
  catch (e) { console.log(`[alerts] زمان‌بند شروع نشد: ${e.message || e}`); }
  server.listen(PORT, '0.0.0.0', () => console.log(`Bourse AI running on http://0.0.0.0:${PORT}`));
}

if (require.main === module) main();
module.exports = { server, scan, symbol_report, quickcheck_candles, load_series, SCAN_CACHE };
