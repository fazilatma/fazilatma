import {test} from 'node:test';import assert from 'node:assert/strict';
import {referenceAnalysis} from './reference-analysis.mjs';
const rows=n=>Array.from({length:n},(_,i)=>[1700000000+i*86400,100,110,90,100]);
test('price-only profile gates history and never fabricates volume',()=>{
 const a=referenceAnalysis(rows(31));assert.equal(a.moving.find(x=>x.period===50).ema,null);assert.equal(a.moving[0].sma,100);assert.ok(a.chart.rsi.every(x=>x===null));assert.ok(a.chart.volume.every(x=>x===null));assert.equal(a.performance.find(x=>x.days===90).change,null);
 assert.deepEqual(a.pivots,{pp:100,s1:90,s2:80,s3:70,r1:110,r2:120,r3:130});
 assert.equal(a.chart.bb_up[18],null);assert.equal(a.chart.bb_up[19],100);assert.equal(a.chart.bb_low[19],100);
 const b=referenceAnalysis(rows(250));assert.equal(b.chart.ema200[198],null);assert.ok(Math.abs(b.chart.ema200[199]-100)<1e-9);assert.equal(b.chart.rsi[58],null);assert.ok(Number.isFinite(b.chart.rsi[59]));assert.equal(b.performance[0].change,0);
 assert.equal(referenceAnalysis([]),null);
});

test('reference renderer keeps separate oscillator ranges and isolates equity renderer',async()=>{
 const {referenceChart}=await import('./scripts/reference-chart.mjs');const {readFileSync}=await import('node:fs');
 const original=readFileSync('../bourse-ai-node/static/chart.js','utf8');const rendered=referenceChart(original);
 assert.ok(rendered.includes('window.ReferenceCandleChart = Chart'));
 assert.ok(rendered.includes("if (this.opts.rsi) list.push('rsi'); if (this.opts.stoch) list.push('stoch');"));
 assert.ok(rendered.includes("upper=oscillator==='rsi'?70:80, lower=oscillator==='rsi'?30:20"));
 assert.ok(rendered.includes('this.opts.pricePadding ?? 0.18'));
 assert.ok(original.includes("if (showOsc) list.push('osc');"));assert.throws(()=>referenceChart('changed template'));
});
