const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const INDEX_PATH = path.join(__dirname, 'index.php');

function getParts() {
  const content = fs.readFileSync(INDEX_PATH, 'utf8');
  const htmlStart = content.indexOf('<!DOCTYPE html>');
  const html = htmlStart !== -1 ? content.slice(htmlStart) : content;

  const manifestMatch = content.match(/<<<'MMDS_MANIFEST'\s*([\s\S]*?)\s*MMDS_MANIFEST;/);
  const manifest = manifestMatch ? manifestMatch[1] : '{}';

  const swMatch = content.match(/<<<'MMDS_SW'\s*([\s\S]*?)\s*MMDS_SW;/);
  const sw = swMatch ? swMatch[1] : '';

  return { html, manifest, sw };
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = url.parse(req.url, true);
  const m = parsedUrl.query.mmds || '';

  const { html, manifest, sw } = getParts();

  if (m === 'manifest') {
    res.writeHead(200, {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'public, max-age=86400'
    });
    res.end(manifest);
    return;
  }

  if (m === 'sw' || parsedUrl.pathname.endsWith('/sw.js')) {
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': './'
    });
    res.end(sw);
    return;
  }

  if (m === 'update') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      success: true,
      latest_commit: 'da14840',
      current_commit: 'da14840',
      update_available: false,
      message: 'سامانه در آخرین نسخه بروزرسانی قرار دارد.'
    }));
    return;
  }

  if (m === 'auth' || parsedUrl.pathname.endsWith('/auth.php')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      success: true,
      user: { id: 1, phone: '09120000000', name: 'کاربر آزمایشی MMDS' },
      message: 'سرویس احراز هویت متصل است.'
    }));
    return;
  }

  // Default: serve the full HTML web application
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache'
  });
  res.end(html);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`MMDS Preview Server listening on http://0.0.0.0:${PORT}`);
});
