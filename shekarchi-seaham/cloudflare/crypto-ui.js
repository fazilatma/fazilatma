async function renderCrypto(view){
 view.replaceChildren();const root=document.createElement('div');root.className='card ref-panel';view.append(root);
 const add=(tag,text,parent=root)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e;};
 add('h2','ارزهای دیجیتال');add('p','فقط ۲۴ ارز فهرست انتخابی شما — مظنه تحلیل USDT و تایم‌فریم روزانه. قیمت تومانی یا قیمت TGJU نیست.');
 add('p','دریافت روزانه ساعت ۰۵:۰۰ تهران. اسیلاتورها، شاخص‌های حجمی، تأیید برگشت و سناریوی ورود/حد ضرر/اهداف از موتور تحلیل موجود استفاده می‌کنند. جریان پول یک شاخص محاسباتی است، نه اثبات ورود پول بازیگران بزرگ. تحلیل کمی است، نه توصیه سرمایه‌گذاری.');
 const go=(tab,symbol)=>{S.market='crypto';S.scan=null;S.report=null;S.filters.sector='all';localStorageSet('market','crypto');document.querySelectorAll('#marketSeg button').forEach(b=>b.classList.toggle('active',b.dataset.market==='crypto'));if(symbol){S.symbol=symbol;localStorageSet('symbol_crypto',symbol);}ensureSymbols().then(()=>{setTab(tab);if(tab==='scanner')loadScan();});};
 const scan=add('button','باز کردن اسکنر سیگنال ارزهای دیجیتال');scan.className='btn';scan.onclick=()=>go('scanner');
 const status=add('p','در حال دریافت وضعیت…');
 try{const res=await fetch('/api/crypto');if(!res.ok)throw Error('دریافت ناموفق');const data=await res.json();if(!view.contains(root))return;
 status.textContent=data.configured?'نمایش وضعیت واقعی دریافت؛ نبود داده یعنی نبود سیگنال.':'D1 در این محیط متصل نیست؛ دریافت خودکار در دسترس نیست.';
 const grid=add('div','');grid.className='ref-grid';
 for(const item of data.items){const box=add('section','',grid);box.className='card ref-panel';add('h3',item.name+' · '+item.ticker,box);add('p',item.symbol||'USDT — دارایی باثبات',box);add('p',item.note,box);
 if(item.available){add('p',`${item.rows} کندل | آخرین تاریخ: ${item.last_date}`,box);if(Date.now()/1000-item.updated>36*3600)add('p','⚠ داده قدیمی؛ سیگنال امروز نیست.',box);const b=add('button','نمودار و تحلیل کامل',box);b.className='btn';b.onclick=()=>go('symbol',item.analysis_symbol);}
 if(item.last_attempt&&!item.last_attempt.ok)add('p','آخرین دریافت ناموفق: '+item.last_attempt.error,box);
 }
 }catch(e){status.textContent=e.message;}
}
