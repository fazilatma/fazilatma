// Derive an isolated price-only renderer; do not change the equity chart.
export function referenceChart(source){
 const replace=(a,b)=>{if(!source.includes(a))throw Error('Chart template changed: '+a.slice(0,60));source=source.replace(a,b);};
 replace('window.CandleChart = Chart','window.ReferenceCandleChart = Chart');
 replace('const GAP = 14, PADX = 8, TOP = 8, DATE_H = 26;', 'const GAP = 6, PADX = 12, TOP = 12, DATE_H = 30;');
 replace('const heights = { price: 310, vol: 68, osc: 104, macd: 88, flow: 80 };','const heights = { price: Math.min(360,Math.max(240,W*0.27)), vol: 68, rsi: 120, stoch: 120, macd: 120, flow: 80 };');
 replace("if (showOsc) list.push('osc');", "if (this.opts.rsi) list.push('rsi'); if (this.opts.stoch) list.push('stoch');");
 replace('const padV = (mx - mn) * 0.06 || 1;', 'const padV = (mx - mn) * (this.opts.pricePadding ?? 0.18) || Math.max(Math.abs(mx)*0.01,1);');
 replace('mn -= padV; mx += padV * 1.5;', 'mn -= padV; mx += padV;');
 replace('const bw = Math.max(1, Math.min(10, slot * 0.68));','const bw = Math.max(1, Math.min(8, slot * 0.62));');
 replace('const slot = Math.max(1, (plotW - LG) / n);','const slot = Math.max(1, (plotW - LG) / (n + 2)); this._hitSlot=slot;');
 replace('let i = Math.floor(((x - L) / W) * n);','let i = Math.floor((x - L) / (this._hitSlot || (W/n)));');
 const start=source.indexOf('      if (showOsc) {'),end=source.indexOf('      /* ================= قاب MACD',start);
 if(start<0||end<0)throw Error('Oscillator template changed');
 let block=source.slice(start,end).replace('if (showOsc) {',"for (const oscillator of ['rsi','stoch'].filter(k=>this.opts[k])) {").replace("const op = pane('osc');","const op = pane(oscillator); const upper=oscillator==='rsi'?70:80, lower=oscillator==='rsi'?30:20;");
 block=block.replaceAll('this.opts.rsi',"oscillator==='rsi'").replaceAll('this.opts.stoch',"oscillator==='stoch'").replaceAll('YZ(70)','YZ(upper)').replaceAll('YZ(30)','YZ(lower)').replace('[100, 70, 50, 30, 0]','[100, upper, 50, lower, 0]').replace('[[70,','[[upper,').replace('], [30,','], [lower,');
 source=source.slice(0,start)+block+source.slice(end);
 return source;
}
