'use strict';
/*
 * موتور هشدار خودکار (پورت ۱:۱ از app/alerts.py)
 * - جمع‌آوری سیگنال‌های بازار و ساخت پیام فارسی
 * - ارسال به تلگرام / بله / وبهوک (CallMeBot و ...) / ایمیل
 * - زمان‌بندی روزانه در ساعت مشخص به وقت تهران
 * - قابل اجرا از cron هم:  node app/alerts.js --once
 */
const fs = require('fs');
const path = require('path');
const { ensureDir, exists, readJSON, writeJSON, readText, pyFixed, pyFixedComma, pySigned, pyRound, pyStr } = require('./py');
const { httpRequest, smtpSend } = require('./http');

const BASE = path.join(__dirname, '..');
const DATA = path.join(BASE, 'data');
const LOG_HTML = path.join(DATA, 'alerts_log');
const CONFIG_PATH = path.join(DATA, 'alerts_config.json');
const HISTORY_PATH = path.join(DATA, 'alerts_history.json');
ensureDir(LOG_HTML);

const TEHRAN_TZ = 'Asia/Tehran';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const DEFAULT_CONFIG = {
  enabled: false,
  time: '09:30',
  weekdays: [0, 1, 2, 3, 4, 5, 6],      // 0=دوشنبه ... 6=یکشنبه
  market: 'tse',
  min_score: 60,
  only_buy: true,
  only_verified: false,
  max_items: 8,
  channels: {
    telegram: { enabled: false, token: '', chat_id: '' },
    bale: { enabled: false, token: '', chat_id: '' },
    webhook: { enabled: false, url: '', method: 'POST' },
    email: { enabled: false, host: '', port: 587, user: '', password: '', to: '', use_tls: true },
  },
  last_run_date: '',
  last_run_ts: 0,
};

// ----------------------------------------------------------------------------
// وقت تهران (جایگزین zoneinfo)
// ----------------------------------------------------------------------------
function tzParts(date) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: TEHRAN_TZ, year: 'numeric', month: 'numeric', day: 'numeric',
                                                hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', weekday: 'short' });
  const o = {};
  for (const x of f.formatToParts(date)) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, hh: +o.hour % 24, mm: +o.minute, ss: +o.second, wd: WEEKDAYS.indexOf(o.weekday) };
}
function tzOffsetMs(date) {
  const p = tzParts(date);
  const asUTC = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}
function tzWallMs(y, m, d, hh, mm, ss = 0) {
  // لحظهٔ واقعیِ یک ساعت دیواریِ تهران
  const guess = Date.UTC(y, m - 1, d, hh, mm, ss) - tzOffsetMs(new Date(Date.UTC(y, m - 1, d, hh, mm)));
  return guess;
}
class TehranTime {
  constructor(ms = Date.now()) { this.ms = ms; this.p = tzParts(new Date(ms)); }
  get hour() { return this.p.hh; }
  get minute() { return this.p.mm; }
  weekday() { return this.p.wd; }                 // 0=دوشنبه … 6=یکشنبه (مثل پایتون)
  date() { return { year: this.p.y, month: this.p.m, day: this.p.d }; }
  strftime(fmt) {
    const q = this.p; const w = (n, l = 2) => String(n).padStart(l, '0');
    return fmt.replace('%Y', w(q.y, 4)).replace('%m', w(q.m)).replace('%d', w(q.d)).replace('%H', w(q.hh)).replace('%M', w(q.mm)).replace('%S', w(q.ss));
  }
  isoformat() {
    const off = tzOffsetMs(new Date(this.ms));
    const sign = off < 0 ? '-' : '+'; const a = Math.abs(off) / 60000;
    return `${this.strftime('%Y-%m-%dT%H:%M:%S')}${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  }
}
function now_tehran() { return new TehranTime(); }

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

function load_config() {
  if (exists(CONFIG_PATH)) { try { return _merge(DEFAULT_CONFIG, readJSON(CONFIG_PATH)); } catch (e) { /* fallthrough */ } }
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function save_config(cfg) { writeJSON(CONFIG_PATH, cfg, 1); return cfg; }

/** نسخه‌ای که به مرورگر می‌رود (توکن‌ها ماسک می‌شوند) */
function public_config() {
  const cfg = JSON.parse(JSON.stringify(load_config()));
  const ch = cfg.channels || {};
  for (const name of ['telegram', 'bale']) {
    const t = (ch[name] || {}).token || '';
    if (t) { ch[name].token_set = true; ch[name].token = t.length > 12 ? t.slice(0, 6) + '…' + t.slice(-4) : '•••'; }
  }
  const em = ch.email || {};
  if (em.password) { em.password_set = true; em.password = '•••'; }
  return cfg;
}

function next_run_info() {
  const cfg = load_config();
  if (!cfg.enabled) return { enabled: false, next: null };
  const now = now_tehran();
  const [hh, mm] = String(cfg.time || '09:30').split(':').slice(0, 2).map((x) => parseInt(x, 10));
  for (let add = 0; add < 8; add++) {
    const d = new TehranTime(now.ms + add * 86400000).date();
    const candMs = tzWallMs(d.year, d.month, d.day, hh, mm);
    if (candMs <= now.ms) continue;
    const wd = new TehranTime(candMs).weekday();
    if (!(cfg.weekdays || DEFAULT_CONFIG.weekdays).includes(wd)) continue;
    const cand = new TehranTime(candMs);
    return { enabled: true, next: cand.isoformat(), next_fa: cand.strftime('%Y-%m-%d %H:%M'),
             server_time: now.strftime('%Y-%m-%d %H:%M'), last_run: cfg.last_run_ts || null };
  }
  return { enabled: true, next: null };
}

// ----------------------------------------------------------------------------
// جمع‌آوری سیگنال‌ها
// ----------------------------------------------------------------------------
function _fmt(v) {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v);
  return a >= 100 ? pyFixedComma(v, 0) : pyFixedComma(v, 2);
}

/** اسکن مستقل (برای cron) — همان منطق اسکرینر */
async function build_scan(market = 'tse') {
  const ai = require('./ai'), analytics = require('./analytics'), data = require('./data');
  const bench = data.bench_symbol(market);
  const [bcandles] = await data.get_candles(market, bench);
  const bS = analytics.build(bcandles, bcandles);
  const regime = ai.market_regime(bS);
  const rows = [];
  for (const item of data.MARKETS[market].symbols) {
    const sym = item.symbol;
    if (sym === bench) continue;
    try {
      const [candles, source] = await data.get_candles(market, sym);
      const S = analytics.build(candles, bcandles);
      const A = analytics.analyze(S, regime.risk_multiplier);
      rows.push({
        symbol: sym, name: item.name, sector: item.sector,
        price: A.detail.close, change: A.detail.change_1d,
        score: A.score, action: A.action, action_fa: A.action_fa,
        flow: A.flow, rsi: A.detail.rsi, all_low: A.all_low,
        buy_zone: A.trade.buy_zone, stop: A.trade.stop, targets: A.trade.targets,
        verified: source !== 'sim',     // live یا imported
        reasons: A.reasons.slice(0, 2),
      });
    } catch (e) { continue; }
  }
  rows.sort((a, b) => b.score - a.score);
  return { market, regime, rows };
}

function select_signals(scan, cfg) {
  let items = scan.rows.filter((r) => !(cfg.only_buy && !(r.action === 'BUY' || r.action === 'ACCUMULATE')));
  items = items.filter((r) => r.score >= Number(cfg.min_score || 0));
  if (cfg.only_verified) items = items.filter((r) => r.verified);
  return items.slice(0, Number(cfg.max_items || 8));
}

function build_message(scan, cfg, items) {
  const market_fa = scan.market === 'tse' ? 'بورس تهران' : 'بازارهای جهانی';
  const reg = scan.regime;
  const now = now_tehran();
  const cur = scan.market === 'tse' ? 'تومان' : '$';
  const unverified = scan.rows.filter((r) => !r.verified).length;

  const lines = [];
  lines.push(`🔔 <b>شکارچی سهام — ${market_fa}</b>`);
  lines.push(`🗓 ${now.strftime('%Y-%m-%d')} ساعت ${now.strftime('%H:%M')} (تهران)`);
  lines.push(`📊 رژیم بازار: <b>${reg.label_fa}</b> (بازده ۶۰ روزه ${pyStr(reg.ret60)}٪)`);
  lines.push('');

  if (!items.length) {
    lines.push('امروز سیگنال معتبری با آستانه‌های تعیین‌شده پیدا نشد. بهتر است دست نگه دارید.');
  } else {
    lines.push(`<b>${items.length} سیگنال برتر:</b>`);
    items.forEach((r, k) => {
      const bz = r.buy_zone || [], tgt = r.targets || [];
      lines.push(`\n<b>${k + 1}. ${r.symbol}</b> — ${r.action_fa} | امتیاز ${pyFixed(r.score, 0)}`);
      lines.push(`   قیمت: ${_fmt(r.price)} ${cur} (${pySigned(r.change, 2)}٪) | جریان پول ${pyFixed(r.flow, 0)} | RSI ${pyFixed(r.rsi, 1)}`);
      if (bz.length) lines.push(`   ناحیه خرید: ${_fmt(bz[0])} تا ${_fmt(bz[1])}`);
      if (r.stop) lines.push(`   حد ضرر: ${_fmt(r.stop)}   اهداف: ${tgt.slice(0, 3).map((t) => _fmt(t)).join(' / ')}`);
      if (r.all_low) lines.push('   🎯 هر سه اندیکاتور در کف');
      if (!r.verified) lines.push('   ⚠️ داده این نماد شبیه‌سازی است (غیرقابل استناد)');
    });
  }
  if (unverified) lines.push(`\n⚠️ ${unverified} نماد در این اسکن داده واقعی نداشت.`);
  lines.push('\n— تحلیل کمی است، نه توصیه سرمایه‌گذاری. با حد ضرر معامله کنید.');
  return lines.join('\n');
}

function build_html(scan, cfg, items, text) {
  const market_fa = scan.market === 'tse' ? 'بورس تهران' : 'بازارهای جهانی';
  const reg = scan.regime;
  const cur = scan.market === 'tse' ? 'تومان' : '$';
  let rows_html = '';
  for (const r of items) {
    const bz = r.buy_zone || [0, 0];
    rows_html += `
        <tr>
          <td><b>${r.symbol}</b><br><small>${r.name}</small></td>
          <td>${r.action_fa}</td>
          <td class="num">${pyFixed(r.score, 0)}</td>
          <td class="num">${_fmt(r.price)}</td>
          <td class="num">${pySigned(r.change, 2)}%</td>
          <td class="num">${pyFixed(r.rsi, 1)}</td>
          <td class="num">${pyFixed(r.flow, 0)}</td>
          <td class="num">${_fmt(bz[0])} – ${_fmt(bz[1])}</td>
          <td class="num">${_fmt(r.stop)}</td>
          <td class="num">${(r.targets || []).slice(0, 3).map((t) => _fmt(t)).join(' / ')}</td>
          <td>${r.all_low ? '🎯' : ''}${!r.verified ? ' ⚠️' : ''}</td>
        </tr>`;
  }
  return `<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>گزارش هشدار — ${market_fa}</title>
<style>
 body{font-family:Vazirmatn,Tahoma,sans-serif;background:#0b1220;color:#e8eef9;padding:22px}
 h1{font-size:19px} .meta{color:#93a3b8;font-size:13px;margin-bottom:14px}
 table{width:100%;border-collapse:collapse;font-size:13px}
 th,td{padding:8px;border-bottom:1px solid #1e293b;text-align:right}
 th{color:#94a3b8;font-size:11.5px} .num{font-variant-numeric:tabular-nums}
 small{color:#64748b} .box{background:#111a2c;border:1px solid #1e293b;border-radius:12px;padding:14px;margin-top:16px;white-space:pre-wrap;font-size:12.5px;color:#cbd5e1}
</style></head><body>
<h1>🔔 گزارش هشدار — ${market_fa}</h1>
<div class="meta">${now_tehran().strftime('%Y-%m-%d %H:%M')} (تهران) · رژیم بازار: ${reg.label_fa} · ${items.length} سیگنال · واحد: ${cur}</div>
<table><thead><tr><th>نماد</th><th>سیگنال</th><th>امتیاز</th><th>قیمت</th><th>تغییر</th><th>RSI</th><th>جریان پول</th><th>ناحیه خرید</th><th>حد ضرر</th><th>اهداف</th><th></th></tr></thead>
<tbody>${rows_html}</tbody></table>
<div class="box">${text}</div>
</body></html>`;
}

// ----------------------------------------------------------------------------
// کانال‌های ارسال
// ----------------------------------------------------------------------------
async function _http(url, data = null, headers = {}, timeout = 15) {
  const hdr = Object.assign({ 'User-Agent': 'BourseAI/1.0' }, headers || {});
  let body = null;
  if (data !== null) { body = Buffer.from(JSON.stringify(data), 'utf8'); if (!hdr['Content-Type']) hdr['Content-Type'] = 'application/json'; }
  const r = await httpRequest(url, { method: data !== null ? 'POST' : 'GET', headers: hdr, body, timeout });
  return r.text;
}

async function _tg_send(base, token, chat_id, text) {
  const url = `${base}/bot${token}/sendMessage`;
  const res = await _http(url, { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true });
  return res.slice(0, 200);
}

async function send_telegram(ch, text) {
  if (!(ch.token && ch.chat_id)) throw new Error('توکن یا chat_id تلگرام تنظیم نشده');
  return _tg_send('https://api.telegram.org', ch.token, ch.chat_id, text);
}

async function send_bale(ch, text) {
  if (!(ch.token && ch.chat_id)) throw new Error('توکن یا chat_id بله تنظیم نشده');
  return _tg_send('https://tapi.bale.ai', ch.token, ch.chat_id, text);
}

async function send_webhook(ch, text) {
  const url = String(ch.url || '').trim();
  if (!url) throw new Error('آدرس وبهوک تنظیم نشده');
  const plain = text.split('<b>').join('').split('</b>').join('');
  const { pyQuote } = require('./sources');
  if (url.includes('{text}')) return (await _http(url.split('{text}').join(pyQuote(plain)))).slice(0, 200);
  if (String(ch.method || 'POST').toUpperCase() === 'GET') { const sep = url.includes('?') ? '&' : '?'; return (await _http(url + sep + 'text=' + pyQuote(plain))).slice(0, 200); }
  return (await _http(url, { text: plain, html: text })).slice(0, 200);
}

async function send_email(ch, subject, text, html = null) {
  const host = ch.host, port = Number(ch.port || 587);
  if (!(host && ch.user && ch.password && ch.to)) throw new Error('تنظیمات ایمیل کامل نیست (host/user/password/to)');
  const plain = text.split('<b>').join('').split('</b>').join('');
  return smtpSend({ host, port, user: ch.user, password: ch.password, to: ch.to, use_tls: ch.use_tls !== false }, subject, plain, html || undefined);
}

/** ارسال به همه کانال‌های فعال — خروجی: نتیجه هر کانال */
async function dispatch(text, subject, html = null, only = null) {
  const cfg = load_config();
  const chs = cfg.channels || {};
  const out = [];
  const jobs = [
    ['telegram', (c) => send_telegram(c, text)],
    ['bale', (c) => send_bale(c, text)],
    ['webhook', (c) => send_webhook(c, text)],
    ['email', (c) => send_email(c, subject, text, html)],
  ];
  for (const [name, fn] of jobs) {
    const ch = chs[name] || {};
    if (only && name !== only) continue;
    if (!ch.enabled && !only) continue;
    try { const r = await fn(ch); out.push({ channel: name, ok: true, detail: String(r).slice(0, 160) }); }
    catch (e) { out.push({ channel: name, ok: false, detail: `${e.name || 'Error'}: ${e.message || e}`.slice(0, 200) }); }
  }
  return out;
}

// ----------------------------------------------------------------------------
// اجرای هشدار
// ----------------------------------------------------------------------------
async function run_once(force = false, market = null, dry_run = false) {
  const cfg = load_config();
  market = market || cfg.market || 'tse';
  const scan = await build_scan(market);
  const items = select_signals(scan, cfg);
  const text = build_message(scan, cfg, items);
  const html = build_html(scan, cfg, items, text);
  const subject = `🔔 سیگنال‌های ${market.toUpperCase()} — ${now_tehran().strftime('%Y-%m-%d %H:%M')}`;

  // آرشیو گزارش
  const stamp = now_tehran().strftime('%Y-%m-%d_%H%M');
  const p = path.join(LOG_HTML, `${market}_${stamp}.html`);
  fs.writeFileSync(p, html, 'utf8');

  let results = [];
  if (!dry_run) results = await dispatch(text, subject, html);

  const record = {
    ts: Date.now() / 1000, time_fa: now_tehran().strftime('%Y-%m-%d %H:%M'),
    market, signals: items.length, results,
    report: path.basename(p), dry_run: !!dry_run,
    symbols: items.map((r) => r.symbol),
  };
  let hist = [];
  if (exists(HISTORY_PATH)) { try { hist = readJSON(HISTORY_PATH); } catch (e) { hist = []; } }
  hist.unshift(record);
  writeJSON(HISTORY_PATH, hist.slice(0, 200), 1);

  if (!dry_run) {
    cfg.last_run_date = now_tehran().strftime('%Y-%m-%d');
    cfg.last_run_ts = Date.now() / 1000;
    save_config(cfg);
  }
  return { ok: true, signals: items.length, message: text, results, report: path.basename(p), symbols: items.map((r) => r.symbol) };
}

function history(limit = 20) {
  if (!exists(HISTORY_PATH)) return [];
  try { return readJSON(HISTORY_PATH).slice(0, limit); } catch (e) { return []; }
}

// ----------------------------------------------------------------------------
// زمان‌بند
// ----------------------------------------------------------------------------
let _sched_started = false;
let _timer = null;

async function _scheduler_tick() {
  try {
    const cfg = load_config();
    if (cfg.enabled) {
      const now = now_tehran();
      const today = now.strftime('%Y-%m-%d');
      const [hh, mm] = String(cfg.time || '09:30').split(':').slice(0, 2).map((x) => parseInt(x, 10));
      const due = (now.hour > hh) || (now.hour === hh && now.minute >= mm);
      const weekday_ok = (cfg.weekdays || [0, 1, 2, 3, 4, 5, 6]).includes(now.weekday());
      if (due && weekday_ok && cfg.last_run_date !== today) await run_once();
    }
  } catch (e) { console.log(`[alerts] خطا در زمان‌بند: ${e.message || e}`); }
}

function start_scheduler() {
  if (_sched_started) return;
  _sched_started = true;
  _timer = setInterval(() => { _scheduler_tick().catch(() => {}); }, 30000);
  if (_timer.unref) _timer.unref();
  console.log('[alerts] زمان‌بند فعال شد');
}

module.exports = {
  DEFAULT_CONFIG, LOG_HTML, CONFIG_PATH, HISTORY_PATH, TEHRAN_TZ, TehranTime, now_tehran, tzParts,
  _merge, load_config, save_config, public_config, next_run_info,
  build_scan, select_signals, build_message, build_html,
  send_telegram, send_bale, send_webhook, send_email, dispatch, run_once, history, start_scheduler,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const dry = argv.includes('--dry-run');
  if (argv.includes('--once')) {
    let mkt = null;
    argv.forEach((a, i) => { if (a === '--market' && i + 1 < argv.length) mkt = argv[i + 1]; });
    run_once(true, mkt, dry).then((res) => { console.log(res.message); console.log('\nنتیجه ارسال:', res.results); })
      .catch((e) => { console.error('[alerts]', e.message || e); process.exit(1); });
  } else if (argv.includes('--daemon')) {
    start_scheduler();
    setInterval(() => {}, 3600000);
  } else {
    console.log('استفاده:  node app/alerts.js --once [--market tse|global] [--dry-run]   یا   --daemon');
  }
}
