import {cryptoUniverse} from './crypto.mjs';
import * as analytics from './generated/analytics.mjs';
import * as ai from './generated/ai.mjs';
// These are source identifiers, not inferred names for user files.
export const universe=[
 ...cryptoUniverse,
 {symbol:'تاپیکو',market:'tse',provider:'tsetmc',currency:'ریال',asset_class:'equity',sector:'پتروشیمی'},
 {symbol:'شغدیر',market:'tse',provider:'tsetmc',currency:'ریال',asset_class:'equity',sector:'پتروشیمی'},
 {symbol:'فملی',market:'tse',provider:'tsetmc',currency:'ریال',asset_class:'equity',sector:'فلزات'},
 {symbol:'BTCUSDT',market:'global',provider:'binance',currency:'USDT',asset_class:'spot_crypto',sector:'کریپتو'},
];
const iso=t=>new Date(t*1000).toISOString().slice(0,10);
const norm=s=>String(s||'').replaceAll('ي','ی').replaceAll('ك','ک').replace(/[\s\u200c]/g,'');
async function get(url,fetcher){const r=await fetcher(url,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});if(!r.ok)throw Error('provider_http_'+r.status);return r.json();}
export function validate(candles,now){
 if(candles.length<250||candles.length>2000)throw Error('history_length');
 for(let i=0;i<candles.length;i++){
 const c=candles[i];if(c.length!==6||!c.every(Number.isFinite)||c[0]<=0||c[0]>now||c.slice(1,5).some(x=>x<=0)||c[5]<0||c[3]>Math.min(c[1],c[4])||c[2]<Math.max(c[1],c[4])||(i&&c[0]<=candles[i-1][0]))throw Error('invalid_or_duplicate_candle');
 }
 return candles;
}
export async function download(asset,now,fetcher=fetch){
 let candles,sourceId,adjustment;
 if(asset.provider==='kraken'){
 const ticker=asset.ticker||asset.symbol.replace(/USD$/,'');
 if(!/^[A-Z0-9]{2,10}$/.test(ticker))throw Error('invalid_crypto_pair');
 const pair=(ticker==='BTC'?'XBT':ticker==='DOGE'?'XDG':ticker)+'USD';
 const raw=await get('https://api.kraken.com/0/public/OHLC?pair='+pair+'&interval=1440',fetcher);
 if(!Array.isArray(raw.error)||raw.error.length)throw Error('kraken_'+(raw.error||['invalid_response']).join(','));
 const keys=Object.keys(raw.result||{}).filter(k=>k!=='last');
 if(keys.length!==1||!Array.isArray(raw.result[keys[0]]))throw Error('unexpected_kraken_response');
 candles=raw.result[keys[0]].filter(r=>Number(r[0])+86400<=now).map(r=>[Number(r[0]),...r.slice(1,5).map(Number),Number(r[6])]);
 sourceId=pair;adjustment='not_applicable_spot';
 }else if(asset.provider==='binance'){
 if(!/^[A-Z0-9]{2,20}USDT$/.test(asset.symbol))throw Error('invalid_crypto_pair');
 const raw=await get('https://api.binance.com/api/v3/klines?symbol='+encodeURIComponent(asset.symbol)+'&interval=1d&limit=1000',fetcher);
 if(!Array.isArray(raw))throw Error('unexpected_binance_response');
 candles=raw.filter(r=>Number(r[6])<now*1000).map(r=>[Number(r[0])/1000,...r.slice(1,6).map(Number)]);
 sourceId=asset.symbol;adjustment='not_applicable_spot';
 }else{
 const search=await get('https://cdn.tsetmc.com/api/Instrument/GetInstrumentSearch/'+encodeURIComponent(asset.symbol),fetcher);
 const matches=(search.instrumentSearch||[]).filter(r=>norm(r.lVal18AFC)===norm(asset.symbol));
 const codes=[...new Set(matches.map(r=>String(r.insCode)).filter(s=>/^\d+$/.test(s)))];
 if(codes.length!==1)throw Error('ambiguous_or_missing_instrument');sourceId=codes[0];
 const raw=await get('https://cdn.tsetmc.com/api/ClosingPrice/GetClosingPriceDailyList/'+sourceId+'/0',fetcher);
 if(!Array.isArray(raw.closingPriceDaily))throw Error('unexpected_tsetmc_response');
 candles=raw.closingPriceDaily.map(r=>{
 const d=String(r.dEven);if(!/^\d{8}$/.test(d))throw Error('invalid_date');
 const ts=Date.UTC(+d.slice(0,4),+d.slice(4,6)-1,+d.slice(6,8))/1000;
 if(iso(ts).replaceAll('-','')!==d)throw Error('invalid_date');
 return [ts,Number(r.priceFirst),Number(r.priceMax),Number(r.priceMin),Number(r.pClosing),Number(r.qTotTran5J)];
 }).sort((a,b)=>a[0]-b[0]).slice(-1000);
 // Never mix these raw prices into adjusted Agah history or claim adjusted signals.
 adjustment='raw_unverified_corporate_actions';
 }
 validate(candles,now);
 return {...asset,name:asset.name||asset.symbol,source:'daily_provider',source_id:sourceId,adjustment,candles,rows:candles.length,first_date:candles[0][0],last_date:candles.at(-1)[0],last_close:candles.at(-1)[4],updated:now};
}
export function exclusions(d,now,latest){
 const reasons=[];const c=d.candles;
 if(d.fetch_failed_this_run)reasons.push('دریافت این اجرا ناموفق بود؛ داده قبلی مبنای تخصیص جدید نیست');
 if(!c?.length)return ['no_history'];
 if(now-d.updated>36*3600)reasons.push('دریافت موفق جدید نداریم');
 const age=(now-c.at(-1)[0])/86400;
 if(age>(d.market!=='tse'?2:4))reasons.push('آخرین کندل قدیمی است');
 if(c.at(-1)[0]!==latest)reasons.push('تاریخ با سایر نمادها یکسان نیست');
 if(c.length<250)reasons.push('تاریخچه کوتاه است');
 if(d.market==='tse'&&d.adjustment!=='verified_adjusted')reasons.push('تعدیل و رویدادهای شرکتی تأیید نشده');
 if(!['equity','spot_crypto'].includes(d.asset_class))reasons.push('مدل این نوع ابزار کالیبره نشده');
 if(!d.sector)reasons.push('گروه دارایی مشخص نیست');
 if(c.slice(-20).some(r=>r[5]<=0))reasons.push('حجم صفر در کندل‌های اخیر');
 for(let i=Math.max(1,c.length-250);i<c.length;i++)if(c[i][0]-c[i-1][0]>10*86400){reasons.push('فاصله طولانی نیازمند بررسی');break;}
 return reasons;
}
export function portfolio(series,market,now){
 const data=series.filter(d=>d.market===market),latest=Math.max(0,...data.map(d=>d.candles.at(-1)[0]));
 const excluded=[],candidates=[],watch=[];
 for(const d of data){const reasons=exclusions(d,now,latest);if(reasons.length){excluded.push({symbol:d.symbol,reasons});continue;}
 const S=analytics.build(d.candles,d.candles),a=analytics.analyze(S,0.8),t=a.trade;
 watch.push({symbol:d.symbol,score:a.score,action:a.action});
 if(!['BUY','ACCUMULATE'].includes(a.action)){excluded.push({symbol:d.symbol,reasons:['سیگنال فعال ورود ندارد']});continue;}
 const entry=t.entry,stop=t.stop,risk=(entry-stop)/entry,price=d.candles.at(-1)[4];
 if(!t.buy_range||price<t.buy_range[0]||price>t.buy_range[1]||!Number.isFinite(risk)||risk<=0||risk>0.15||t.rr<2){excluded.push({symbol:d.symbol,reasons:['شرط ناحیه ورود یا نسبت سود به زیان برقرار نیست']});continue;}
 candidates.push({symbol:d.symbol,name:d.name,score:a.score,action:a.action_fa,buy_zone:t.buy_range,stop,targets:t.targets,entry,risk,sector:d.sector,currency:d.currency});
 }
 candidates.sort((a,b)=>b.score-a.score);
 const rows=[],sectors=new Set();let riskUsed=0;
 for(const c of candidates){if(sectors.has(c.sector)||rows.length>=3)continue;
 const weight=Math.floor(Math.min(0.2,0.005/c.risk,(0.015-riskUsed)/c.risk)*1000)/10;
 if(weight<=0)continue;sectors.add(c.sector);riskUsed+=weight/100*c.risk;
 rows.push({...c,weight,amount:null,planned_risk_pct:Math.round(weight*c.risk*100)/100});}
 const exclusionsNote=excluded.map(x=>x.symbol+': '+x.reasons.join('، ')).join(' | ');
 return {market,generated_at:now,last_candle:latest?iso(latest):null,regime:{label_fa:'شاخص مرجع در دسترس نیست',note:'قدرت نسبی خنثی و ضریب احتیاط ثابت ۰٫۸؛ این خروجی سبد شخصی یا تضمین معامله نیست.'},plan:{mode:'سبد پژوهشی مشروط — فقط داده دریافتی معتبر',rows,cash_reserve:Math.round((100-rows.reduce((s,r)=>s+r.weight,0))*10)/10,note:exclusionsNote+' — سقف هر دارایی ۲۰٪، ریسک برنامه‌ریزی‌شده هر معامله ۰٫۵٪ و کل ۱٫۵٪؛ یک موقعیت از هر گروه. شکاف قیمت می‌تواند زیان را بیشتر کند.'},excluded,watch,disclaimer:'مدل عمومی، بدون بررسی تناسب شخصی یا تضمین اجرا. نبود فرصت یعنی عدم تخصیص، نه انتخاب اجباری.'};
}
export async function runDaily(env,event,fetcher=fetch){
 if(!env.ACCOUNTS)throw Error('D1 not configured');const db=env.ACCOUNTS;
 const now=Math.floor((event.scheduledTime||Date.now())/1000),slot=new Date(now*1000).toISOString().slice(0,13),id=slot+':'+event.cron;
 // Claim the hourly slot atomically; duplicate cron deliveries cannot run twice.
 const claim=await db.prepare('INSERT OR IGNORE INTO market_runs (id,started,status) VALUES (?,?,?)').bind(id,now,'running').run();if(!claim.meta.changes)return;
 const results=[];
 try{
 const selected=universe;
 for(const asset of selected){try{const d=await download(asset,now,fetcher);await db.prepare('INSERT INTO market_series (key,payload,updated) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,updated=excluded.updated').bind(asset.market+'/'+asset.symbol,JSON.stringify(d),now).run();results.push({market:asset.market,symbol:asset.symbol,ok:true,last_candle:iso(d.last_date)});}catch(e){results.push({market:asset.market,symbol:asset.symbol,ok:false,error:String(e.message).slice(0,200)});}}
 const stored=await db.prepare('SELECT payload FROM market_series').all();const data=stored.results.map(r=>JSON.parse(r.payload)).filter(d=>d.market!=='crypto'||d.provider==='kraken');
 for(const market of [...new Set(selected.map(a=>a.market))]){const failed=new Set(results.filter(r=>!r.ok&&r.market===market).map(r=>r.symbol));const p=portfolio(data.map(d=>({...d,fetch_failed_this_run:failed.has(d.symbol)})),market,now);await db.prepare('INSERT INTO market_portfolios (market,payload,updated) VALUES (?,?,?) ON CONFLICT(market) DO UPDATE SET payload=excluded.payload,updated=excluded.updated').bind(market,JSON.stringify(p),now).run();}
 const status=results.every(r=>r.ok)?'success':results.some(r=>r.ok)?'partial':'failed';
 await db.prepare('UPDATE market_runs SET finished=?,status=?,payload=? WHERE id=?').bind(Math.floor(Date.now()/1000),status,JSON.stringify(results),id).run();
 await db.prepare('DELETE FROM market_runs WHERE started<?').bind(now-90*86400).run();
 }catch(e){await db.prepare('UPDATE market_runs SET finished=?,status=?,payload=? WHERE id=?').bind(Math.floor(Date.now()/1000),'failed',JSON.stringify({error:String(e.message).slice(0,200)}),id).run();throw e;}
}
export async function automaticSeries(env){if(!env.ACCOUNTS)return [];const rows=await env.ACCOUNTS.prepare('SELECT payload FROM market_series').all();return rows.results.map(r=>JSON.parse(r.payload));}
export async function autoStatus(env){if(!env.ACCOUNTS)return {configured:false};const rows=await env.ACCOUNTS.prepare('SELECT id,started,finished,status,payload FROM market_runs ORDER BY started DESC LIMIT 10').all();return {configured:true,schedule_tehran:{tse:'هر روز ۰۵:۰۰ تهران',crypto:'هر روز ۰۵:۰۰ تهران',tgju:'ساعتی، رأس ساعت تهران'},universe,runs:rows.results.map(r=>({...r,payload:r.payload?JSON.parse(r.payload):null})),notice:'زمان‌بندی فعال به معنی دریافت موفق نیست. تعطیلات رسمی/توقف با بررسی تاریخ کندل کنترل می‌شوند؛ تقویم رسمی کامل متصل نشده است.'};}
export async function savedPortfolio(env,market,now=Date.now()/1000){
 if(!env.ACCOUNTS)return portfolio([],market,now);
 const row=await env.ACCOUNTS.prepare('SELECT payload,updated FROM market_portfolios WHERE market=?').bind(market).first();
 if(!row||now-row.updated>36*3600){const p=portfolio([],market,now);p.plan.note='گزارش زمان‌بندی‌شده تازه در دسترس نیست؛ تخصیص انجام نشد.';return p;}
 return JSON.parse(row.payload);
}
