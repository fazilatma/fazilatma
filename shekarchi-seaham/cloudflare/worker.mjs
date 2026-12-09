import {cryptoListing} from './crypto.mjs';
import {TGJU_CRON,updateTGJU,referenceMarket} from './tgju.mjs';
import {runDaily, automaticSeries, autoStatus, savedPortfolio} from './market.mjs';
import {auth} from './auth.mjs';
import * as analytics from './generated/analytics.mjs';
import * as ai from './generated/ai.mjs';
import {parse_text} from './generated/importer.mjs';
import seed from './generated/seed.mjs';
const markets={crypto:{label:'ارزهای دیجیتال',currency:'USD'},tse:{label:'بورس تهران',currency:'تومان'},global:{label:'بازارهای جهانی',currency:'واحد مظنه فایل'}};
const regime={label:'unknown',label_fa:'شاخص مرجع وارد نشده',risk_multiplier:0.8,ret20:null,ret60:null,adx:null,note:'داده شاخص مرجع موجود نیست؛ ضریب احتیاط ثابت ۰٫۸ اعمال شده، نه رژیم واقعی بازار.'};
const json=(value,status=200)=>Response.json(ai.clean(value),{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const safe=(s)=>typeof s==='string'&&s.length>0&&s.length<=80&&!/[<>"'`\\\x00-\x1f]/.test(s);
const key=(m,s)=>`imports/${m}/${encodeURIComponent(s)}.json`;
function validateCandles(candles) {
 if(candles.length<40||candles.length>2000)throw new Error('بین ۴۰ و ۲۰۰۰ کندل روزانه لازم است.');
 for(const c of candles)if(c.length!==6||!c.every(Number.isFinite)||c[0]<=0||c[4]<=0||c[5]<0||c[3]>Math.min(c[1],c[4])||c[2]<Math.max(c[1],c[4]))throw new Error('قیمت، تاریخ یا حجم کندل نامعتبر است.');
}
async function datasets(env) {
 const all={...seed};
 if(env.ACCOUNTS){for(const d of await automaticSeries(env)){if(d.market==='crypto'&&d.provider!=='kraken')continue;const symbol=d.symbol+' · خودکار';all[d.market+'/'+symbol]={...d,symbol};}}
 if(!env.DATA)return all;let cursor;
 do {
  const page=await env.DATA.list({prefix:'imports/',cursor,limit:100});
  for(const o of page.keys){const d=await env.DATA.get(o.name,'json');if(!d)continue;if(d.deleted)delete all[`${d.market}/${d.symbol}`];else all[`${d.market}/${d.symbol}`]=d;}
  cursor=page.list_complete?undefined:page.cursor;
 }while(cursor);
 return all;
}
function report(d,m) {
 const candles=d.candles;validateCandles(candles);
 const S=analytics.build(candles,candles); // no fabricated benchmark; relative strength vs self is neutral
 const hist=ai.pattern_history(S);
 const A=ai.apply_history_bias(analytics.analyze(S,regime.risk_multiplier),hist);
 A.score_market=Math.round(A.score*regime.risk_multiplier*10)/10;
 const last=candles.at(-1)[0];const age=(Date.now()/1000-last)/86400;
 const stale=age>(m==='crypto'?2:7)||(m==='crypto'&&Date.now()/1000-(d.updated||0)>36*3600);
 const rawUnverified=d.adjustment==='raw_unverified_corporate_actions';
 A.action_display=(stale||rawUnverified)?'UNVERIFIED':A.action;
 A.action_fa_display=rawUnverified?'داده خام؛ تعدیل تأیید نشده':stale?'تحلیل تاریخی؛ داده قدیمی':A.action_fa;
 const date=new Date(last*1000).toISOString().slice(0,10);
 const sourceWarning=d.source==='daily_provider'?`منبع: ${d.provider}. مبنای تعدیل: ${d.adjustment}. این تاریخچه با CSV آگاه ادغام نشده است. `:'';
 const warning=sourceWarning+`آخرین کندل: ${date} (UTC). ${stale?'داده قدیمی است؛ سیگنال امروز نیست. ':''}${regime.note} قدرت نسبی در نبود شاخص مرجع خنثی است.`;
 return {symbol:d.symbol,name:d.name||d.symbol,sector:d.sector||'واردشده',market:m,market_label:markets[m].label,currency:d.currency||markets[m].currency,source:d.source==='daily_provider'?'daily_provider':'imported',updated:d.updated||0,
 analysis:A,narrative:ai.explain(d.symbol,{name:d.name||d.symbol,sector:d.sector||'واردشده'},A,S,regime,hist),signals:analytics.signal_history(S,null,1,420),chart:analytics.series_for_chart(S,420,'روزانه'),fallback_live:false,data_warning:warning,stale,last_candle:date,
 range:{min:Math.min(...candles.map(c=>c[4])),max:Math.max(...candles.map(c=>c[4])),slots:candles.length},spark:analytics.sparkline(candles)};
}
function scan(all,m) {
 const rows=Object.values(all).filter(d=>d.market===m).map(d=>{
 const r=report(d,m),a=r.analysis,t=a.trade,h=a.detail;
 return {symbol:r.symbol,name:r.name,sector:r.sector,price:h.close,change:h.change_1d,score:a.score,score_market:a.score_market,action:a.action,action_fa:a.action_fa,action_display:a.action_display,action_fa_display:a.action_fa_display,verified:!r.stale&&a.action_display!=='UNVERIFIED',source:r.source,data_source:r.source,rsi:h.rsi,stoch:h.stoch_rsi,macd_hist:h.macd_hist,flow:a.flow,reversal:a.reversal,all_low:a.all_low,deep_low:a.deep_low,acc:a.acc_signal,dist:a.dist_signal,vol_spike:h.vol_spike,win20:null,avg20:null,n:0,buy_zone:t.buy_zone,buy_range:t.buy_range,sell_range:t.sell_range,stop:t.stop,spark:r.spark,stale:r.stale,last_candle:r.last_candle};
 }).sort((a,b)=>b.score-a.score);
 return {market:m,market_label:markets[m].label,regime,rows,count:rows.length,generated_at:Date.now()/1000};
}
async function authenticated(request,password) {
 // Optional password protects the whole site; password-free mode is read-only.
 const expected=new TextEncoder().encode('Basic '+btoa('admin:'+password));
 const actual=new TextEncoder().encode(request.headers.get('Authorization')||'');
 const hash=async b=>new Uint8Array(await crypto.subtle.digest('SHA-256',b));
 const [a,b]=await Promise.all([hash(expected),hash(actual)]);let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;
}
export default {
 async scheduled(event,env,ctx){ctx.waitUntil(event.cron===TGJU_CRON?updateTGJU(env,event):runDaily(env,event));},
 async fetch(request,env) {
  if(env.SITE_PASSWORD && !await authenticated(request,env.SITE_PASSWORD))return new Response('ورود به شکارچی سهام',{status:401,headers:{'WWW-Authenticate':'Basic realm="Shekarchi", charset="UTF-8"','Cache-Control':'no-store'}});
  const url=new URL(request.url),p=url.pathname;
  const transient=p==='/api/analyze';
  if(p.startsWith('/api/auth/')){try{return await auth(request,env);}catch{return json({error:'سرویس حساب کاربری آماده نیست؛ تنظیمات D1 و migration را بررسی کنید.'},503);}}
  if(!transient && !env.SITE_PASSWORD && !['GET','HEAD'].includes(request.method))return json({error:'سایت در حالت عمومی فقط‌خواندنی است؛ ورود و حذف CSV بدون دسترسی مدیر مجاز نیست.'},403);
  if(p==='/api/capabilities')return json({public_read_only:!env.SITE_PASSWORD||!env.DATA,storage_enabled:!!env.DATA});
  if(!p.startsWith('/api/'))return env.ASSETS.fetch(request);

  try {
   if(request.method==='POST') {
    if(!transient && !env.DATA)return json({error:'ذخیره‌سازی فعال نیست؛ نسخه فعلی فقط داده‌های همراه پروژه را نمایش می‌دهد.'},503);
    if(!['/api/import','/api/import_delete','/api/analyze'].includes(p))return json({error:'این قابلیت در نسخه Workers هنوز فعال نیست.'},501);
    if(request.headers.get('Origin')&&request.headers.get('Origin')!==url.origin)return json({error:'Origin not allowed'},403);
    if(!(request.headers.get('Content-Type')||'').startsWith('application/json'))return json({error:'JSON required'},415);
    const reader=request.body?.getReader();let size=0,chunks=[];
    if(!reader)return json({error:'Body required'},400);
    while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024*1024){await reader.cancel();return json({error:'حداکثر حجم یک مگابایت است.'},413);}chunks.push(value);}
    const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
    const body=JSON.parse(new TextDecoder().decode(bytes));const m=body.market||'tse',s=body.symbol?.trim();
    if(!markets[m]||!safe(s))return json({error:'بازار یا نماد نامعتبر است.'},400);
    if(p==='/api/import_delete'){await env.DATA.put(key(m,s),JSON.stringify({market:m,symbol:s,deleted:true}));return json({ok:true});}
    const {candles,stats}=parse_text(String(body.text||''));validateCandles(candles);
    // No inferred OHLC/volume for the deployed analysis engine.
    if(!['date','open','high','low','close','volume'].every(k=>k in stats.columns))return json({error:'CSV باید هر شش ستون date,open,high,low,close,volume را داشته باشد؛ داده فرضی تولید نمی‌شود.'},400);
    if(transient){const currency=body.currency||'ریال';if(!safe(currency))return json({error:'واحد نامعتبر'},400);return json({ok:true,...stats,report:report({...stats,candles,symbol:s,name:s,currency,updated:0},m),persisted:false});}
    const all=await datasets(env);
    if(!all[`${m}/${s}`]&&Object.keys(all).length>=30)return json({error:'سقف نسخه اولیه ۳۰ نماد است.'},400);
    const currency=body.currency||all[`${m}/${s}`]?.currency||markets[m].currency;
    if(!safe(currency)||!safe(body.name||s)||!safe(body.sector||'واردشده'))return json({error:'مشخصات نامعتبر است.'},400);
    await env.DATA.put(key(m,s),JSON.stringify({...stats,candles,symbol:s,market:m,name:body.name||s,sector:body.sector||'واردشده',currency,updated:Date.now()/1000}));
    return json({ok:true,symbol:s,...stats});
   }
   if(request.method!=='GET')return json({error:'Method not allowed'},405);
   if(p==='/api/crypto'){const status=await autoStatus(env);return json({configured:!!env.ACCOUNTS,items:cryptoListing(await automaticSeries(env),status.runs||[])});}
   if(p==='/api/market-reference')return json(await referenceMarket(env));
   const m=url.searchParams.get('market')||'tse';if(!markets[m])return json({error:'بازار نامعتبر'},400);
   if(['/api/refresh','/api/refresh_async','/api/automation'].includes(p))return json(await autoStatus(env));
   if(p==='/api/sync_incoming')return json({ok:true,results:[],message:'در Workers پوشه incoming وجود ندارد؛ از ورود CSV استفاده کنید.'});
   if(!['/api/symbols','/api/health','/api/import_info','/api/report','/api/scan','/api/heatmap','/api/portfolio'].includes(p))return json({error:'این قابلیت در نسخه Workers هنوز فعال نیست.'},501);
   if(p==='/api/portfolio')return json(await savedPortfolio(env,m));
   const all=await datasets(env);const items=Object.values(all);
   if(p==='/api/symbols')return json(Object.fromEntries(Object.keys(markets).map(k=>[k,items.filter(d=>d.market===k).map(d=>({symbol:d.symbol,name:d.name||d.symbol,sector:d.sector||'واردشده'}))])));
   if(p==='/api/health')return json({ok:true,mode:'imported-only',online:false,providers:{yahoo:false,tsetmc:false},markets,data:Object.fromEntries(Object.keys(markets).map(k=>[k,{total:items.filter(d=>d.market===k).length,imported:items.filter(d=>d.market===k).length,live:0,sim:0}]))});
   if(p==='/api/import_info')return json({ok:true,imported:items.filter(d=>d.market===m).map(({candles,...d})=>d)});
   if(p==='/api/report'){const d=all[`${m}/${url.searchParams.get('symbol')}`];return d?json(report(d,m)):json({error:'برای این نماد CSV وارد کنید.'},404);}

   const result=scan(all,m);return json(p==='/api/heatmap'?{rows:result.rows}:result);
  }catch(e){console.error('request failed',e.message);return json({error:'پردازش انجام نشد؛ قالب CSV و تنظیمات ذخیره‌سازی را بررسی کنید.'},400);}
 }
};
