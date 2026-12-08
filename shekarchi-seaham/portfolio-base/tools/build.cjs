// Rebuild an auditable research base; never infer official identity from a code.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const analytics=require('../../bourse-ai-node/app/analytics');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const date=t=>new Date(t*1000).toISOString().slice(0,10);
const filenameMap=JSON.parse(fs.readFileSync(path.join(root,'filename-map.json'),'utf8'));
const groups={};const manifest=[];
for(const file of fs.readdirSync(path.join(root,'raw')).filter(f=>f.endsWith('.csv')).sort()){
 const raw=fs.readFileSync(path.join(root,'raw',file));
 const lines=raw.toString('utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/);
 if(lines.shift().trim()!=='Date,Time,Open,High,Low,Close,Volume')throw Error('Unexpected header: '+file);
 const code=filenameMap[file]||file.split('-2')[0];const rows=[];const invalid=[];
 lines.forEach((line,i)=>{
  const c=line.split(',');const ds=c[0];const t=Date.UTC(+ds.slice(0,4),+ds.slice(4,6)-1,+ds.slice(6,8))/1000;
  const row=[t,...c.slice(2).map(Number)];
  if(c.length!==7||!/^\d{8}$/.test(ds)||!Number.isFinite(t)||date(t).replaceAll('-','')!==ds||c[1]!=='000000'||!row.every(Number.isFinite)||row[4]<=0||row[5]<0||row[3]>Math.min(row[1],row[4])||row[2]<Math.max(row[1],row[4]))invalid.push(i+2);
  else rows.push(row);
 });
 const record={file,code,sha256:sha(raw),rows:rows.length,invalid_lines:invalid};manifest.push(record);
 (groups[code]??=[]).push({...record,candles:rows});
}
fs.mkdirSync(path.join(root,'normalized'),{recursive:true});
const registryPath=path.join(root,'identity.json');const identities=fs.existsSync(registryPath)?JSON.parse(fs.readFileSync(registryPath)):{};
const instruments=[];
for(const [code,versions]of Object.entries(groups)){
 identities[code]??={name:null,asset_class:null,sector:null,currency:null,adjustment:null,provider:null,confirmed:false};
 const byDate=new Map();const conflicts=[];let duplicateRows=0;
 for(const v of versions)for(const r of v.candles){if(byDate.has(r[0])){if(JSON.stringify(byDate.get(r[0]))!==JSON.stringify(r))conflicts.push({date:date(r[0]),file:v.file,previous:byDate.get(r[0]),incoming:r});else duplicateRows++;}else byDate.set(r[0],r);}
 const candles=[...byDate.values()].sort((a,b)=>a[0]-b[0]);
 const gaps=[];for(let i=1;i<candles.length;i++){const days=(candles[i][0]-candles[i-1][0])/86400;if(days>10)gaps.push({from:date(candles[i-1][0]),to:date(candles[i][0]),calendar_days:days});}
 const blockers=[];
 if(!identities[code].confirmed)blockers.push('identity_and_metadata_unconfirmed');
 if(versions.some(v=>v.invalid_lines.length))blockers.push('invalid_rows');
 if(conflicts.length)blockers.push('conflicting_history');
 if(candles.length<250)blockers.push('short_history_under_250');
 if(gaps.length)blockers.push('long_gaps_need_review');
 const tail=candles.slice(-20);const zero=tail.filter(r=>r[5]===0).length;
 if(zero)blockers.push('zero_volume_recently');
 const flat=candles.filter(r=>r[1]===r[2]&&r[2]===r[3]&&r[3]===r[4]).length;
 const entry={code,identity:identities[code],files:versions.map(v=>v.file),rows:candles.length,first_date:date(candles[0][0]),last_date:date(candles.at(-1)[0]),last_close:candles.at(-1)[4],duplicate_rows_removed:duplicateRows,conflicts,invalid_lines:versions.flatMap(v=>v.invalid_lines.map(line=>({file:v.file,line}))),gaps,flat_candles:flat,zero_volume_last20:zero,mean_volume_last20:tail.reduce((s,r)=>s+r[5],0)/tail.length,blockers,allocation_enabled:false};
 if(candles.length>=40&&!conflicts.length&&!entry.invalid_lines.length){const S=analytics.build(candles,candles);const a=analytics.analyze(S,0.8);entry.research={benchmark:'unavailable; relative strength neutralized with self series',risk_multiplier:0.8,action:a.action,score:a.score,rsi:a.detail.rsi,stoch:a.detail.stoch_rsi,macd_hist:a.detail.macd_hist,trade:a.trade,notice:'Historical technical calculation only. Not validated for allocation or different asset classes.'};}
 // Conflicting data never becomes silently selected canonical history.
 fs.writeFileSync(path.join(root,'normalized',code+'.json'),JSON.stringify({code,status:conflicts.length?'quarantined':'research_only',candles:conflicts.length?[]:candles},null,2)+'\n');
 instruments.push(entry);
}
const latest=Math.max(...instruments.map(x=>Date.parse(x.last_date)));
for(const x of instruments){x.lag_days_vs_batch_latest=(latest-Date.parse(x.last_date))/86400000;if(x.lag_days_vs_batch_latest>7)x.blockers.push('older_than_batch_by_over_7_days');}
fs.writeFileSync(registryPath,JSON.stringify(identities,null,2)+'\n');
fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
fs.writeFileSync(path.join(root,'catalog.json'),JSON.stringify({schema_version:1,source:'user-supplied exports; provenance pending confirmation',allocation_enabled:false,instruments},null,2)+'\n');
let md='# پایگاه اولیه فایل‌های سبد پیشنهادی\n\nاین گزارش پژوهشی است، نه سیگنال خرید امروز یا تخصیص سبد. نام، نوع ابزار، واحد، تعدیل و منبع فایل‌های این بسته نیازمند تأییدند. داده فرضی تولید نشده است.\n\n| کد | نام ارسالی | کندل | شروع | پایان | نسخه فایل | ردیف تکراری حذف‌شده | تعارض | فاصله بیش از ۱۰ روز | حجم صفر در ۲۰ کندل آخر | ردیف نامعتبر در فایل‌ها |\n|---|---|---:|---|---|---:|---:|---:|---:|---:|---:|\n';
for(const x of instruments)md+=`| ${x.code} | ${x.identity.name||'تعیین نشده'} | ${x.rows} | ${x.first_date} | ${x.last_date} | ${x.files.length} | ${x.duplicate_rows_removed} | ${x.conflicts.length} | ${x.gaps.length} | ${x.zero_volume_last20} | ${x.invalid_lines.length} |\n`;
md+='\n## نحوه استفاده\n\n- فایل‌های اصلی بدون تغییر در raw و هش SHA256 آن‌ها در manifest.json هستند.\n- داده استانداردشده هر کد در normalized است؛ کدهای متفاوت حتی با پیشوند مشترک ادغام نمی‌شوند.\n- catalog.json شامل کنترل کیفیت و محاسبات تکنیکال پژوهشی است؛ ضریب احتیاط ثابت ۰٫۸ جای شاخص واقعی نیست.\n- identity.json محل ثبت نام رسمی، نوع دارایی، صنعت، واحد قیمت، تعدیل و منبع پس از تأیید شماست.\n- فایل‌های تکراری با قیمت متفاوت قرنطینه می‌شوند؛ تاریخچه جدید و قدیمِ تعدیل‌شده بدون بررسی به هم چسبانده نمی‌شوند.\n- فاصله تقویمی لزوماً داده گمشده نیست: توقف نماد یا تعطیلی باید بررسی شود.\n- هیچ فایل این بسته وارد تحلیل فعال سایت نشده و تخصیص سبد برای همه غیرفعال است.\n- برای فعال‌کردن سبد: تأیید هویت و کیفیت، شاخص مرجع هم‌تاریخ، بررسی نقدشوندگی/نوع ابزار، سرمایه و بودجه ریسک، و آزمون تاریخی لازم است.\n- برای بازسازی: `node tools/build.cjs` از همین پوشه.\n';
fs.writeFileSync(path.join(root,'REPORT.md'),md);
console.log(JSON.stringify(instruments.map(({code,rows,last_date,duplicate_rows_removed,conflicts,gaps,zero_volume_last20})=>({code,rows,last_date,duplicate_rows_removed,conflicts:conflicts.length,gaps:gaps.length,zero_volume_last20})),null,2));
