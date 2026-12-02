#!/usr/bin/env node
'use strict';
/*
 * کالیبراسیون و اعتبارسنجی موتور امتیازدهی (پورت ۱:۱ از backtest.py)
 * برای هر نقطه از تاریخ، امتیاز را «همان‌طور که در آن لحظه محاسبه می‌شد» می‌گیریم
 * (بدون نگاه به آینده) و با بازده واقعی ۱۰/۲۰/۴۰ روز بعد مقایسه می‌کنیم.
 * اجرا:  node backtest.js
 */
const path = require('path');
const analytics = require('./app/analytics');
const data = require('./app/data');
const { median, percentile, corrcoef, pyFixed } = require('./app/py');

function analyze_at(S, i) {
  const sub = {};
  for (const k of Object.keys(S)) sub[k] = Array.isArray(S[k]) ? S[k].slice(0, i + 1) : S[k];
  return analytics.analyze(sub);
}

const pad = (s, w) => String(s).padStart(w);
const padL = (s, w) => String(s).padEnd(w);

async function main(limit_per_market = 12, step = 7) {
  const rows = [];
  for (const mk of Object.keys(data.MARKETS)) {
    const bench = data.bench_symbol(mk);
    const [bc] = await data.get_candles(mk, bench);
    for (const item of data.MARKETS[mk].symbols.slice(0, limit_per_market)) {
      if (item.symbol === bench) continue;
      const [c] = await data.get_candles(mk, item.symbol);
      const S = analytics.build(c, bc);
      const n = S.close.length;
      for (let i = 300; i < n - 45; i += step) {
        let A;
        try { A = analyze_at(S, i); } catch (e) { continue; }
        rows.push({ score: A.score, exh: A.exhaustion, flow: A.flow, all_low: A.all_low, action: A.action,
                    f10: (S.close[i + 10] / S.close[i] - 1) * 100, f20: (S.close[i + 20] / S.close[i] - 1) * 100, f40: (S.close[i + 40] / S.close[i] - 1) * 100 });
      }
    }
  }
  if (!rows.length) { console.log('داده‌ای برای آزمون نیست'); return; }
  const sc = rows.map((r) => r.score);
  console.log(`\nتعداد نمونه: ${rows.length}   |  امتیاز: میانه ${pyFixed(median(sc), 1)}، صدک۹۹ ${pyFixed(percentile(sc, 99), 1)}`);
  console.log('\n--- بازده بر حسب امتیاز (۲۰ روز) ---');
  console.log(`${pad('بازه امتیاز', 14)} | ${pad('تعداد', 6)} | ${pad('میانگین بازده', 13)} | ${pad('نرخ برد', 8)} | ${pad('میانه', 8)}`);
  for (const [lo, hi] of [[0, 30], [30, 40], [40, 50], [50, 60], [60, 70], [70, 101]]) {
    const f = rows.filter((r) => r.score >= lo && r.score < hi).map((r) => r.f20);
    if (f.length < 5) continue;
    const mean = f.reduce((a, b) => a + b, 0) / f.length;
    const win = f.filter((x) => x > 0).length / f.length * 100;
    console.log(`${pad(lo, 6)}-${padL(hi - 1, 6)} | ${pad(f.length, 6)} | ${pad(pyFixed(mean, 2) + '٪', 13)} | ${pad(pyFixed(win, 1) + '٪', 8)} | ${pad(pyFixed(median(f), 2) + '٪', 8)}`);
  }
  console.log('\n--- سیگنال‌ها ---');
  for (const act of ['BUY', 'ACCUMULATE', 'WATCH', 'HOLD', 'REDUCE', 'SELL']) {
    const rs = rows.filter((r) => r.action === act);
    if (rs.length < 3) continue;
    const m = (k) => rs.reduce((a, r) => a + r[k], 0) / rs.length;
    const w20 = rs.filter((r) => r.f20 > 0).length / rs.length * 100;
    console.log(`${padL(act, 11)} n=${pad(rs.length, 5)} | ۲۰روز: ${pad(pyFixed(m('f20'), 2) + '٪', 6)} (برد ${pad(pyFixed(w20, 1) + '٪', 4)}) | ۴۰روز: ${pad(pyFixed(m('f40'), 2) + '٪', 6)}`);
  }
  const al = rows.filter((r) => r.all_low);
  if (al.length >= 5) {
    const m = al.reduce((a, r) => a + r.f20, 0) / al.length;
    const w = al.filter((r) => r.f20 > 0).length / al.length * 100;
    console.log(`\n🎯 الگوی «هر سه در کف»: n=${al.length}  →  میانگین ۲۰ روز ${pyFixed(m, 2)}٪، نرخ برد ${pyFixed(w, 1)}٪`);
  }
  // همبستگی رتبه‌ای اسپیرمن
  const ranks = (arr) => arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x, r) => [x[1], r]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const rc = corrcoef(ranks(sc), ranks(rows.map((r) => r.f20)));
  console.log(`همبستگی رتبه‌ای امتیاز با بازده ۲۰ روزه: ${pyFixed(rc, 3)}`);
}

if (require.main === module) main();
module.exports = { main, analyze_at };
