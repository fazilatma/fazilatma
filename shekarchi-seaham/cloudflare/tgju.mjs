import {referenceAnalysis} from './reference-analysis.mjs';
import {rsi,stoch_rsi,macd} from './generated/analytics.mjs';
export const TGJU_CRON='30 * * * *';
export const assets=[
 {id:'nickel',name:'نیکل جهانی',slug:'basemetal-nickel',currency:'USD',unit:'تن',category:'commodity'},
 {id:'cobalt',name:'کبالت',slug:'cobalt',currency:'USD',unit:'واحد حجمی تأیید نشده',category:'commodity'},
 {id:'brent',name:'نفت برنت',slug:'energy-brent-oil',currency:'USD',unit:'بشکه',category:'commodity'},
 {id:'gold18',name:'طلای ۱۸ عیار',slug:'geram18',currency:'ریال',unit:'گرم'},
 {id:'bitcoin',name:'بیت‌کوین دلاری',slug:'crypto-bitcoin',currency:'USD',unit:'بیت‌کوین'},
 {category:'commodity',id:'silver',name:'اونس نقره جهانی',slug:'silver',currency:'USD',unit:'اونس'},
 {category:'commodity',id:'copper',name:'مس جهانی',slug:'basemetal-london-copper',currency:'USD',unit:'تن'},
].map(a=>({...a,url:'https://www.tgju.org/profile/'+a.slug+'/history'}));
const plain=s=>s.replace(/<[^>]*>/g,'').replace(/&(?:nbsp|#160);/g,' ').replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).trim();
const number=s=>{const x=plain(s).replace(/[,٬\s]/g,'').replace('٫','.');return /^\d+(\.\d+)?$/.test(x)?Number(x):NaN;};
export function parseQuote(html){
 const fields=new Map();
 for(const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
 const cells=[...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>m[1]);
 if(cells.length===2)fields.set(plain(cells[0]),cells[1]);
 }
 const price=number(fields.get('نرخ فعلی')||'');
 if(!Number.isFinite(price)||price<=0)throw Error('quote_table_unavailable_or_changed');
 return {price,source_time:plain(fields.get('زمان ثبت آخرین نرخ')||''),source_date:null};
}
async function readHTML(url,fetcher){
 const response=await fetcher(url,{signal:AbortSignal.timeout(15000),headers:{Accept:'text/html'}});
 if(!response.ok)throw Error('http_'+response.status);
 const reader=response.body.getReader();let total=0,chunks=[];while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>2500000){await reader.cancel();throw Error('response_too_large');}chunks.push(value);}
 const bytes=new Uint8Array(total);let off=0;for(const b of chunks){bytes.set(b,off);off+=b.length;}
 return new TextDecoder().decode(bytes);
}
export function parseHistory(html,now=Date.now()){
 const rows=[];
 for(const match of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
 const cells=[...match[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>m[1]);
 if(cells.length!==8)continue;
 const d=plain(cells[6]);if(!/^20\d{2}\/\d{2}\/\d{2}$/.test(d))continue;
 const [y,m,day]=d.split('/').map(Number),ts=Date.UTC(y,m-1,day);
 if(new Date(ts).toISOString().slice(0,10)!==d.replaceAll('/','-'))throw Error('invalid_date');
 // Conservatively exclude the entire current UTC date; session timezone is not verified.
 if(ts>=Math.floor(now/86400000)*86400000)continue;
 const [o,l,h,c]=cells.slice(0,4).map(number);
 if(![o,l,h,c].every(v=>Number.isFinite(v)&&v>0)||l>Math.min(o,c)||h<Math.max(o,c))throw Error('invalid_ohlc');
 rows.push([ts/1000,o,h,l,c]);
 }
 if(!rows.length)throw Error('history_table_unavailable_or_changed');
 const map=new Map();for(const r of rows){if(map.has(r[0])&&JSON.stringify(map.get(r[0]))!==JSON.stringify(r))throw Error('conflicting_dates');map.set(r[0],r);}
 return [...map.values()].sort((a,b)=>a[0]-b[0]);
}
export function describe(record,now=Date.now()){
 if(!record?.candles?.length)return {available:false};
 const candles=record.candles,c=candles.map(r=>r[4]),last=candles.at(-1),age=(now-last[0]*1000)/86400000;
 let indicators=null;
 if(c.length>=60){const [,k,d]=stoch_rsi(c);const [line,signal,hist]=macd(c);indicators={rsi:rsi(c).at(-1),stoch_k:k.at(-1),stoch_d:d.at(-1),macd:line.at(-1),macd_signal:signal.at(-1),macd_hist:hist.at(-1)};}
 return {available:true,analysis:referenceAnalysis(candles),quote:record.quote||null,quote_error:record.quote_error||null,updated:record.updated,last_date:new Date(last[0]*1000).toISOString().slice(0,10),price:last[4],change:c.length>1?(c.at(-1)/c.at(-2)-1)*100:null,rows:c.length,stale:age>4||now-record.updated*1000>36*3600000,indicators,candles,volume:null,signal:null,note:'فقط تحلیل قیمت؛ حجم، جریان پول و سیگنال خرید قطعی ارائه نمی‌شود. برای نمایش اندیکاتورها حداقل ۶۰ کندل لازم است.'};
}
export async function updateTGJU(env,event,fetcher=fetch){
 if(!env.ACCOUNTS)throw Error('D1 not configured');const db=env.ACCOUNTS,now=event.scheduledTime||Date.now(),id='tgju:'+new Date(now).toISOString().slice(0,13);
 const claim=await db.prepare('INSERT OR IGNORE INTO market_runs (id,started,status) VALUES (?,?,?)').bind(id,Math.floor(now/1000),'running').run();if(!claim.meta.changes)return;
 const results=[];
 try{
 for(const a of assets){try{
 const fresh=parseHistory(await readHTML(a.url,fetcher),now);
 const old=await db.prepare('SELECT payload FROM market_reference WHERE id=?').bind(a.id).first();
 const existing=old?JSON.parse(old.payload).candles:[];
 const merged=new Map(existing.map(r=>[r[0],r]));for(const r of fresh)merged.set(r[0],r);
 const candles=[...merged.values()].sort((a,b)=>a[0]-b[0]).slice(-1500);
 let quote=null,quote_error=null;
 try{quote={...parseQuote(await readHTML(a.url.replace('/history',''),fetcher)),fetched_at:Math.floor(now/1000)};}catch(e){quote_error=String(e.message).slice(0,150);}
 const payload={...a,candles,updated:Math.floor(now/1000),source:'TGJU',volume:null,quote,quote_error};
 await db.prepare('INSERT INTO market_reference (id,payload) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').bind(a.id,JSON.stringify(payload)).run();
 results.push({id:a.id,ok:true,quote_ok:!!quote,quote_error,rows:candles.length,last_date:describe(payload,now).last_date});
 }catch(e){results.push({id:a.id,ok:false,error:String(e.message).slice(0,150)});}}
 await db.prepare('UPDATE market_runs SET finished=?,status=?,payload=? WHERE id=?').bind(Math.floor(Date.now()/1000),results.every(r=>r.ok&&r.quote_ok)?'success':results.some(r=>r.ok)?'partial':'failed',JSON.stringify(results),id).run();
 }catch(e){await db.prepare('UPDATE market_runs SET finished=?,status=?,payload=? WHERE id=?').bind(Math.floor(Date.now()/1000),'failed',JSON.stringify({error:String(e.message).slice(0,150)}),id).run();throw e;}
}
export async function referenceMarket(env){
 if(!env.ACCOUNTS)return {configured:false,items:assets.map(a=>({...a,available:false})),notice:'D1 متصل نیست.'};
 const data=await env.ACCOUNTS.prepare('SELECT id,payload FROM market_reference').all();const map=new Map(data.results.map(r=>[r.id,JSON.parse(r.payload)]));
 const run=await env.ACCOUNTS.prepare("SELECT started,finished,status,payload FROM market_runs WHERE id LIKE 'tgju:%' ORDER BY started DESC LIMIT 1").first();
 return {configured:true,items:assets.map(a=>({...a,...describe(map.get(a.id))})),last_run:run?{...run,payload:run.payload?JSON.parse(run.payload):null}:null,schedule:'دریافت ساعتی در رأس ساعت تهران؛ تحلیل بر کندل روزانه',notice:'TGJU — داده روزانه، نه قیمت لحظه‌ای. تاریخ و واحد هر دارایی مستقل است. BTC دلاری با BTCUSDT بایننس ادغام نمی‌شود.'};
}
