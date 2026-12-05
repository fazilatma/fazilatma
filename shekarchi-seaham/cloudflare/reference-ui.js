async function renderReferenceMarket(view){
 view.innerHTML='<div class="card" style="padding:20px"><h2>تحلیل بازار</h2><p>طلا، بیت‌کوین دلاری، نقره و مس — مستقل از سهام بورس</p><p id="referenceNote" role="status">در حال دریافت…</p><div id="referenceCards" class="grid g2"></div></div>';
 const note=view.querySelector('#referenceNote'),cards=view.querySelector('#referenceCards');
 try{
 const res=await fetch('/api/market-reference');const data=await res.json();if(!res.ok)throw Error(data.error||'دریافت ناموفق');
 note.textContent=data.notice+' | '+(data.schedule||'')+' | آخرین اجرا: '+(data.last_run?.status||'هنوز اجرا نشده');
 for(const item of data.items){
 const card=document.createElement('section');card.className='card';card.style.padding='18px';
 const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;card.append(el);return el;};
 const format=x=>Number.isFinite(x)?x.toLocaleString('fa-IR',{maximumFractionDigits:2}):'—';
 add('h3',item.name);add('p',`واحد: ${item.currency} / ${item.unit}`);
 if(!item.available){add('p','هنوز داده موفق دریافت نشده است؛ قیمت یا سیگنال فرضی نمایش نمی‌دهیم.');}
 else{
 add('h2',format(item.price));add('p',`تغییر آخرین کندل: ${format(item.change)}٪ | تاریخ: ${item.last_date} | ${item.rows} کندل`);
 add('p',item.stale?'⚠ داده قدیمی است؛ مبنای سیگنال امروز نیست.':'تاریخ دریافت: '+new Date(item.updated*1000).toLocaleString('fa-IR'));
 // SVG contains only validated numeric coordinates, never remote markup.
 const values=item.candles.slice(-180).map(r=>r[4]);const lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 600 160');svg.setAttribute('role','img');svg.setAttribute('aria-label','روند قیمت پایانی '+item.name);svg.style.width='100%';
 const line=document.createElementNS(svg.namespaceURI,'polyline');line.setAttribute('points',values.map((v,i)=>`${10+i*580/Math.max(1,values.length-1)},${150-(v-lo)/range*140}`).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','#0369a1');line.setAttribute('stroke-width','2');svg.append(line);card.append(svg);
 if(item.indicators){const v=item.indicators;add('p',`RSI: ${format(v.rsi)} | Stoch K/D: ${format(v.stoch_k)} / ${format(v.stoch_d)}`);add('p',`MACD / Signal / Hist: ${format(v.macd)} / ${format(v.macd_signal)} / ${format(v.macd_hist)}`);}
 else add('p','برای اندیکاتورها حداقل ۶۰ کندل نیاز داریم؛ دریافت فعلی ممکن است فقط ۳۰ ردیف داشته باشد.');
 add('p',item.note);
 }
 const failure=data.last_run?.payload;if(Array.isArray(failure)){const err=failure.find(r=>r.id===item.id&&!r.ok);if(err)add('p','آخرین دریافت ناموفق: '+err.error);}
 const link=add('a','مشاهده منبع TGJU');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';cards.append(card);
 }
 }catch(e){note.textContent='دریافت وضعیت انجام نشد: '+e.message;}
}
