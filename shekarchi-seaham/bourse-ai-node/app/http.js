'use strict';
/*
 * لایهٔ شبکه — فقط ماژول‌های استاندارد Node (http/https/net/tls)
 *  - httpRequest(): GET/POST با تایم‌اوت سخت، هدر دلخواه، و پروکسی HTTP (برای https از تونل CONNECT)
 *    خطاها شبیه urllib پایتون نام‌گذاری می‌شوند (HTTPError / TimeoutError) تا پیام‌های رابط کاربری آشنا بمانند
 *  - smtpSend(): کلاینت SMTP مینیمال (STARTTLS یا SMTPS، AUTH LOGIN) — جایگزین smtplib پایتون برای کانال ایمیل
 */
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

class HTTPError extends Error { constructor(status, message, url) { super(`HTTP Error ${status}: ${message}`); this.name = 'HTTPError'; this.status = status; this.url = url; } }
class TimeoutError extends Error { constructor(msg = 'timed out') { super(msg); this.name = 'TimeoutError'; } }
class URLError extends Error { constructor(msg) { super(msg); this.name = 'URLError'; } }

function readBody(req, res, hardTimeoutMs) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let done = false;
    const finish = (fn) => { if (done) return; done = true; clearTimeout(timer); fn(); };
    const timer = setTimeout(() => { req.destroy(); finish(() => reject(new TimeoutError('timed out'))); }, hardTimeoutMs);
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => finish(() => resolve(Buffer.concat(chunks))));
    res.on('error', (e) => { req.destroy(); finish(() => reject(e)); });
    req.on('error', (e) => finish(() => reject(e)));
  });
}

/** ایجاد سوکت از طریق پروکسی: برای http درخواست مستقیم به پروکسی، برای https تونل CONNECT */
function connectViaProxy(parsed, proxyUrl, timeoutMs) {
  return new Promise((resolve, reject) => {
    const px = new URL(proxyUrl);
    const target = `${parsed.hostname}:${parsed.port || (parsed.protocol === 'https:' ? 443 : 80)}`;
    const req = http.request({ host: px.hostname, port: Number(px.port) || 80, method: 'CONNECT', path: target,
                               headers: { Host: target }, timeout: timeoutMs });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(new URLError(`proxy CONNECT failed: ${res.statusCode}`)); return; }
      resolve(socket);
    });
    req.on('timeout', () => { req.destroy(); reject(new TimeoutError('proxy CONNECT timed out')); });
    req.on('error', (e) => reject(e));
    req.end();
  });
}

/**
 * درخواست HTTP — گزینه‌ها: method, headers, body (Buffer|string), timeout (ثانیه), proxy ('' = بدون پروکسی محیط)
 * برمی‌گرداند: { status, headers, text, buffer }
 */
async function httpRequest(url, opts = {}) {
  const { method = 'GET', headers = {}, body = null, timeout = 8, proxy = '' } = opts;
  const parsed = new URL(url);
  const isHttps = parsed.protocol === 'https:';
  const timeoutMs = Math.max(1, Math.round(timeout * 1000));
  const bodyBuf = body === null || body === undefined ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));

  if (proxy) {
    const socket = await connectViaProxy(parsed, proxy, timeoutMs);
    if (isHttps) {
      const tlsSock = tls.connect({ socket, servername: parsed.hostname, rejectUnauthorized: false });
      return new Promise((resolve, reject) => {
        const req = https.request({ host: parsed.hostname, port: parsed.port || 443, method, path: parsed.pathname + parsed.search, headers, socket: tlsSock, timeout: timeoutMs, agent: false }, async (res) => {
          try { const buf = await readBody(req, res, timeoutMs); resolve(finish(res, buf, url)); } catch (e) { reject(e); }
        });
        wire(req, bodyBuf, reject);
      });
    }
    // http از طریق پروکسی: مسیر مطلق
    return new Promise((resolve, reject) => {
      const req = http.request({ host: parsed.hostname, port: parsed.port || 80, method, path: parsed.href, headers: { Host: parsed.host, ...headers }, socket, timeout: timeoutMs, agent: false }, async (res) => {
        try { const buf = await readBody(req, res, timeoutMs); resolve(finish(res, buf, url)); } catch (e) { reject(e); }
      });
      wire(req, bodyBuf, reject);
    });
  }

  const mod = isHttps ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request({ hostname: parsed.hostname, port: parsed.port || (isHttps ? 443 : 80), method,
                              path: parsed.pathname + parsed.search, headers, timeout: timeoutMs,
                              agent: false, rejectUnauthorized: false }, async (res) => {
      try { const buf = await readBody(req, res, timeoutMs); resolve(finish(res, buf, url)); } catch (e) { reject(e); }
    });
    wire(req, bodyBuf, reject);
  });

  function wire(req, b, reject) {
    req.on('timeout', () => { req.destroy(); reject(new TimeoutError('timed out')); });
    req.on('error', (e) => {
      if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') reject(new URLError(`<urlopen error [Errno -2] ${e.code === 'ENOTFOUND' ? 'Name or service not known' : 'Temporary failure in name resolution'}>`));
      else if (e.code === 'ECONNREFUSED') reject(new URLError('<urlopen error [Errno 111] Connection refused>'));
      else reject(e);
    });
    if (b) req.write(b);
    req.end();
  }
}

function finish(res, buf, url) {
  const status = res.statusCode || 0;
  if (status >= 400) throw new HTTPError(status, res.statusMessage || '', url);
  return { status, headers: res.headers, buffer: buf, text: buf.toString('utf8') };
}

async function httpGetText(url, opts = {}) { return (await httpRequest(url, { ...opts, method: 'GET' })).text; }
async function httpGetJSON(url, opts = {}) { return JSON.parse((await httpRequest(url, { ...opts, method: 'GET' })).text); }

// ----------------------------------------------------------------------------
// کلاینت SMTP مینیمال (جایگزین smtplib + email.mime پایتون)
// ----------------------------------------------------------------------------
function readLine(sock) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (d) => {
      buf += d.toString('latin1');
      const idx = buf.indexOf('\r\n');
      if (idx >= 0) { cleanup(); resolve(buf.slice(0, idx)); }
    };
    const onErr = (e) => { cleanup(); reject(e); };
    const timer = setTimeout(() => { cleanup(); reject(new TimeoutError('smtp read timed out')); }, 20000);
    const cleanup = () => { sock.removeListener('data', onData); sock.removeListener('error', onErr); clearTimeout(timer); sock.pause(); };
    sock.on('data', onData); sock.on('error', onErr); sock.resume();
  });
}

async function smtpExpect(sock, code, what) {
  // پاسخ‌های چندخطی SMTP: "250-..." تا "250 ..."
  let line = await readLine(sock);
  while (/^\d{3}-/.test(line)) line = await readLine(sock);
  if (!line.startsWith(String(code))) throw new Error(`SMTP ${what}: ${line}`);
  return line;
}
async function smtpCmd(sock, cmd, code, what) {
  sock.write(cmd + '\r\n', 'latin1');
  return smtpExpect(sock, code, what || cmd.split(' ')[0]);
}

/** ساخت پیام multipart/alternative مثل MIMEMultipart پایتون (هر دو بخش base64 utf-8) */
function buildMime(subject, from, to, plain, html) {
  const boundary = '===============' + crypto.randomBytes(8).toString('hex') + '==';
  const part = (type, content) =>
    `--${boundary}\r\nContent-Type: text/${type}; charset="utf-8"\r\nMIME-Version: 1.0\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(content, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')}\r\n`;
  const hdr = (name, value) => /[^\x00-\x7F]/.test(value)
    ? `${name}: =?utf-8?b?${Buffer.from(value, 'utf8').toString('base64')}?=\r\n` : `${name}: ${value}\r\n`;
  let msg = '';
  msg += `Content-Type: multipart/alternative; boundary="${boundary}"\r\nMIME-Version: 1.0\r\n`;
  msg += hdr('Subject', subject) + hdr('From', from) + hdr('To', to);
  msg += '\r\n';
  msg += part('plain', plain) + (html ? part('html', html) : '') + `--${boundary}--\r\n`;
  return msg;
}

/**
 * ارسال ایمیل — ch: {host, port, user, password, to ("a@x, b@y"), use_tls (true=STARTTLS، false=SMTPS)}
 */
async function smtpSend(ch, subject, plain, html = null) {
  const host = ch.host, port = Number(ch.port || 587);
  if (!(host && ch.user && ch.password && ch.to)) throw new Error('تنظیمات ایمیل کامل نیست (host/user/password/to)');
  const recipients = String(ch.to).split(',').map((x) => x.trim()).filter(Boolean);
  const msg = buildMime(subject, ch.user, ch.to, plain, html);

  const sock = await new Promise((resolve, reject) => {
    const s = net.connect({ host, port });
    s.setTimeout(20000, () => { s.destroy(); reject(new TimeoutError('smtp connect timed out')); });
    s.once('error', reject);
    s.once('connect', () => resolve(s));
  });
  try {
    await smtpExpect(sock, 220, 'greeting');
    if (ch.use_tls === false) {
      // SMTPS implicit TLS — ارتقای سوکت پیش از EHLO
      const t = await new Promise((resolve, reject) => { const x = tls.connect({ socket: sock, servername: host, rejectUnauthorized: false }, () => resolve(x)); x.once('error', reject); });
      return await dialogue(t, true);
    }
    return await dialogue(sock, false);
  } finally { try { sock.destroy(); } catch (e) { /* نادیده */ } }

  async function dialogue(s, alreadyTls) {
    let secure = s;
    if (!alreadyTls) {
      await smtpCmd(secure, `EHLO ${host}`, 250, 'EHLO');
      await smtpCmd(secure, 'STARTTLS', 220, 'STARTTLS');
      secure = await new Promise((resolve, reject) => { const x = tls.connect({ socket: s, servername: host, rejectUnauthorized: false }, () => resolve(x)); x.once('error', reject); });
    }
    await smtpCmd(secure, `EHLO ${host}`, 250, 'EHLO (tls)');
    await smtpCmd(secure, 'AUTH LOGIN', 334, 'AUTH');
    await smtpCmd(secure, Buffer.from(ch.user, 'utf8').toString('base64'), 334, 'AUTH user');
    await smtpCmd(secure, Buffer.from(ch.password, 'utf8').toString('base64'), 235, 'AUTH password');
    await smtpCmd(secure, `MAIL FROM:<${ch.user}>`, 250, 'MAIL FROM');
    for (const r of recipients) await smtpCmd(secure, `RCPT TO:<${r}>`, 250, 'RCPT TO');
    await smtpCmd(secure, 'DATA', 354, 'DATA');
    const dotStuffed = msg.replace(/\r?\n/g, '\r\n').replace(/(^|\r\n)\./g, '$1..');
    secure.write(dotStuffed + '\r\n.\r\n', 'utf8');
    await smtpExpect(secure, 250, 'DATA accept');
    try { await smtpCmd(secure, 'QUIT', 221, 'QUIT'); } catch (e) { /* سرور ممکن است ببندد */ }
    return 'email sent';
  }
}

module.exports = { httpRequest, httpGetText, httpGetJSON, smtpSend, buildMime, HTTPError, TimeoutError, URLError };
