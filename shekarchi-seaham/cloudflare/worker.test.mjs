import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from './worker.mjs';
function setup(){const store=new Map();return {SITE_PASSWORD:'test-only',DATA:{async list(){return {keys:[...store.keys()].map(name=>({name})),list_complete:true};},async get(k){return store.has(k)?JSON.parse(store.get(k)):null;},async put(k,v){store.set(k,v);}},ASSETS:{fetch:async()=>new Response(fs.readFileSync('public/index.html','utf8'))}};}
function req(path,options={}){return new Request('https://test.example'+path,{...options,headers:{Authorization:'Basic '+btoa('admin:test-only'),...options.headers}});}
test('separate worker config has no OptiBid domain, KV or routes',()=>{const cfg=JSON.parse(fs.readFileSync('wrangler.jsonc'));assert.equal(cfg.name,'shekarchi-seaham');assert.equal(cfg.routes,undefined);assert.equal(cfg.r2_buckets,undefined);assert.equal(cfg.kv_namespaces,undefined);});
test('password-free reads are public, writes blocked; configured password still protects API',async()=>{
 const env=setup();delete env.SITE_PASSWORD;
 for(const p of ['/', '/api/symbols', '/api/report?market=global&symbol=BTCUSDT'])assert.equal((await worker.fetch(new Request('https://test.example'+p),env)).status,200);
 for(const p of ['/api/import','/api/import_delete'])assert.equal((await worker.fetch(new Request('https://test.example'+p,{method:'POST',body:'{}'}),env)).status,403);
 assert.equal((await worker.fetch(new Request('https://test.example/api/symbols'),setup())).status,401);
});
test('home is Shekarchi, not OptiBid',async()=>{const r=await worker.fetch(req('/'),setup());assert.equal(r.status,200);const text=await r.text();assert.match(text,/شکارچی/);assert.doesNotMatch(text,/OptiBid/i);});
test('BTC retains USDT and warns about stale data; no simulated symbols',async()=>{const env=setup();let r=await worker.fetch(req('/api/report?market=global&symbol=BTCUSDT'),env);assert.equal(r.status,200);const d=await r.json();assert.equal(d.currency,'USDT');assert.equal(d.range.slots,549);assert.equal(d.last_candle,'2026-10-31');assert.equal(d.source,'imported');assert.equal(d.stale,true);assert.equal(d.analysis.action_display,'UNVERIFIED');r=await worker.fetch(req('/api/scan?market=tse'),env);assert.equal(r.status,200);assert.ok((await r.json()).rows.every(x=>x.source==='imported'));});
test('CSV import survives requests and delete masks bundled seed',async()=>{const env=setup();const text=fs.readFileSync('../bourse-ai-node/exports/BTCUSDT-1d-2025-05_to_2026-10.csv','utf8');const post=(p,body)=>worker.fetch(req(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);let r=await post('/api/import',{market:'global',symbol:'TEST',text,currency:'USDT'});assert.equal(r.status,200);assert.equal((await r.json()).rows,549);r=await worker.fetch(req('/api/report?market=global&symbol=TEST'),env);assert.equal(r.status,200);await post('/api/import_delete',{market:'global',symbol:'BTCUSDT'});assert.equal((await worker.fetch(req('/api/report?market=global&symbol=BTCUSDT'),env)).status,404);});
test('rejects HTML symbols, cross-origin writes, oversized payloads',async()=>{const env=setup();for(const [body,headers,status] of [[{symbol:'<script>',market:'tse'},{},400],[{symbol:'A'},{Origin:'https://evil.example'},403],[{text:'x'.repeat(1024*1024)},{},413]]){const r=await worker.fetch(req('/api/import',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}),env);assert.equal(r.status,status);}});
test('unsupported features fail explicitly',async()=>{for(const [p,status]of [['/api/alerts',501],['/api/portfolio',200]])assert.equal((await worker.fetch(req(p),setup())).status,status);});

test('without any storage binding, home and analysis work; writes cannot pretend success',async()=>{
 const env=setup();delete env.DATA;delete env.SITE_PASSWORD;
 for(const p of ['/', '/api/symbols', '/api/health', '/api/scan?market=tse', '/api/report?market=global&symbol=BTCUSDT']) assert.equal((await worker.fetch(new Request('https://test.example'+p),env)).status,200);
 const caps=await (await worker.fetch(req('/api/capabilities'),env)).json();assert.equal(caps.storage_enabled,false);assert.equal(caps.public_read_only,true);
 env.SITE_PASSWORD='test-only';assert.equal((await worker.fetch(req('/api/import',{method:'POST',body:'{}'}),env)).status,503);
});
test('public CSV analysis works without KV or login and does not persist',async()=>{
 const env=setup();delete env.SITE_PASSWORD;delete env.DATA;
 const text=fs.readFileSync('../bourse-ai-node/exports/BTCUSDT-1d-2025-05_to_2026-10.csv','utf8');
 const r=await worker.fetch(new Request('https://test.example/api/analyze',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://test.example'},body:JSON.stringify({market:'global',symbol:'BTCUSDT',currency:'USDT',text})}),env);
 assert.equal(r.status,200);const d=await r.json();assert.equal(d.persisted,false);assert.equal(d.report.currency,'USDT');assert.equal(d.rows,549);
});
test('account service fails explicitly if D1 is not provisioned',async()=>{const env=setup();delete env.SITE_PASSWORD;const r=await worker.fetch(new Request('https://test.example/api/auth/me'),env);assert.equal(r.status,503);});

test('crypto entry is only in the top market selector',()=>{
 const html=fs.readFileSync('public/index.html','utf8');
 assert.equal((html.match(/data-market="crypto"/g)||[]).length,1);
 assert.ok(!html.includes('data-tab="crypto"'));
 assert.ok(html.indexOf('data-market="global"')<html.indexOf('data-market="crypto"'));
 const app=fs.readFileSync('public/static/app.js','utf8');assert.ok(app.includes("if (S.market === 'crypto') S.tab='crypto'"));
});

test('top crypto dropdown contains exactly the requested personal links',async()=>{
 const {cryptoCatalog}=await import('./crypto.mjs');const html=fs.readFileSync('public/index.html','utf8');
 const links=[...html.matchAll(/href="#crypto\/([A-Z0-9]+)"/g)].map(x=>x[1]);assert.deepEqual(links,cryptoCatalog.map(a=>a.ticker));
 assert.ok(html.includes('aria-controls="crypto-dropdown-menu"'));assert.ok(html.includes('aria-expanded="false"'));
});

test('crypto menu fails closed and homepage references content-versioned assets',()=>{
 const html=fs.readFileSync('public/index.html','utf8');
 assert.match(html,/id="crypto-dropdown-menu" hidden style="display:none"/);
 const urls=[...html.matchAll(/(?:src|href)="(\/static\/[^\"]+\.(?:js|css))"/g)].map(m=>m[1]);
 assert.ok(urls.length>=5);for(const url of urls){assert.match(url,/-[a-f0-9]{12}\.(js|css)$/);assert.ok(fs.existsSync('public'+url));}
});

test('global market opens commodities instead of an empty scanner',async()=>{
 const app=fs.readFileSync('public/static/app.js','utf8');assert.ok(app.includes("if(S.market==='global') S.tab='commodities'"));
 const {assets}=await import('./tgju.mjs');assert.deepEqual(assets.filter(a=>a.category==='commodity').map(a=>a.id),['nickel','cobalt','brent','silver','copper']);
});
