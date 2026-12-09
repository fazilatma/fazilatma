import {createHash} from 'node:crypto';
import {cryptoCatalog} from '../crypto.mjs';
import {referenceChart} from './reference-chart.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src=path.resolve(root,'../bourse-ai-node');
fs.mkdirSync(path.join(root,'generated'),{recursive:true});
for(const name of ['py','analytics','ai','importer']) {
 let s=fs.readFileSync(path.join(src,'app',name+'.js'),'utf8');
 if(name==='py') {
  s=s.replace("const fs = require('fs');",'');
  s=s.slice(0,s.indexOf('function ensureDir('))+s.slice(s.indexOf('function isNum('));
  s=s.replace('  ensureDir, exists, isFile, readJSON, readText, writeJSON, writeJSONAtomic, removeFile,','');
 }
 if(name==='importer') {
  s=s.slice(0,s.indexOf('function sync_incoming('));
  s=s.replace("const fs = require('fs');",'').replace("const path = require('path');",'');
  s=s.replace('ensureDir, exists, readText, writeJSON, utcTimestamp','utcTimestamp');
  s+='\nexport {parse_text, resample_daily};\n';
 }
 s=s.replace(/const (\{[\s\S]*?\}) = require\('\.\/py'\);/,"import $1 from './py.mjs';");
 s=s.replace('module.exports = {','export {');
 if(s.includes('require(')) throw new Error('Unexpected Node dependency in '+name);
 fs.writeFileSync(path.join(root,'generated',name+'.mjs'),s);
}
fs.mkdirSync(path.join(root,'public/static'),{recursive:true});
for(const file of fs.readdirSync(path.join(root,'public/static')))if(/-[a-f0-9]{12}\.(js|css)$/.test(file))fs.unlinkSync(path.join(root,'public/static',file));
for(const file of ['app.js','chart.js','styles.css'])fs.copyFileSync(path.join(src,'static',file),path.join(root,'public/static',file));
let html=fs.readFileSync(path.join(src,'static/index.html'),'utf8');
html=html.replace('<body>','<body><div style="padding:12px;background:#fff7ed;color:#7c2d12;text-align:center">نسخه Cloudflare — داده واردشده، نه قیمت زنده. تاریخ آخرین کندل را بررسی کنید. تحلیل کمی است، نه توصیه سرمایه‌گذاری.</div>');
html=html.replace('<body>', '<body><a class=btn href=/account.html style="margin:12px">ثبت‌نام / ورود</a>');
html=html.replace('<button data-market="global">بازارهای جهانی</button>', '<button data-market="global">بازارهای جهانی</button><button data-market="crypto">ارزهای دیجیتال</button>');
const cryptoColumns=[cryptoCatalog.slice(0,12),cryptoCatalog.slice(12)];
html=html.replace('<button data-market="crypto">ارزهای دیجیتال</button>', '<div class="crypto-dropdown"><button data-market="crypto" aria-expanded="false" aria-controls="crypto-dropdown-menu">ارزهای دیجیتال ▾</button><nav id="crypto-dropdown-menu" hidden style="display:none" aria-label="انتخاب ارز دیجیتال"><div class="crypto-menu-heading"><strong>ارزهای دیجیتال</strong><span>انتخاب ارز و مشاهده صفحه تحلیل</span></div>'+cryptoColumns.map(group=>'<section class="crypto-menu-column"><h3>قیمت و تحلیل ارزهای دیجیتال</h3>'+group.map(a=>'<a href="#crypto/'+a.ticker+'"><span>'+a.name+'</span><small>'+a.ticker+'</small></a>').join('')+'</section>').join('')+'</nav></div>');
html=html.replace('<button data-tab="scanner"', '<button data-tab="reference">🌐 تحلیل بازار</button><button data-tab="scanner"');
html=html.replace('<script src="/static/app.js"></script>', '<script src="/static/reference-chart.js"></script><script src="/static/reference-ui.js"></script><script src="/static/crypto-ui.js"></script><script src="/static/app.js"></script>');
fs.copyFileSync(path.join(root,'crypto-ui.js'),path.join(root,'public/static/crypto-ui.js'));
fs.copyFileSync(path.join(root,'reference-ui.js'),path.join(root,'public/static/reference-ui.js'));
fs.writeFileSync(path.join(root,'public/index.html'),html);
fs.copyFileSync(path.join(root,'account.html'),path.join(root,'public/account.html'));
fs.copyFileSync(path.join(root,'account.js'),path.join(root,'public/static/account.js'));
let app=fs.readFileSync(path.join(root,'public/static/app.js'),'utf8');
app=app.replace('  setupSearch();','  setupCryptoNavigation();\n  setupSearch();');
app=app.replace("    S.market = b.dataset.market;", "    S.market = b.dataset.market;\n    if (S.market === 'crypto') S.tab='crypto'; else if(S.market==='global') S.tab='commodities'; else if(S.tab==='crypto'||S.tab==='crypto-profile'||S.tab==='commodities') S.tab='scanner';\n    S.report=null; S.filters.sector='all';\n    $$('#tabs button').forEach(x=>x.classList.toggle('active',x.dataset.tab===S.tab));");
app=app.replace("  if (S.tab === 'scanner')","  if (S.tab === 'crypto-profile') return renderCryptoProfile(view);\n  if (S.tab === 'crypto') return renderCrypto(view);\n  if (S.tab === 'reference'||S.tab === 'commodities') return renderReferenceMarket(view);\n  if (S.tab === 'scanner')");
app=app.replace("  if (S.tab === 'alerts') return renderAlerts(view);","  if (S.tab === 'alerts') { view.innerHTML = '<div class=card>هشدار خودکار در نسخه Workers هنوز فعال نیست.</div>'; return; }");
app=app.replace("  if (S.tab === 'sources') return renderSources(view);", "  if (S.tab === 'sources') { view.innerHTML='<div class=card><h2>وضعیت دریافت خودکار</h2><p>بورس، BTCUSDT و ارزهای دیجیتال هر روز ساعت ۰۵:۰۰ تهران؛ بخش تحلیل بازار TGJU به‌صورت ساعتی در رأس ساعت تهران دریافت می‌شود. تاریخ واقعی کندل‌ها ممکن است به‌دلیل تعطیلی یا تأخیر منبع متفاوت باشد. نتیجه اجرا و تاریخ کندل مهم است، نه صرف روشن بودن زمان‌بند.</p><pre id=autoStatus style=white-space:pre-wrap></pre></div>'; api('/api/automation').then(d=>{const el=document.getElementById('autoStatus');if(el)el.textContent=JSON.stringify(d,null,2);}).catch(e=>{const el=document.getElementById('autoStatus');if(el)el.textContent=e.message;}); return; }");
app=app.replace("  if (S.tab === 'quick') return renderQuick(view);","  if (S.tab === 'quick') { view.innerHTML='<div class=card>در نسخه Workers از تب ورود داده واقعی، CSV کامل وارد کنید.</div>'; return; }");
app=app.replace("    const h = await api('/api/health');","    const h = await api('/api/health'); if(h.mode === 'imported-only') { $('#dataPill').textContent='داده روزانه و CSV — تاریخ آخرین کندل را بررسی کنید'; return; }");
// Public analysis is transient: no shared write, no authentication dependency.
app=app.replace("fetch('/api/import',", "fetch('/api/analyze',");
app=app.replace('JSON.stringify({ market: S.market, symbol, text })', "JSON.stringify({ market: S.market, symbol, text, currency: document.getElementById('csvCurrency').value })");
app=app.replace('<input type="file" id="impFile"', '<label>واحد قیمت <select id="csvCurrency"><option>ریال</option><option>تومان</option><option>USD</option><option>USDT</option></select></label><span>تحلیل موقت؛ فایل در سرور ذخیره نمی‌شود.</span><input type="file" id="impFile"');
app=app.replace("      if (!res.ok) throw new Error(js.error || 'خطا');", "      if (!res.ok) throw new Error(js.error || 'خطا'); if(js.report) { S.report=js.report; drawSymbol(document.getElementById('view'),js.report); return; }");
app=app.replace('حداکثر ۳۵% روی یک نماد','حداکثر ۲۰٪ روی یک نماد');
fs.writeFileSync(path.join(root,'public/static/app.js'),app);
// No private credentials, simulated caches or unknown imported names are bundled.
const seed={};
for(const symbol of ['تاپیکو','شغدیر','فملی']) {
 const p=path.join(src,'data/imported',`tse__${symbol}.json`);
 if(fs.existsSync(p))seed[`tse/${symbol}`]={...JSON.parse(fs.readFileSync(p,'utf8')),name:symbol,currency:'تومان'};
}
const {parse_text}=await import('../generated/importer.mjs');
const btc=path.join(src,'exports/BTCUSDT-1d-2025-05_to_2026-10.csv');
if(fs.existsSync(btc)) {const {candles,stats}=parse_text(fs.readFileSync(btc,'utf8'));seed['global/BTCUSDT']={...stats,candles,symbol:'BTCUSDT',name:'Bitcoin / Tether',market:'global',currency:'USDT',provider:'Binance Spot',updated:0};}
fs.writeFileSync(path.join(root,'generated/seed.mjs'),'export default '+JSON.stringify(seed)+';\n');
console.log('Built standalone Shekarchi assets and pure analysis modules (no OptiBid/OpenNext).');
// Reference profiles use the existing dependency-free candle renderer without invented volume.
const chartPath=path.join(root,'public/static/chart.js');
let chart=fs.readFileSync(chartPath,'utf8');
chart=chart.replace("window.addEventListener('resize', () => this.render());", "this._resize=()=>{if(this.host.isConnected)this.render();else this.destroy();}; window.addEventListener('resize',this._resize);");
chart=chart.replace('    _bind() {', "    destroy() { window.removeEventListener('resize',this._resize); this.data=null; }\n    _bind() {");
chart=chart.replace("Math.round(d.volume[i] || 0).toLocaleString('en-US')", "d.volume[i]==null?'—':Math.round(d.volume[i]).toLocaleString('en-US')");
fs.writeFileSync(chartPath,chart);
fs.writeFileSync(path.join(root,'public/static/reference-chart.js'),referenceChart(chart));
fs.appendFileSync(path.join(root,'public/static/styles.css'),`\n.ref-page{max-width:1400px;margin:auto;padding:16px}.ref-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.ref-panel{padding:20px;margin:16px 0;min-width:0}.ref-panel h3{margin:0 0 16px}.ref-panel p{line-height:1.9}.ref-nav{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}.ref-nav [aria-pressed=true]{background:#e0f2fe;color:#0369a1;border-color:#38bdf8}.ref-nav button:disabled{opacity:.45;cursor:not-allowed}.ref-table{overflow:auto}.ref-table table{width:100%;border-collapse:collapse;white-space:nowrap}.ref-table td,.ref-table th{padding:12px;border-bottom:1px solid #dce5ef;text-align:right}.ref-warning{color:#b45309;background:#fffbeb;padding:12px;border-radius:8px}@media(max-width:760px){.ref-grid{grid-template-columns:1fr}.ref-page{padding:4px}.ref-panel{padding:12px}}\n`);

fs.appendFileSync(path.join(root,'public/static/styles.css'),`
.ref-indicators{width:min(560px,calc(100vw - 32px));max-height:80vh;overflow:auto;padding:22px;border:1px solid #cbd5e1;border-radius:16px;background:#fff;color:#24374c;box-shadow:0 24px 80px #0f172a33}.ref-indicators::backdrop{background:#0f172a66}.ref-indicators>input{width:100%;padding:12px;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px}.ref-indicator-row{display:flex;gap:12px;align-items:center;padding:16px 4px;border-bottom:1px solid #e2e8f0;cursor:pointer}.ref-indicator-row input{width:18px;height:18px;flex-shrink:0}.ref-indicator-row strong{display:block;direction:ltr;text-align:right}.ref-indicator-row small{display:block;color:#64748b;line-height:1.8;margin-top:5px}.ref-indicator-row:has(input:disabled){background:#f8fafc;cursor:not-allowed}
`);

fs.appendFileSync(path.join(root,'public/static/styles.css'),`
header.top .top-inner{position:relative}#marketSeg{overflow:visible;position:static}.crypto-dropdown{position:static}.crypto-dropdown>button{white-space:nowrap}#crypto-dropdown-menu{display:none;position:absolute;top:100%;left:18px;right:18px;box-sizing:border-box;background:#fff;border:1px solid #dce5ef;border-top:3px solid #e7a029;border-radius:0 0 12px 12px;box-shadow:0 16px 40px #16324f26;z-index:200;grid-template-columns:minmax(160px,0.7fr) repeat(2,minmax(0,1fr));max-height:72vh;overflow:auto;text-align:right}.crypto-dropdown.is-open #crypto-dropdown-menu{display:grid}.crypto-menu-heading{padding:32px 24px;background:#f8fafc;display:flex;flex-direction:column;gap:14px;color:#23415c}.crypto-menu-heading strong{font-size:20px}.crypto-menu-heading span{font-size:12px;color:#64748b;line-height:2}.crypto-menu-column{padding:18px 26px;border-inline-start:1px solid #e2e8f0}.crypto-menu-column h3{font-size:13px;color:#64748b;padding-bottom:12px;border-bottom:1px dotted #cbd5e1;margin:0 0 8px}#crypto-dropdown-menu a{display:flex;align-items:center;gap:10px;padding:8px 6px;border-radius:5px;color:#334155;font-size:13px;text-decoration:none}#crypto-dropdown-menu a:before{content:'●';color:#eda31c;font-size:10px}#crypto-dropdown-menu a:hover,#crypto-dropdown-menu a:focus-visible{background:#fff4e5;color:#92400e;outline:1px solid #f7d99f}#crypto-dropdown-menu small{margin-inline-start:auto;color:#94a3b8;font-size:11px;direction:ltr}@media(max-width:650px){#crypto-dropdown-menu{left:8px;right:8px;grid-template-columns:repeat(2,minmax(0,1fr));max-height:65vh}.crypto-menu-heading{grid-column:1/-1;padding:12px 16px}.crypto-menu-heading span{display:none}.crypto-menu-column{padding:12px 8px}.crypto-menu-column h3{font-size:11px}#crypto-dropdown-menu a{padding:9px 2px;font-size:12px}}
`);

// Content-address browser assets so old CSS/JS cannot be paired with new HTML.
const indexPath=path.join(root,'public/index.html');
let versionedHTML=fs.readFileSync(indexPath,'utf8');
versionedHTML=versionedHTML.replace(/(?:src|href)="(\/static\/[^"?]+\.(?:js|css))"/g,(attribute,url)=>{
 const file=path.join(root,'public',url.slice(1));const content=fs.readFileSync(file);
 const hash=createHash('sha256').update(content).digest('hex').slice(0,12);
 const versioned=url.replace(/\.(js|css)$/,'-'+hash+'.$1');fs.copyFileSync(file,path.join(root,'public',versioned.slice(1)));
 return attribute.replace(url,versioned);
});
fs.writeFileSync(indexPath,versionedHTML);
