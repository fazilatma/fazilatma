#!/usr/bin/env node
'use strict';
/*
 * بازتولید داده داخلی (شبیه‌سازی) با چرخه‌های واقع‌گرایانه — نیاز به شبکه ندارد. (پورت ۱:۱ از seed.py)
 * اجرا:  node seed.js
 * نکته: مولد تصادفی Node با NumPy/PCG64 نسخهٔ پایتون یکی نیست؛ اگر این اسکریپت را اجرا کنید،
 * دادهٔ شبیه‌سازیِ نمادها (که فقط برای آزمون موتور است) با اعداد نسخهٔ پایتون فرق می‌کند.
 * فایل‌های کش همراه پروژه همان اعداد نسخهٔ پایتون را دارند؛ این اسکریپت را فقط وقتی اجرا کنید
 * که بخواهید کش را از نو بسازید.
 */
const data = require('./app/data');

function main() {
  const t0 = Date.now();
  let n = 0;
  for (const [mk, item] of data.all_symbols()) {
    const sym = item.symbol;
    data.save_cached(mk, sym, { symbol: sym, market: mk, source: 'sim', updated: Date.now() / 1000, candles: data.synth_candles(sym, mk) });
    n++;
  }
  console.log(`seeded ${n} symbols in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) main();
module.exports = { main };
