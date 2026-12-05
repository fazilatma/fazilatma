import {test} from 'node:test';import assert from 'node:assert/strict';import {getPlatformProxy} from 'wrangler';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {validate,portfolio,download,runDaily,savedPortfolio} from './market.mjs';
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
 let calls=0;const fetcher=async()=>{calls++;return Response.json(bars.map(r=>[r[0]*1000,...r.slice(1),(r[0]+86400)*1000-1]));};
 const event={cron:'0 1 * * *',scheduledTime:now*1000};await runDaily(proxy.env,event,fetcher);await runDaily(proxy.env,event,fetcher);assert.equal(calls,1);
 assert.equal((await db.prepare('SELECT status FROM market_runs').first()).status,'success');
 const before=await db.prepare('SELECT payload FROM market_series').first();
 await runDaily(proxy.env,{...event,scheduledTime:(now+86400)*1000},async()=>{throw Error('blocked');});assert.deepEqual(await db.prepare('SELECT payload FROM market_series').first(),before);
 assert.equal((await db.prepare('SELECT status FROM market_runs ORDER BY started DESC').first()).status,'failed');
 assert.equal((await savedPortfolio(proxy.env,'global',now+4*86400)).plan.rows.length,0);
 }finally{await proxy.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});
test('Cloudflare schedule uses named weekdays and retains Tehran execution times',()=>{
 const config=JSON.parse(fs.readFileSync('wrangler.jsonc','utf8'));
 assert.deepEqual(config.triggers.crons,['0 10,11 * * SUN,MON,TUE,WED,SAT','0 1 * * *','30 1 * * *']);
 const [minute,hours,,,days]=config.triggers.crons[0].split(' ');
 assert.equal(minute,'0');assert.deepEqual(new Set(days.split(',')),new Set(['SAT','SUN','MON','TUE','WED']));
 for(const [hour,expected] of [[10,'13:30'],[11,'14:30'],[1,'04:30']]){
  const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tehran',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(Date.UTC(2026,11,5,hour)));
  assert.equal(time,expected);
 }
 assert.equal(hours,'10,11');
});
