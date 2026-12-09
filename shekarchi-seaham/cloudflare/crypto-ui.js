async function renderCrypto(view){
 view.replaceChildren();const root=document.createElement('div');root.className='card ref-panel';view.append(root);
 const add=(tag,text,parent=root)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e;};
 add('h2','ارزهای دیجیتال');add('p','فقط ۲۴ ارز فهرست انتخابی شما — مظنه تحلیل USD و تایم‌فریم روزانه. قیمت تومانی، TGJU یا USDT بایننس نیست؛ منبع مستقل Kraken است.');
 add('p','دریافت روزانه ساعت ۰۵:۰۰ تهران. اسیلاتورها، شاخص‌های حجمی، تأیید برگشت و سناریوی ورود/حد ضرر/اهداف از موتور تحلیل موجود استفاده می‌کنند. جریان پول یک شاخص محاسباتی است، نه اثبات ورود پول بازیگران بزرگ. تحلیل کمی است، نه توصیه سرمایه‌گذاری.');
 const go=(tab,symbol)=>{S.market='crypto';S.scan=null;S.report=null;S.filters.sector='all';localStorageSet('market','crypto');document.querySelectorAll('#marketSeg button').forEach(b=>b.classList.toggle('active',b.dataset.market==='crypto'));if(symbol){S.symbol=symbol;localStorageSet('symbol_crypto',symbol);}ensureSymbols().then(()=>{setTab(tab);if(tab==='scanner')loadScan();});};
 const scan=add('button','باز کردن اسکنر سیگنال ارزهای دیجیتال');scan.className='btn';scan.onclick=()=>go('scanner');
 const status=add('p','در حال دریافت وضعیت…');
 try{const res=await fetch('/api/crypto');if(!res.ok)throw Error('دریافت ناموفق');const data=await res.json();if(!view.contains(root))return;
 status.textContent=data.configured?'نمایش وضعیت واقعی دریافت؛ نبود داده یعنی نبود سیگنال.':'D1 در این محیط متصل نیست؛ دریافت خودکار در دسترس نیست.';
 const grid=add('div','');grid.className='ref-grid';
 for(const item of data.items){const box=add('section','',grid);box.className='card ref-panel';const title=add('h3','',box);const link=add('a',item.name+' · '+item.ticker,title);link.href='#crypto/'+item.ticker;add('p',item.symbol||'USDT — دارایی باثبات',box);add('p',item.note,box);
 if(item.available){add('p',`${item.rows} کندل | آخرین تاریخ: ${item.last_date}`,box);if(Date.now()/1000-item.updated>36*3600)add('p','⚠ داده قدیمی؛ سیگنال امروز نیست.',box);const b=add('button','نمودار و تحلیل کامل',box);b.className='btn';b.onclick=()=>go('symbol',item.analysis_symbol);}
 if(item.last_attempt&&!item.last_attempt.ok)add('p','آخرین دریافت ناموفق: '+item.last_attempt.error,box);
 }
 }catch(e){status.textContent=e.message;}
}

function setupCryptoNavigation(){
 const wrapper=document.querySelector('.crypto-dropdown'),trigger=wrapper?.querySelector('[data-market="crypto"]'),menu=document.getElementById('crypto-dropdown-menu');if(!wrapper)return;
 let closeTimer;
 const toggle=visible=>{clearTimeout(closeTimer);menu.hidden=!visible;menu.style.display=visible?'grid':'none';wrapper.classList.toggle('is-open',visible);trigger.setAttribute('aria-expanded',String(visible));};
 toggle(false);
 trigger.addEventListener('mouseenter',()=>toggle(true));wrapper.addEventListener('mouseleave',()=>{closeTimer=setTimeout(()=>toggle(false),200);});
 menu.addEventListener('mouseenter',()=>toggle(true));
 trigger.onclick=()=>toggle(!wrapper.classList.contains('is-open'));
 trigger.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();toggle(true);menu.querySelector('a').focus();}});
 wrapper.addEventListener('keydown',e=>{if(e.key==='Escape'){toggle(false);trigger.focus();}});
 wrapper.addEventListener('focusout',e=>{if(!wrapper.contains(e.relatedTarget))toggle(false);});
 document.addEventListener('click',e=>{if(!wrapper.contains(e.target))toggle(false);});
 menu.addEventListener('click',e=>{const link=e.target.closest('a');if(!link)return;toggle(false);if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();if(link.hash!==location.hash)history.pushState(null,'',link.hash);route();});
 function route(){const match=location.hash.match(/^#crypto\/([A-Z0-9]+)$/);if(!match)return;
 S.market='crypto';S.cryptoTicker=match[1];S.scan=null;S.report=null;localStorageSet('market','crypto');
 document.querySelectorAll('#marketSeg [data-market]').forEach(b=>b.classList.toggle('active',b.dataset.market==='crypto'));setTab('crypto-profile');}
 window.addEventListener('popstate',()=>{if(location.hash.startsWith('#crypto/'))route();else if(S.tab==='crypto-profile')setTab('crypto');});
 window.addEventListener('hashchange',()=>{if(location.hash.startsWith('#crypto/'))route();else if(S.tab==='crypto-profile')setTab('crypto');});route();
}
async function renderCryptoProfile(view){
 const ticker=S.cryptoTicker;view.replaceChildren();const root=document.createElement('section');root.className='card ref-panel';view.append(root);
 const add=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;root.append(e);return e;};
 const back=add('button','→ همه ارزهای دیجیتال');back.className='btn';back.onclick=()=>{history.pushState(null,'',location.pathname+location.search);setTab('crypto');};
 add('h2',ticker);const status=add('p','در حال دریافت اطلاعات دارایی…');
 try{
 const res=await fetch('/api/crypto');if(!res.ok)throw Error('دریافت فهرست ناموفق');const data=await res.json();if(!view.contains(root))return;
 const asset=data.items.find(a=>a.ticker===ticker);if(!asset){status.textContent='این ارز در فهرست انتخابی وجود ندارد.';return;}
 root.querySelector('h2').textContent=asset.name+' · '+asset.ticker;status.textContent=asset.note;
 add('p','بازار: '+(asset.symbol||'USDT')+' | تحلیل روزانه | '+(data.configured?'دریافت خودکار ۰۵:۰۰ تهران':'دیتابیس این محیط متصل نیست'));
 if(asset.last_attempt&&!asset.last_attempt.ok)add('p','آخرین دریافت ناموفق: '+asset.last_attempt.error);
 if(!asset.available){add('p','تاریخچه معتبر برای تحلیل این دارایی موجود نیست؛ نمودار یا سیگنال ساختگی نمایش داده نمی‌شود.');return;}
 add('p',`${asset.rows} کندل | آخرین تاریخ: ${asset.last_date}`);
 const reportHost=document.createElement('div');root.append(reportHost);
 const report=await fetch('/api/report?market=crypto&symbol='+encodeURIComponent(asset.analysis_symbol));const payload=await report.json();if(!report.ok)throw Error(payload.error||'تحلیل دریافت نشد');if(!view.contains(root))return;
 S.symbol=asset.analysis_symbol;S.report=payload;localStorageSet('symbol_crypto',S.symbol);drawSymbol(reportHost,payload);
 }catch(e){if(view.contains(root))status.textContent='خطا: '+e.message;}
}
