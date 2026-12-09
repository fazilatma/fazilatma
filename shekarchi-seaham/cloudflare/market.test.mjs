import {test} from 'node:test';import assert from 'node:assert/strict';import {getPlatformProxy} from 'wrangler';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {validate,portfolio,download,runDaily,savedPortfolio,universe} from './market.mjs';
const now=Date.UTC(2026,10,30,1)/1000;
const bars=Array.from({length:300},(_,i)=>[Math.floor(now/86400)*86400-(300-i)*86400,100,102,99,101,10000]);
test('strict prices; unfinished crypto candle removed',async()=>{
 assert.throws(()=>validate([[now+10,1,2,1,2,4]],now));
 const raw=bars.map(r=>[r[0]*1000,...r.slice(1), (r[0]+86400)*1000-1]);raw.push([now*1000,100,102,99,101,50,(now+86400)*1000]);
 const d=await download({symbol:'BTCUSDT',market:'global',provider:'binance'},now,async()=>Response.json(raw));assert.equal(d.rows,300);assert.equal(d.last_date,bars.at(-1)[0]);
});
test('raw equities and stale crypto cannot receive allocation',()=>{
 const data=[{symbol:'X',market:'tse',adjustment:'raw_unverified_corporate_actions',updated:now,candles:bars,asset_class:'equity',sector:'x'}];
 const p=portfolio(data,'tse',now);assert.equal(p.plan.rows.length,0);assert.equal(p.plan.cash_reserve,100);assert.match(p.excluded[0].reasons.join(' '),/تعدیل/);
 assert.equal(portfolio([{...data[0],market:'global',updated:now-200000}], 'global',now).plan.rows.length,0);
});
test('D1 cron deduplicates, records provider failure, keeps old history and expires portfolio',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'she-market-'));const configPath=path.join(dir,'wrangler.json');fs.writeFileSync(configPath,JSON.stringify({name:'market-test',compatibility_date:'2026-12-01',d1_databases:[{binding:'ACCOUNTS',database_name:'test',database_id:'local-test-only'}]}));
 const proxy=await getPlatformProxy({configPath,persist:false});try{
 const db=proxy.env.ACCOUNTS;for(const sql of fs.readFileSync('migrations/0002_market.sql','utf8').split(';').filter(s=>s.trim()))await db.prepare(sql).run();
 let calls=0;const fetcher=async(url)=>{calls++;if(url.includes('api.kraken.com'))return Response.json({error:[],result:{PAIR:bars.map(r=>[r[0],...r.slice(1,5),100,r[5],10]),last:now}});if(url.includes('GetInstrumentSearch'))return Response.json({instrumentSearch:[{lVal18AFC:decodeURIComponent(url.split('/').at(-1)),insCode:'123'}]});if(url.includes('GetClosingPriceDailyList'))return Response.json({closingPriceDaily:bars.map(r=>({dEven:new Date(r[0]*1000).toISOString().slice(0,10).replaceAll('-',''),priceFirst:r[1],priceMax:r[2],priceMin:r[3],pClosing:r[4],qTotTran5J:r[5]}))});return Response.json(bars.map(r=>[r[0]*1000,...r.slice(1),(r[0]+86400)*1000-1]));};
 const event={cron:'30 1 * * *',scheduledTime:now*1000};await runDaily(proxy.env,event,fetcher);await runDaily(proxy.env,event,fetcher);assert.equal(calls,universe.filter(a=>a.provider!=='tsetmc').length+6);
 assert.equal((await db.prepare('SELECT count(*) AS n FROM market_series').first()).n,universe.length);
 assert.equal((await db.prepare('SELECT status FROM market_runs').first()).status,'success');
 const before=await db.prepare('SELECT payload FROM market_series').first();
 await runDaily(proxy.env,{...event,scheduledTime:(now+86400)*1000},async()=>{throw Error('blocked');});assert.deepEqual(await db.prepare('SELECT payload FROM market_series').first(),before);
 assert.equal((await db.prepare('SELECT status FROM market_runs ORDER BY started DESC').first()).status,'failed');
 assert.equal((await savedPortfolio(proxy.env,'global',now+4*86400)).plan.rows.length,0);
 }finally{await proxy.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});
test('Daily markets at 05:00 Tehran and TGJU hourly',()=>{
 const config=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8'));
 assert.deepEqual(config.triggers.crons,['30 1 * * *','30 * * * *']);
 const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(Date.UTC(2026,11,5,1,30)));
 assert.equal(time,'05:00');
});

test('crypto catalog matches requested 24 assets and never creates USDT/USDT',async()=>{
 const {cryptoCatalog,cryptoUniverse,cryptoListing}=await import('./crypto.mjs');
 assert.equal(cryptoCatalog.length,24);assert.equal(cryptoUniverse.length,23);
 assert.deepEqual(cryptoCatalog.map(a=>a.ticker),['BTC','ETH','USDT','DOGE','XRP','TRX','DASH','XLM','ADA','LTC','DOT','LINK','SOL','AVAX','XVG','ICX','ZEC','LSK','STEEM','XMR','VET','EOS','BCH','BNB']);
 assert.ok(!cryptoUniverse.some(a=>a.symbol==='USDTUSDT'));
 const asset=cryptoUniverse.find(a=>a.ticker==='ETH');let url;
 const data=await download(asset,now,async u=>{url=u;return Response.json({error:[],result:{ETHUSD:bars.map(r=>[r[0],...r.slice(1,5),100,r[5],10]),last:now}});});
 assert.ok(url.includes('pair=ETHUSD'));assert.equal(data.source_id,'ETHUSD');assert.equal(data.market,'crypto');assert.equal(data.name,'اتریوم');
 const listing=cryptoListing([data],[{started:now,payload:[{market:'crypto',symbol:'XMRUSD',ok:false,error:'unsupported'}]}]);
 assert.ok(listing.find(a=>a.ticker==='ETH').available);assert.equal(listing.find(a=>a.ticker==='XMR').available,false);assert.equal(listing.find(a=>a.ticker==='XMR').last_attempt.error,'unsupported');
 await assert.rejects(download(asset,now,async()=>Response.json({code:-1121,msg:'Invalid symbol'})),/kraken_/);
 assert.ok(cryptoListing([]).every(a=>!a.available));
});

test('Kraken uses volume column 6 and discards unfinished daily bars',async()=>{
 const asset={ticker:'BTC',symbol:'BTCUSD',market:'crypto',provider:'kraken',currency:'USD'};
 let url;const raw=bars.map(r=>[r[0],...r.slice(1,5),999,r[5],7]);raw.push([now,100,102,99,101,999,8,7]);
 const d=await download(asset,now,async u=>{url=u;return Response.json({error:[],result:{XXBTZUSD:raw,last:now}});});
 assert.ok(url.includes('pair=XBTUSD'));assert.equal(d.candles.length,300);assert.equal(d.candles[0][5],10000);assert.equal(d.currency,'USD');
 await assert.rejects(download(asset,now,async()=>Response.json({error:['EQuery:Unknown asset pair']})),/Unknown asset pair/);
});
