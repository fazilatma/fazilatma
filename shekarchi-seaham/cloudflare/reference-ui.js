async function renderReferenceMarket(view,selectedId=null){
 view.innerHTML='<div class="card" style="padding:20px"><h2>تحلیل بازار</h2><p>طلا، بیت‌کوین دلاری، نقره و مس — مستقل از سهام بورس</p><p id="referenceNote" role="status">در حال دریافت…</p><div id="referenceCards" class="grid g2"></div></div>';
 const note=view.querySelector('#referenceNote'),cards=view.querySelector('#referenceCards');
 try{
 const res=await fetch('/api/market-reference');const data=await res.json();if(!res.ok)throw Error(data.error||'دریافت ناموفق');
 note.textContent=data.notice+' | '+(data.schedule||'')+' | آخرین اجرا: '+(data.last_run?.status||'هنوز اجرا نشده');
 if(selectedId){
 const back=document.createElement('button');back.textContent='← بازگشت به بازارها';back.onclick=()=>renderReferenceMarket(view);note.after(back);
 cards.className='';
 }
 for(const item of data.items.filter(a=>!selectedId||a.id===selectedId)){
 const card=document.createElement('section');card.className='card';card.style.padding='18px';
 const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;card.append(el);return el;};
 const format=x=>Number.isFinite(x)?x.toLocaleString('fa-IR',{maximumFractionDigits:2}):'—';
 const title=add('h3','');const open=document.createElement('button');open.textContent=item.name+(selectedId?'':' — مشاهده تحلیل ←');open.onclick=()=>renderReferenceMarket(view,item.id);title.append(open);add('p',`واحد: ${item.currency} / ${item.unit}`);
 if(!item.available){add('p','هنوز داده موفق دریافت نشده است؛ قیمت یا سیگنال فرضی نمایش نمی‌دهیم.');}
 else{
 if(item.quote){
 add('h2',format(item.quote.price));add('p','نرخ اعلامی TGJU — نمونه‌برداری ساعتی، نه پخش زنده');
 add('p','زمان دریافت: '+new Date(item.quote.fetched_at*1000).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})+' تهران | ساعت اعلام منبع: '+(item.quote.source_time||'نامشخص')+' | تاریخ ثبت نرخ در منبع تأیید نشده');
 if(Date.now()/1000-item.quote.fetched_at>7200)add('p','⚠ بیش از دو ساعت از دریافت نرخ گذشته است.');
 }else add('p','نرخ جاری در دسترس نیست؛ فقط قیمت پایانی روزانه نمایش داده می‌شود.');
 if(item.quote_error)add('p','خطای دریافت نرخ جاری: '+item.quote_error);
 add('h2','پایانی روزانه: '+format(item.price));add('p',`تغییر آخرین کندل: ${format(item.change)}٪ | تاریخ: ${item.last_date} | ${item.rows} کندل`);
 add('p',item.stale?'⚠ داده قدیمی است؛ مبنای سیگنال امروز نیست.':'تاریخ دریافت: '+new Date(item.updated*1000).toLocaleString('fa-IR'));
 // SVG contains only validated numeric coordinates, never remote markup.
 const values=item.candles.slice(-180).map(r=>r[4]);const lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 600 160');svg.setAttribute('role','img');svg.setAttribute('aria-label','روند قیمت پایانی '+item.name);svg.style.width='100%';
 const line=document.createElementNS(svg.namespaceURI,'polyline');line.setAttribute('points',values.map((v,i)=>`${10+i*580/Math.max(1,values.length-1)},${150-(v-lo)/range*140}`).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','#0369a1');line.setAttribute('stroke-width','2');svg.append(line);card.append(svg);
 if(item.indicators){const v=item.indicators;add('p',`RSI: ${format(v.rsi)} | Stoch K/D: ${format(v.stoch_k)} / ${format(v.stoch_d)}`);add('p',`MACD / Signal / Hist: ${format(v.macd)} / ${format(v.macd_signal)} / ${format(v.macd_hist)}`);}
 else add('p','برای اندیکاتورها حداقل ۶۰ کندل نیاز داریم؛ دریافت فعلی ممکن است فقط ۳۰ ردیف داشته باشد.');
 add('p',item.note);
 if(selectedId){
 add('h3','جزئیات تحلیل روزانه');
 const bars=item.candles.slice(-20),last=bars.at(-1);
 const low=Math.min(...bars.map(c=>c[3])),high=Math.max(...bars.map(c=>c[2]));
 add('p',`آخرین کندل — Open: ${format(last[1])} | High: ${format(last[2])} | Low: ${format(last[3])} | Close: ${format(last[4])}`);
 add('p',`کمترین و بیشترین قیمت ${bars.length} کندل اخیر: ${format(low)} تا ${format(high)}؛ این حدود صرفاً دامنه تاریخی هستند، نه حمایت و مقاومت تأییدشده.`);
 if(item.indicators&&!item.stale){const v=item.indicators;
 add('p',v.rsi<30?'RSI در اشباع فروش است؛ به‌تنهایی تأیید برگشت نیست.':v.rsi>70?'RSI در اشباع خرید است؛ به‌تنهایی دستور فروش نیست.':'RSI خارج از محدوده‌های ۳۰ و ۷۰ است.');
 add('p',v.macd_hist>0?'MACD بالاتر از خط سیگنال است؛ این وضعیت به‌تنهایی تأیید روند صعودی نیست.':'MACD بالاتر از خط سیگنال نیست؛ تأیید مستقل برگشت لازم است.');
 }else add('p','تحلیل اندیکاتوری معتبر فعلاً ارائه نمی‌شود: تاریخچه ناکافی یا داده قدیمی است.');
 add('p','محدوده ورود، حد ضرر، اهداف، نسبت سود به زیان و ورود پله‌ای: فعلاً ارائه نمی‌شود؛ سیگنال معامله تأییدشده‌ای در این بخش نداریم.');
 add('p','تحلیل کمی آموزشی است، نه توصیه سرمایه‌گذاری. حجم معاملات و تأیید جریان پول در این منبع موجود نیست.');
 }

 }
 const failure=data.last_run?.payload;if(Array.isArray(failure)){const err=failure.find(r=>r.id===item.id&&!r.ok);if(err)add('p','آخرین دریافت ناموفق: '+err.error);}
 const link=add('a','مشاهده منبع TGJU');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';cards.append(card);
 }
 }catch(e){note.textContent='دریافت وضعیت انجام نشد: '+e.message;}
}
