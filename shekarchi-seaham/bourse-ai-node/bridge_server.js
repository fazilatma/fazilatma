#!/usr/bin/env node
'use strict';
/*
 * سرور واسط (Bridge) — روی سیستم خودتان اجرا کنید، نه روی سرور برنامه (پورت ۱:۱ از bridge_server.py)
 * اگر TSETMC از سیستم شما باز می‌شود ولی از سرور برنامه نه، این اسکریپت داده را از
 * اینجا می‌گیرد و به‌صورت CSV ساده در اختیار برنامه می‌گذارد.
 *
 * اجرا:
 *     node bridge_server.js                                # پورت ۸۸۹۹
 *     node bridge_server.js --port 9000 --proxy http://127.0.0.1:8080
 *
 * سپس در تب «اتصال به منبع داده» مقدار زیر را در «منبع دلخواه CSV» بگذارید:
 *     http://127.0.0.1:8899/history?symbol={symbol}
 *
 * مسیرها:
 *     /history?symbol=فولاد   → CSV: تاریخ,باز,بیشترین,کمترین,پایانی,حجم
 *     /health                 → وضعیت
 */
const http = require('http');
const { httpRequest } = require('./app/http');

const ARGS = { port: 8899, host: '0.0.0.0', proxy: '',
                ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36' };
process.argv.slice(2).forEach((a, i, arr) => {
  if (a === '--port') ARGS.port = Number(arr[i + 1]);
  else if (a === '--host') ARGS.host = arr[i + 1];
  else if (a === '--proxy') ARGS.proxy = arr[i + 1];
  else if (a === '--ua') ARGS.ua = arr[i + 1];
});

const KNOWN_INS = {
  'فولاد': '46348559193224090', 'فملی': '35425587644337450',
  'شپنا': '7745894403636165', 'خودرو': '65883838195688438',
  'وبملت': '778253364357513', 'همراه': '22844681877462641',
  'کگل': '35700344742885862', 'کچاد': '38080169274442343',
  'شبندر': '39766323435458574', 'شفن': '35339580192109486',
};

async function get(url, timeout = 15) {
  const r = await httpRequest(url, { headers: { 'User-Agent': ARGS.ua, Accept: 'application/json,text/plain,*/*', Referer: 'https://www.tsetmc.com/' }, timeout, proxy: ARGS.proxy });
  return r.text;
}

async function ins_code(symbol) {
  if (symbol in KNOWN_INS) return KNOWN_INS[symbol];
  const js = JSON.parse(await get('https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/' + encodeURIComponent(symbol)));
  const items = js.instrumentSearch || [];
  if (!items.length) throw new Error('نماد پیدا نشد');
  const code = String(items[0].insCode);
  KNOWN_INS[symbol] = code;
  return code;
}

/** خروجی CSV از TSETMC (CDN جدید، در صورت خطا نسخه قدیم) */
async function history_csv(symbol) {
  const errors = [];
  try {
    const code = await ins_code(symbol);
    const js = JSON.parse(await get(`https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/${code}/0`));
    const rows = js.closingPriceDaily || [];
    const lines = ['تاریخ,باز,بیشترین,کمترین,پایانی,حجم'];
    for (const r of rows) {
      const d = String(r.dEven || '');
      const c = r.pClosing || r.pDrCotVal;
      if (!c) continue;
      lines.push(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)},${r.priceFirst},${r.priceMax},${r.priceMin},${c},${r.qTotTran5J || 0}`);
    }
    if (lines.length > 5) return lines.join('\n');
    errors.push('cdn: پاسخ خالی');
  } catch (e) { errors.push(`cdn: ${e.name || 'Error'}: ${e.message || e}`); }

  try {  // نسخه قدیم
    const code = await ins_code(symbol);
    const txt = await get(`http://old.tsetmc.com/tsev2/chart/data/Financial.aspx?i=${code}&t=ph&a=1`);
    const lines = ['تاریخ,باز,بیشترین,کمترین,پایانی,حجم'];
    for (const chunk of txt.split('\r').join('').split(';')) {
      const p = chunk.trim().split(',').filter((x) => x.trim());
      if (p.length >= 5) lines.push([p[0], ...p.slice(1, 6)].join(','));
    }
    if (lines.length > 5) return lines.join('\n');
    errors.push('old: پاسخ خالی');
  } catch (e) { errors.push(`old: ${e.name || 'Error'}: ${e.message || e}`); }

  throw new Error(errors.join(' | '));
}

function send(res, body, code = 200, ctype = 'text/csv; charset=utf-8') {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(code, { 'Content-Type': ctype, 'Content-Length': buf.length, 'Access-Control-Allow-Origin': '*' });
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  console.log('[bridge]', req.method, u.pathname + u.search);
  if (u.pathname === '/' || u.pathname === '/health') {
    return send(res, JSON.stringify({ ok: true, service: 'tsetmc-bridge', time: new Date().toISOString(), usage: '/history?symbol=فولاد', proxy: !!ARGS.proxy }), 200, 'application/json; charset=utf-8');
  }
  if (u.pathname === '/history') {
    const sym = (u.searchParams.get('symbol') || '').trim();
    if (!sym) return send(res, 'خطا: پارامتر symbol لازم است', 400);
    try { return send(res, await history_csv(sym)); }
    catch (e) { return send(res, `خطا: ${e.message || e}`, 502, 'text/plain; charset=utf-8'); }
  }
  return send(res, 'not found', 404, 'text/plain; charset=utf-8');
});

server.listen(ARGS.port, ARGS.host, () => {
  console.log(`Bridge running on http://${ARGS.host}:${ARGS.port}  (مثال: http://127.0.0.1:${ARGS.port}/history?symbol=فولاد)`);
});
module.exports = { server, history_csv };
