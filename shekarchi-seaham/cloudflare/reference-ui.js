let referenceChart=null;
async function renderReferenceMarket(view,selectedId=null,tab='overview'){
 if(referenceChart){referenceChart.destroy?.();referenceChart=null;}
 const fmt=x=>Number.isFinite(x)?x.toLocaleString('fa-IR',{maximumFractionDigits:2}):'تاریخچه ناکافی';
 const el=(tag,text,parent,cls)=>{const e=document.createElement(tag);if(text!==null)e.textContent=text;if(cls)e.className=cls;parent?.append(e);return e;};
 const button=(text,parent,fn)=>{const b=el('button',text,parent,'btn');b.onclick=fn;return b;};
 const box=(parent,title)=>{const b=el('section',null,parent,'card ref-panel');el('h3',title,b);return b;};
 const table=(parent,headers,rows)=>{const wrap=el('div',null,parent,'ref-table');const t=el('table',null,wrap);const tr=el('tr',null,el('thead',null,t));headers.forEach(x=>el('th',x,tr));const body=el('tbody',null,t);rows.forEach(row=>{const r=el('tr',null,body);row.forEach(x=>el('td',String(x),r));});};
 view.replaceChildren();const root=el('div',null,view,'ref-page');const status=el('p','در حال دریافت…',root);status.setAttribute('role','status');
 try{
 const response=await fetch('/api/market-reference');if(!response.ok)throw Error('دریافت ناموفق');const data=await response.json();if(!view.contains(root))return;const globalView=typeof S!=='undefined'&&S.tab==='commodities';if(globalView)data.items=data.items.filter(a=>a.category==='commodity');
 status.textContent=(data.schedule||'')+' | آخرین اجرا: '+(data.last_run?.status||'هنوز اجرا نشده');
 const item=data.items.find(a=>a.id===selectedId);
 if(!selectedId){
 el('h2',globalView?'بازارهای جهانی — کالاهای اساسی':'تحلیل بازار',root);el('p',data.notice,root);const grid=el('div',null,root,'ref-grid');
 for(const a of data.items){const b=box(grid,a.name);el('p',`${a.currency} / ${a.unit}`,b);el('h2',a.quote?fmt(a.quote.price):a.available?fmt(a.price):'داده دریافت نشده',b);el('p',a.quote?'نرخ نمونه‌برداری‌شده ساعتی':'پایانی روزانه',b);if(a.available)el('p',`${a.last_date} | ${a.rows} کندل${a.stale?' | داده قدیمی':''}`,b);button('مشاهده تحلیل ←',b,()=>renderReferenceMarket(view,a.id));}
 return;
 }
 if(!item)throw Error('دارایی پیدا نشد');
 button('→ بازگشت به تحلیل بازار',root,()=>renderReferenceMarket(view));
 const head=box(root,item.name);el('p',`${item.currency} / ${item.unit} · منبع TGJU · تحلیل روزانه`,head);
 if(item.available){el('h2',fmt(item.quote?.price??item.price),head);el('p',item.quote?'نرخ نمونه‌برداری ساعتی — نه پخش زنده':'قیمت پایانی روزانه؛ نرخ جاری در دسترس نیست',head);
 el('p',`آخرین کندل: ${item.last_date} | ${item.rows} کندل | تغییر پایانی: ${fmt(item.change)}٪`,head);
 el('p','دریافت تاریخچه: '+new Date(item.updated*1000).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})+' تهران',head);
 if(item.quote)el('p','دریافت نرخ: '+new Date(item.quote.fetched_at*1000).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'})+' تهران | برچسب زمان منبع: '+(item.quote.source_time||'نامشخص')+'؛ تاریخ دقیق ثبت نرخ تأیید نشده',head);
 if(item.stale||item.quote&&Date.now()/1000-item.quote.fetched_at>7200)el('p','⚠ داده قدیمی است؛ این صفحه تأیید قیمت قابل معامله امروز نیست.',head,'ref-warning');
 }
 if(item.quote_error)el('p','دریافت نرخ جاری ناموفق: '+item.quote_error,head,'ref-warning');
 const failures=data.last_run?.payload;if(Array.isArray(failures)){const f=failures.find(r=>r.id===item.id&&!r.ok);if(f)el('p','آخرین دریافت ناموفق: '+f.error,head,'ref-warning');}
 const nav=el('nav',null,root,'ref-nav');nav.setAttribute('aria-label','بخش‌های تحلیل دارایی');
 for(const [id,label] of [['overview','در یک نگاه'],['performance','عملکرد'],['history','تاریخچه'],['technical','تکنیکال']]){const b=button(label,nav,()=>renderReferenceMarket(view,item.id,id));b.setAttribute('aria-pressed',String(tab===id));}
 if(!item.available){el('p','هنوز داده موفق دریافت نشده است. تحلیل فرضی تولید نمی‌شود.',root);return;}
 const a=item.analysis,c=item.candles,last=c.at(-1);
 if(!a)throw Error('نسخه جدید سرور برای تحلیل جزئیات منتشر نشده است.');
 if(tab==='overview'){
 const grid=el('div',null,root,'ref-grid');const summary=box(grid,'در یک نگاه');
 table(summary,['مشخصه','مقدار'],[['پایانی روزانه',fmt(last[4])],['بازگشایی آخرین کندل',fmt(last[1])],['بیشترین آخرین کندل',fmt(last[2])],['کمترین آخرین کندل',fmt(last[3])],['حجم معاملات','در منبع موجود نیست']]);
 const trend=box(grid,'روند قیمت پایانی');drawLine(trend,c);button('ورود به نمودار تکنیکال ←',trend,()=>renderReferenceMarket(view,item.id,'technical'));
 const perf=box(grid,'عملکرد تا آخرین کندل');table(perf,['بازه تقویمی','تغییر'],a.performance.map(p=>[p.days+' روز',p.change===null?'تاریخچه ناکافی':fmt(p.change)+'٪']));
 const ma=box(grid,'میانگین‌های متحرک');table(ma,['دوره روزانه','SMA','EMA'],a.moving.map(m=>[m.period,fmt(m.sma),fmt(m.ema)]));
 const pivot=box(root,'سطوح پیوت کلاسیک');el('p','محاسبه از آخرین کندل روزانه بسته‌شده برای جلسه بعد؛ این سطوح حمایت/مقاومت قطعی یا دستور معامله نیستند.',pivot);
 table(pivot,['S3','S2','S1','PP','R1','R2','R3'],[['s3','s2','s1','pp','r1','r2','r3'].map(k=>fmt(a.pivots[k]))]);
 const review=box(root,'جمع‌بندی و محدودیت تحلیل');
 if(item.indicators&&!item.stale){const v=item.indicators;el('p',`RSI(14): ${fmt(v.rsi)} — ${v.rsi<30?'اشباع فروش؛ نه تأیید کف':v.rsi>70?'اشباع خرید؛ نه دستور فروش':'خارج از محدوده اشباع'}`,review);el('p',`MACD Histogram: ${fmt(v.macd_hist)} — برای تأیید برگشت، رفتار قیمت و تداوم حرکت نیز باید بررسی شود.`,review);}else el('p','تفسیر اندیکاتوری ارائه نمی‌شود: حداقل ۶۰ کندل تازه لازم است.',review);
 el('p','سیگنال معامله تأییدشده نداریم؛ محدوده ورود، حد ضرر، اهداف، R/R و ورود پله‌ای ارائه نمی‌شود. حجم و جریان پول در این منبع موجود نیست.',review);
 }else if(tab==='performance'){
 const p=box(root,'عملکرد قیمت روزانه');table(p,['بازه تقویمی','تاریخ مبنا','بازده قیمت'],a.performance.map(x=>[x.days+' روز',x.date||'—',x.change===null?'تاریخچه ناکافی':fmt(x.change)+'٪']));el('p','مبنا آخرین کندل موجود در روز هدف یا قبل از آن است؛ کارمزد و اختلاف خرید و فروش لحاظ نشده‌اند.',p);
 }else if(tab==='history'){
 const p=box(root,'تاریخچه روزانه — جدیدترین ابتدا');table(p,['تاریخ UTC','بازگشایی','بیشترین','کمترین','پایانی'],[...c].reverse().map(r=>[new Date(r[0]*1000).toISOString().slice(0,10),...r.slice(1).map(fmt)]));
 }else{
 const panel=box(root,'نمودار تکنیکال روزانه');el('p','کندل‌های واقعی ذخیره‌شده؛ دریافت ساعتی نرخ، کندل ساعتی تولید نمی‌کند. برچسب‌های داخل نمودار لاتین هستند.',panel);
 if(c.length<60)el('p',`اکنون ${c.length} کندل داریم. RSI، Stoch RSI و MACD پس از ۶۰ کندل نمایش داده می‌شوند.`,panel,'ref-warning');
 const controls=el('div',null,panel,'ref-nav');const host=el('div',null,panel,'chart-box');
 const opts={ema20:false,ema50:false,ema200:false,vwap:false,bb:false,rsi:false,stoch:false,macd:false,flow:false,volume:false,signals:false,tradeLevels:false,pricePadding:0.18};
 referenceChart=new ReferenceCandleChart(host);const chart=referenceChart;
 const range=el('select',null,controls);range.setAttribute('aria-label','تعداد کندل نمایشی');[30,90,180,500,1500].forEach(n=>{const o=el('option',n+' کندل',range);o.value=n;});range.value='180';
 el('span',`داده موجود: ${c.length} کندل روزانه؛ انتخاب بازه بزرگ‌تر تاریخچه اضافه نمی‌کند.`,controls);
 const scale=el('select',null,controls);scale.setAttribute('aria-label','فاصله عمودی قیمت');for(const [v,label] of [['0.06','قیمت: نمای نزدیک'],['0.18','قیمت: متعادل'],['0.35','قیمت: فشرده']]){const o=el('option',label,scale);o.value=v;}scale.value='0.18';scale.onchange=()=>{opts.pricePadding=Number(scale.value);chart.setOption('pricePadding',opts.pricePadding);};
 button('تنظیم خودکار محدوده',controls,()=>{scale.value='0.18';opts.pricePadding=0.18;chart.setOption('pricePadding',0.18);});
 const redraw=()=>{const n=Number(range.value),d={};for(const [k,v] of Object.entries(a.chart))d[k]=Array.isArray(v)?v.slice(-n):v;chart.setData(d,opts);};range.onchange=redraw;
 const catalog=[
 {key:'rsi',label:'Relative Strength Index — RSI (14)',search:'شاخص قدرت نسبی',min:60},
 {key:'macd',label:'MACD (12,26,9)',search:'مکدی',min:60},
 {key:'stoch',label:'Stochastic RSI (14,14,3,3)',search:'stoch rsi استوک استوکاستیک',min:60},
 {key:'ema20',label:'EMA 20',search:'میانگین متحرک نمایی',min:20},
 {key:'ema50',label:'EMA 50',search:'میانگین متحرک نمایی',min:50},
 {key:'ema200',label:'EMA 200',search:'میانگین متحرک نمایی',min:200},
 {key:'bb',label:'Bollinger Bands (20,2)',search:'باند بولینگر',min:20},
 {key:'volume',label:'Volume — حجم معاملات',search:'حجم',reason:'منبع TGJU حجم معتبر ارائه نمی‌کند.'},
 {key:'flow',label:'Smart Money Flow — جریان پول هوشمند',search:'حجم پول هوشمند',reason:'به حجم معتبر نیاز دارد؛ از قیمت به‌تنهایی قابل محاسبه نیست.'},
 {key:'vwap',label:'VWAP',search:'میانگین موزون حجمی',reason:'حجم معتبر در دسترس نیست.'}
 ];
 const active=el('div',null,panel,'ref-nav');active.setAttribute('aria-label','اندیکاتورهای فعال');
 const dialog=el('dialog',null,panel,'ref-indicators');dialog.setAttribute('aria-labelledby','ref-indicator-title');
 const header=el('div',null,dialog,'ref-nav');el('h3','Indicators — اندیکاتورها',header).id='ref-indicator-title';
 button('بستن ×',header,()=>dialog.close());
 const search=el('input',null,dialog);search.type='search';search.placeholder='جست‌وجوی اندیکاتور…';search.setAttribute('aria-label','جست‌وجوی اندیکاتور');
 el('p','انتخاب هر مورد آن را به نمودار اضافه می‌کند؛ برداشتن تیک آن را حذف می‌کند.',dialog);
 const list=el('div',null,dialog,'ref-indicator-list');
 const selected=()=>{active.replaceChildren();for(const x of catalog.filter(x=>opts[x.key]))button(x.label+' ×',active,()=>{opts[x.key]=false;chart.setOption(x.key,false);selected();paint();});};
 const paint=()=>{list.replaceChildren();const q=search.value.trim().toLowerCase();const matches=catalog.filter(x=>(x.label+' '+x.search).toLowerCase().includes(q));
 if(!matches.length)el('p','اندیکاتوری پیدا نشد.',list);
 for(const x of matches){const row=el('label',null,list,'ref-indicator-row');const input=el('input',null,row);input.type='checkbox';input.checked=!!opts[x.key];const reason=x.reason||(c.length<x.min?`حداقل ${x.min} کندل لازم است؛ اکنون ${c.length} کندل موجود است.`:'');input.disabled=!!reason;
 const text=el('span',null,row);el('strong',x.label,text);if(reason)el('small',reason,text);
 input.onchange=()=>{opts[x.key]=input.checked;chart.setOption(x.key,input.checked);selected();};
 }};
 search.oninput=paint;
 const trigger=button('Indicators — اندیکاتورها',controls,()=>{search.value='';paint();dialog.showModal();search.focus();});trigger.setAttribute('aria-haspopup','dialog');
 dialog.addEventListener('close',()=>trigger.focus());
 dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
 button('حذف همه اندیکاتورها',controls,()=>{for(const x of catalog)opts[x.key]=false;redraw();selected();paint();});

 redraw();
 }
 const link=el('a','مشاهده منبع TGJU',root);link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';el('p','تحلیل کمی آموزشی است، نه توصیه سرمایه‌گذاری. اشباع فروش به‌تنهایی سیگنال خرید نیست.',root);
 }catch(e){if(view.contains(root))status.textContent='خطا: '+e.message;}
 function drawLine(parent,c){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 600 180');svg.style.width='100%';svg.setAttribute('role','img');svg.setAttribute('aria-label','روند قیمت پایانی');const values=c.slice(-90).map(r=>r[4]),lo=Math.min(...values),span=Math.max(...values)-lo||1;const line=document.createElementNS(svg.namespaceURI,'polyline');line.setAttribute('points',values.map((v,i)=>`${10+i*580/Math.max(1,values.length-1)},${170-(v-lo)/span*160}`).join(' '));line.setAttribute('stroke','#0369a1');line.setAttribute('stroke-width','2');line.setAttribute('fill','none');svg.append(line);parent.append(svg);}
}
