// Only assets explicitly visible in the user's supplied list. No ticker migration is assumed.
export const cryptoCatalog=[
 ['BTC','بیت‌کوین'],['ETH','اتریوم'],['USDT','تتر'],['DOGE','دوج‌کوین'],['XRP','ریپل'],['TRX','ترون'],['DASH','دش'],['XLM','استلار'],['ADA','کاردانو'],['LTC','لایت‌کوین'],['DOT','پولکادات'],['LINK','چین‌لینک'],
 ['SOL','سولانا'],['AVAX','آوالانچ'],['XVG','ورج'],['ICX','آیکن'],['ZEC','زدکش'],['LSK','لیسک'],['STEEM','استیم'],['XMR','مونرو'],['VET','وی‌چین'],['EOS','ای‌اواس'],['BCH','بیت‌کوین کش'],['BNB','بایننس کوین']
].map(([ticker,name])=>({ticker,name,symbol:ticker==='USDT'?null:ticker+'USDT',market:'crypto',provider:'binance',currency:'USDT',asset_class:'spot_crypto',sector:'کریپتو'}));
export const cryptoUniverse=cryptoCatalog.filter(a=>a.symbol);
export function cryptoListing(series,runs=[]){
 return cryptoCatalog.map(a=>{const d=series.find(d=>d.market==='crypto'&&d.symbol===a.symbol);let attempt=null;
 for(const run of runs){const payload=typeof run.payload==='string'?JSON.parse(run.payload):run.payload;if(Array.isArray(payload)){const r=payload.find(r=>r.symbol===a.symbol&&(r.market==='crypto'));if(r){attempt={...r,started:run.started};break;}}}
 return {...a,available:!!d,updated:d?.updated||null,last_date:d?.last_date?new Date(d.last_date*1000).toISOString().slice(0,10):null,rows:d?.rows||0,analysis_symbol:d?d.symbol+' · خودکار':null,last_attempt:attempt,note:a.ticker==='USDT'?'دارایی باثبات؛ جفت USDT/USDT و سیگنال مصنوعی تولید نمی‌شود. برای قیمت تومانی منبع جدا لازم است.':!d?'در انتظار دریافت معتبر؛ ممکن است جفت در صرافی فعال نباشد. نماد جایگزین خودکار انتخاب نمی‌شود.':'OHLCV روزانه Binance Spot؛ حجم مربوط به همین صرافی است، نه کل بازار.'};});
}
