import {ema,sma,rsi,stoch_rsi,macd,bollinger} from './generated/analytics.mjs';
export function referenceAnalysis(candles){
 const c=candles.map(r=>r[4]),n=c.length;if(!n)return null;
 const masked=(arr,min)=>arr.map((v,i)=>i+1>=min&&Number.isFinite(v)?v:null);
 const moving=[5,10,20,30,50,100,200].map(period=>({period,sma:n>=period?sma(c,period).at(-1):null,ema:n>=period?ema(c,period).at(-1):null}));
 const [,,h,l,last]=candles.at(-1),pp=(h+l+last)/3;
 const pivots={pp,s1:2*pp-h,s2:pp-(h-l),s3:l-2*(h-pp),r1:2*pp-l,r2:pp+(h-l),r3:h+2*(pp-l)};
 const latest=candles.at(-1)[0];
 const performance=[7,30,90,180,365].map(days=>{const target=latest-days*86400;const row=candles.filter(r=>r[0]<=target).at(-1);return {days,date:row?new Date(row[0]*1000).toISOString().slice(0,10):null,change:row?(last/row[4]-1)*100:null};});
 const [,k,d]=stoch_rsi(c),[ml,ms,mh]=macd(c);
 const [,bbUp,bbLow]=bollinger(c);
 const chart={bb_up:masked(bbUp,20),bb_low:masked(bbLow,20),dates:candles.map(r=>r[0]*1000),open:candles.map(r=>r[1]),high:candles.map(r=>r[2]),low:candles.map(r=>r[3]),close:c,volume:c.map(()=>null),ema20:masked(ema(c,20),20),ema50:masked(ema(c,50),50),ema200:masked(ema(c,200),200),rsi:masked(rsi(c),60),rsi6:c.map(()=>null),stoch:masked(k,60),stoch_d:masked(d,60),macd:masked(ml,60),macd_sig:masked(ms,60),macd_hist:masked(mh,60)};
 return {moving,pivots,performance,chart};
}
