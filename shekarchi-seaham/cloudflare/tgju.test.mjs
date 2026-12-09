import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {getPlatformProxy} from 'wrangler';
import {parseQuote,parseHistory,describe,updateTGJU,referenceMarket,TGJU_CRON} from './tgju.mjs';
const tr=(date,o='100',lo='90',hi='110',c='105')=>'<tr>'+[o,lo,hi,c,'5','5%',date,'1405/09/01'].map(s=>'<td>'+s+'</td>').join('')+'</tr>';
test('history parser respects OHLC column order, drops current date and rejects invalid data',()=>{
 const now=Date.UTC(2026,10,30,1);const rows=parseHistory('<table>'+tr('2026/11/29')+tr('2026/11/30')+'</table>',now);assert.deepEqual(rows,[[Date.UTC(2026,10,29)/1000,100,110,90,105]]);
 assert.throws(()=>parseHistory(tr('2026/11/29','100','101'),now));assert.throws(()=>parseHistory('<html>Access denied</html>',now));
 assert.throws(()=>parseHistory(tr('2026/11/29')+tr('2026/11/29','100','90','110','106'),now));
 assert.equal(describe({candles:rows,updated:now/1000},now).indicators,null);assert.equal(describe({candles:rows,updated:now/1000},now).volume,null);
});
test('TGJU cron stores separate reference data; provider failure preserves history and is visible',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'she-tgju-'));const configPath=path.join(dir,'wrangler.json');fs.writeFileSync(configPath,JSON.stringify({name:'reference-test',compatibility_date:'2026-12-01',d1_databases:[{binding:'ACCOUNTS',database_name:'test',database_id:'local-test-only'}]}));const proxy=await getPlatformProxy({configPath,persist:false});
 try{
 const db=proxy.env.ACCOUNTS;for(const f of ['0002_market.sql','0003_reference.sql'])for(const s of fs.readFileSync('migrations/'+f,'utf8').split(';').filter(s=>s.trim()))await db.prepare(s).run();
 const event={cron:TGJU_CRON,scheduledTime:Date.UTC(2026,10,30,1,30)};let calls=0;
 await updateTGJU(proxy.env,event,async()=>{calls++;return new Response('<table>'+tr('2026/11/29')+'</table>');});await updateTGJU(proxy.env,event,async()=>{throw Error('must not rerun');});assert.equal(calls,14);
 let r=await referenceMarket(proxy.env);assert.equal(r.items.length,7);assert.ok(r.items.every(x=>x.available&&x.volume===null&&x.signal===null));assert.equal(r.last_run.status,'partial');
 assert.equal((await db.prepare('SELECT count(*) AS n FROM market_series').first()).n,0);
 await updateTGJU(proxy.env,{...event,scheduledTime:event.scheduledTime+3600000},async()=>new Response('blocked',{status:403}));r=await referenceMarket(proxy.env);assert.equal(r.last_run.status,'failed');assert.ok(r.items.every(x=>x.rows===1));
 }finally{await proxy.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});

test('quote extraction uses exact table value, never concatenated header change',()=>{
 assert.deepEqual(parseQuote('<table><tr><th>نرخ فعلی</th><td>260,287,000</td></tr><tr><td>زمان ثبت آخرین نرخ</td><td>۱۷:۳۷:۳۵</td></tr></table>'),{price:260287000,source_time:'17:37:35',source_date:null});
 assert.throws(()=>parseQuote('<h2>نرخ فعلی:260,287,0000.47</h2>'));
});
