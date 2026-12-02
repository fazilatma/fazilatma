/* ------------------------------------------------------------------
   موتور نمودار — کانواس خالص، بدون وابستگی خارجی
   چیدمان: هر اندیکاتور در یک «قاب» مستقل با عنوان، محور عددی گِرد،
   برچسب مقدار فعلی و نوارهای رنگی رنج (مثل چارت‌های کارگزاری)
------------------------------------------------------------------- */
(function () {
  const FONT = '12px Vazirmatn, IRANSans, Tahoma, sans-serif';
  const FONT_SM = '11px Vazirmatn, IRANSans, Tahoma, sans-serif';

  function niceStep(span, count) {
    const raw = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const norm = raw / mag;
    const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    return mag * mult;
  }
  function decimalsFor(step) {
    if (step >= 1) return 0;
    if (step >= 0.1) return 1;
    if (step >= 0.01) return 2;
    return 3;
  }
  function compact(v, dec) {
    const a = Math.abs(v);
    const sgn = v < 0 ? '-' : '';
    const f = (x, d) => x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    if (a >= 1e9) return sgn + f(a / 1e9, a >= 1e10 ? 0 : 1) + 'B';
    if (a >= 1e7) return sgn + f(a / 1e6, 0) + 'M';
    if (a >= 1e6) return sgn + f(a / 1e6, 1) + 'M';
    if (a >= 1e5) return sgn + f(a / 1e3, 0) + 'K';
    return f(v, dec);
  }

  class Chart {
    constructor(host) {
      this.host = host;
      this.host.style.position = 'relative';
      this.canvas = document.createElement('canvas');
      this.canvas.style.width = '100%';
      this.canvas.style.display = 'block';
      this.host.appendChild(this.canvas);
      this.tip = document.createElement('div');
      this.tip.className = 'chart-tip';
      this.tip.style.display = 'none';
      this.host.appendChild(this.tip);
      this.data = null;
      this.opts = {
        ema20: true, ema50: true, ema200: true, vwap: false, bb: true,
        rsi: true, stoch: true, macd: true, flow: true, volume: true,
        signals: true, tradeLevels: true,
      };
      this.signals = [];
      this.levels = null;
      this.hover = -1;
      this.colors = {
        up: '#22c55e', down: '#ef4444', grid: 'rgba(148,163,184,.10)',
        gridStrong: 'rgba(148,163,184,.22)', text: '#94a3b8', dim: '#5b6b83',
        ema20: '#38bdf8', ema50: '#f59e0b', ema200: '#a78bfa',
        vwap: '#f472b6', bb: 'rgba(56,189,248,.45)', rsi: '#38bdf8', rsi6: '#818cf8',
        stoch: '#f59e0b', stochD: '#fb923c', macd: '#38bdf8', macdSig: '#f59e0b',
        histPos: 'rgba(34,197,94,.8)', histNeg: 'rgba(239,68,68,.8)', flow: '#22d3ee',
        frame: 'rgba(148,163,184,.10)', frameBg: 'rgba(148,163,184,.028)',
      };
      this._bind();
      window.addEventListener('resize', () => this.render());
    }

    _bind() {
      const move = (e) => {
        if (!this.data) return;
        const r = this.canvas.getBoundingClientRect();
        const x = e.clientX - r.left;
        const n = this.data.dates.length;
        const L = this.pad.left, W = this.plotW;
        let i = Math.floor(((x - L) / W) * n);
        i = Math.max(0, Math.min(n - 1, i));
        this.hover = i;
        this.render();
        this._tip(e.clientX - r.left, e.clientY - r.top, r, i);
      };
      this.canvas.addEventListener('mousemove', move);
      this.canvas.addEventListener('mouseleave', () => {
        this.hover = -1; this.tip.style.display = 'none'; this.render();
      });
      this.canvas.addEventListener('touchmove', (e) => {
        if (e.touches[0]) move(e.touches[0]);
      }, { passive: true });
    }

    setData(data, opts) {
      this.data = data;
      this.barOffset = data.bar_offset || 0;
      if (opts) Object.assign(this.opts, opts);
      this.render();
    }

    setOption(k, v) { this.opts[k] = v; this.render(); }

    setSignals(list, levels) {
      this.signals = Array.isArray(list) ? list : [];
      this.levels = levels || null;
      this.render();
    }

    _fmt(v, dec) {
      if (v == null || isNaN(v)) return '—';
      if (dec == null) {
        const a = Math.abs(v);
        dec = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4;
      }
      return Number(v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    _tip(x, y, rect, i) {
      const d = this.data;
      const price = d.close[i];
      if (price == null) { this.tip.style.display = 'none'; return; }
      const dt = new Date(d.dates[i]);
      const date = dt.toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' });
      const chg = i > 0 && d.close[i - 1] ? ((price / d.close[i - 1] - 1) * 100) : 0;
      const row = (l, v, c) => `<div class="tr"><span>${l}</span><b style="color:${c || '#e2e8f0'}">${v}</b></div>`;
      let html = `<div class="tip-date">${date}</div>`;
      html += row('قیمت', this._fmt(price), chg >= 0 ? '#22c55e' : '#ef4444');
      html += row('تغییر', (chg >= 0 ? '+' : '') + chg.toFixed(2) + '٪', chg >= 0 ? '#22c55e' : '#ef4444');
      html += row('حجم', Math.round(d.volume[i] || 0).toLocaleString('en-US'));
      if (this.opts.rsi) html += row('RSI(14)', (d.rsi[i] ?? 0).toFixed(1));
      if (this.opts.stoch) html += row('Stoch RSI', (d.stoch[i] ?? 0).toFixed(1));
      if (this.opts.macd) html += row('MACD Hist', (d.macd_hist[i] ?? 0).toFixed(3), d.macd_hist[i] >= 0 ? '#22c55e' : '#ef4444');
      if (this.opts.flow) html += row('جریان پول', (d.flow[i] ?? 0).toFixed(1), d.flow[i] >= 0 ? '#22d3ee' : '#f87171');
      this.tip.innerHTML = html;
      this.tip.style.display = 'block';
      const tw = 178;
      let left = x + 16;
      if (left + tw > rect.width) left = x - tw - 16;
      let top = Math.max(8, Math.min(y - 40, rect.height - 150));
      this.tip.style.left = left + 'px';
      this.tip.style.top = top + 'px';
    }

    /* ---------------- helpers ---------------- */
    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    _tagSafe(ctx, pane, tags, yVal, text, color) {
      // جلوگیری از روی‌هم‌افتادن برچسب‌ها در یک قاب
      const minY = pane.top + pane.head + 9;
      const maxY = pane.top + pane.h - 9;
      const occ = (pane._ticks || []).concat(tags);
      let y = Math.max(minY, Math.min(maxY, yVal));
      let guard = 0;
      while (occ.some((t) => Math.abs(t - y) < 18) && guard++ < 14) {
        y += 19;
        if (y > maxY) { y = Math.max(minY, yVal - 19 * guard); }
      }
      tags.push(y);
      this._tag(ctx, 0, y, text, color, 'right');
    }

    _tag(ctx, x, y, text, color, align) {
      ctx.font = FONT_SM;
      const tw = ctx.measureText(text).width + 12;
      const h = 17;
      const rightEdge = this.pad.right ? this._W - this.pad.right - 3 : x;
      const tx = align === 'left' ? x : (x === 0 ? rightEdge - tw : x - tw);
      this._roundRect(ctx, tx, y - h / 2, tw, h, 4);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = '#08111f';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, tx + tw / 2, y + 0.5);
      ctx.textAlign = 'left';
    }

    /* ---------------- main render ---------------- */
    render() {
      const d = this.data;
      const host = this.host;
      if (!d || !d.dates) return;

      const dpr = window.devicePixelRatio || 1;
      // در موبایل، نمودار حداقل عرض دارد و افقی اسکرول می‌شود تا کندل‌ها خوانا بمانند
      const narrow = host.clientWidth > 0 && host.clientWidth < 560;
      const W = narrow ? 560 : Math.max(280, host.clientWidth);
      if (narrow) {
        this.canvas.style.width = W + 'px';
        host.style.overflowX = 'auto';
        host.style.overflowY = 'hidden';
      } else {
        this.canvas.style.width = '100%';
        host.style.overflowX = 'hidden';
      }
      this._W = W;
      const showOsc = this.opts.rsi || this.opts.stoch;

      // ---- چیدمان قاب‌ها ----
      const GAP = 14, PADX = 8, TOP = 8, DATE_H = 26;
      const heights = { price: 310, vol: 68, osc: 104, macd: 88, flow: 80 };
      const list = ['price'];
      if (this.opts.volume) list.push('vol');
      if (showOsc) list.push('osc');
      if (this.opts.macd) list.push('macd');
      if (this.opts.flow) list.push('flow');

      let totalH = TOP + DATE_H;
      list.forEach((k) => { totalH += heights[k] + GAP; });
      totalH += 4;

      this.canvas.width = Math.floor(W * dpr);
      this.canvas.height = Math.floor(totalH * dpr);
      this.canvas.style.height = totalH + 'px';
      const ctx = this.canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.direction = 'ltr';
      ctx.clearRect(0, 0, W, totalH);
      ctx.font = FONT;

      // ---- عرض ستون محور (محاسبه بر اساس بلندترین برچسب) ----
      const n = d.dates.length;
      const priceVals = [];
      for (let i = 0; i < n; i++) {
        if (d.high[i] != null) priceVals.push(d.high[i]);
        if (d.low[i] != null) priceVals.push(d.low[i]);
      }
      const pMin = Math.min(...priceVals), pMax = Math.max(...priceVals);
      const pStep = niceStep((pMax - pMin) || 1, 5);
      const pDec = decimalsFor(pStep);
      ctx.font = FONT_SM;
      let labelW = 0;
      for (let v = Math.ceil(pMin / pStep) * pStep; v <= pMax + 1e-9; v += pStep) {
        labelW = Math.max(labelW, ctx.measureText(compact(v, pDec)).width);
      }
      labelW = Math.max(labelW, ctx.measureText('100').width, 34);
      const axisW = Math.round(labelW + 18);

      const pad = { left: PADX, right: axisW };
      this.pad = pad;
      const L = pad.left;
      const R = W - pad.right;
      const plotW = Math.max(50, R - L);
      this.plotW = plotW;
      const LG = 52;                       // حاشیه راست داخل قاب برای برچسب مقدار
      const slot = Math.max(1, (plotW - LG) / n);
      const bw = Math.max(1, Math.min(10, slot * 0.68));
      const X = (i) => L + (i + 0.5) * slot;
      const XR = L + plotW - LG;   // لبه راست کندل‌ها

      // ---- ساخت قاب‌ها ----
      const panes = [];
      let y = TOP;
      list.forEach((k) => {
        panes.push({ name: k, top: y, h: heights[k], head: 17 });
        y += heights[k] + GAP;
      });
      const pane = (name) => panes.find((p) => p.name === name);

      // پس‌زمینه و خط جداکننده هر قاب
      panes.forEach((p) => {
        this._roundRect(ctx, L - 4, p.top - 2, R - L + 8 + axisW - 6, p.h + 4, 8);
        ctx.fillStyle = this.colors.frameBg;
        ctx.fill();
        ctx.strokeStyle = this.colors.frame;
        ctx.lineWidth = 1;
        ctx.stroke();
      });

      const drawHGrid = (p, mn, mx, ticks, fmt, opts2) => {
        const o = opts2 || {};
        p._ticks = [];
        ctx.font = FONT_SM;
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 1;
        ticks.forEach((v) => {
          const yy = p.top + p.head + (p.h - p.head) * (1 - (v - mn) / (mx - mn || 1));
          ctx.strokeStyle = v === 0 && o.zero ? this.colors.gridStrong : this.colors.grid;
          ctx.setLineDash(v === 0 && o.zero ? [] : [2, 4]);
          ctx.beginPath();
          ctx.moveTo(L, yy);
          ctx.lineTo(R, yy);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = o.zero && v === 0 ? '#cbd5e1' : this.colors.dim;
          ctx.textAlign = 'left';
          ctx.fillText(fmt(v), R + 7, yy);
          p._ticks.push(yy);
        });
      };

      /* ================= قاب قیمت ================= */
      const pp = pane('price');
      const overlays = [];
      const on = (k) => this.opts[k];
      if (on('ema20')) overlays.push(d.ema20);
      if (on('ema50')) overlays.push(d.ema50);
      if (on('ema200')) overlays.push(d.ema200);
      if (on('vwap')) overlays.push(d.vwap);
      if (on('bb')) overlays.push(d.bb_up, d.bb_low);

      let mn = Infinity, mx = -Infinity;
      [d.high, d.low, ...overlays].forEach((arr) => {
        if (!arr) return;
        for (let i = 0; i < n; i++) {
          const v = arr[i];
          if (v == null || isNaN(v)) continue;
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      });
      if (!isFinite(mn)) { mn = 0; mx = 1; }
      const padV = (mx - mn) * 0.06 || 1;
      mn -= padV; mx += padV * 1.5;
      // سطوح معامله (حد ضرر / بازهٔ خرید / بازهٔ فروش) را هم در محدودهٔ محور بگیریم تا روی چارت دیده شوند —
      // اما حداکثر ۶۰٪ دامنهٔ کندل‌ها به هر طرف گسترش، تا نمودار له نشود
      if (this.opts.tradeLevels && this.levels) {
        const lv0 = this.levels;
        const want = [];
        if (lv0.stop != null) want.push(lv0.stop);
        if (lv0.buy_zone) want.push(lv0.buy_zone[0], lv0.buy_zone[1]);
        if (lv0.sell_range) want.push(lv0.sell_range[0], lv0.sell_range[1]);
        if (want.length) {
          const rng0 = mx - mn;
          mn = Math.min(mn, Math.max(Math.min(...want), mn - rng0 * 0.6));
          mx = Math.max(mx, Math.min(Math.max(...want), mx + rng0 * 0.6));
        }
      }
      const plotTop = pp.top + pp.head;
      const plotH = pp.h - pp.head;
      const Y = (v) => plotTop + plotH - ((v - mn) / (mx - mn)) * plotH;
      const stepP = niceStep(mx - mn, 6);
      const decP = decimalsFor(stepP);
      const ticksP = [];
      for (let v = Math.ceil(mn / stepP) * stepP; v <= mx + 1e-9; v += stepP) ticksP.push(v);
      drawHGrid(pp, mn, mx, ticksP, (v) => compact(v, decP));

      // باند بولینگر (دو خط نازک، بدون پرکردن تا نمودار تمیز بماند)
      if (on('bb')) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = 'rgba(56,189,248,.42)';
        ctx.lineWidth = 1;
        [d.bb_up, d.bb_low].forEach((arr) => {
          if (!arr) return;
          ctx.beginPath();
          let st = false;
          for (let i = 0; i < n; i++) {
            const v = arr[i];
            if (v == null || isNaN(v)) { st = false; continue; }
            st ? ctx.lineTo(X(i), Y(v)) : (ctx.moveTo(X(i), Y(v)), (st = true));
          }
          ctx.stroke();
        });
        ctx.restore();
      }

      // کندل‌ها
      for (let i = 0; i < n; i++) {
        const o = d.open[i], c = d.close[i], hi = d.high[i], lo = d.low[i];
        if (o == null || c == null) continue;
        const up = c >= o;
        const col = up ? this.colors.up : this.colors.down;
        const x = X(i);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, Y(hi));
        ctx.lineTo(x, Y(lo));
        ctx.stroke();
        const y1 = Y(Math.max(o, c)), y2 = Y(Math.min(o, c));
        ctx.globalAlpha = 0.95;
        ctx.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
        ctx.globalAlpha = 1;
      }

      // ---------- نشانه‌های سیگنال روی نمودار ----------
      if (this.opts.signals && this.signals && this.signals.length) {
        const offset = (this.barOffset || 0);
        const drawMarker = (i, kind) => {
          const x = X(i), yv = Y(d.close[i]);
          if (x < L - 4 || x > XR + 4) return;
          ctx.save();
          if (kind === 'BUY') {                       // فلش سبز رو به بالا زیر کندل
            ctx.fillStyle = 'rgba(34,197,94,.92)';
            ctx.strokeStyle = 'rgba(6,30,15,.9)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, yv - 6);
            ctx.lineTo(x - 5.5, yv + 5);
            ctx.lineTo(x + 5.5, yv + 5);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          } else if (kind === 'ACCUMULATE') {         // مثلث توخالی فیروزه‌ای
            ctx.strokeStyle = 'rgba(34,211,238,.95)';
            ctx.fillStyle = 'rgba(34,211,238,.18)';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(x, yv - 4);
            ctx.lineTo(x - 5, yv + 5);
            ctx.lineTo(x + 5, yv + 5);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          } else {                                     // فروش/کاهش: فلش قرمز رو به پایین
            ctx.fillStyle = 'rgba(239,68,68,.92)';
            ctx.strokeStyle = 'rgba(40,6,6,.9)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, yv + 6);
            ctx.lineTo(x - 5.5, yv - 5);
            ctx.lineTo(x + 5.5, yv - 5);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
          ctx.restore();
        };
        const drawLowBand = (i, nextI) => {          // نوار بنفش «هر سه در کف»
          const x1 = X(i), x2 = nextI != null ? X(nextI) : x1 + Math.max(2, slot);
          ctx.fillStyle = 'rgba(167,139,250,.10)';
          ctx.fillRect(x1 - slot / 2, plotTop, Math.max(2, x2 - x1), plotH);
          ctx.fillStyle = 'rgba(167,139,250,.75)';
          ctx.fillRect(x1 - slot / 2, plotTop + plotH - 3, Math.max(1.5, Math.min(3, (x2 - x1))), 3);
        };
        const lastMarker = { BUY: -99, SELL: -99 };
        const MIN_GAP = 12;   // حداقل فاصله بین دو نشانه از یک نوع
        this.signals.forEach((sg, k) => {
          const i = sg.bar - offset;
          if (i < 0 || i >= n) return;
          if (sg.all_low) {
            const nxt = this.signals[k + 1] ? this.signals[k + 1].bar - offset : null;
            drawLowBand(i, sg.all_low_end || nxt);
          }
          const prev = this.signals[k - 1];
          const strongBuy = sg.action === 'BUY' || (sg.action === 'ACCUMULATE' && sg.score >= 76);
          const isBuy = strongBuy;
          const isSell = sg.action === 'SELL' || sg.action === 'REDUCE';
          const prevBuy = prev ? (prev.action === 'BUY' || prev.action === 'ACCUMULATE') : false;
          if (isBuy && prevBuy) return;      // ادامه روند خرید را دوباره علامت نزن
          if (isSell && prev && (prev.action === 'SELL' || prev.action === 'REDUCE')) return;
          // فقط سیگنال‌های «پرقدرت» و «نقطه شروع» رسم می‌شوند تا نمودار شلوغ نشود
          if (isBuy) {
            if (sg.score >= (sg.action === 'BUY' ? 76 : 74) && i - lastMarker.BUY > MIN_GAP) {
              drawMarker(i, sg.action); lastMarker.BUY = i;
            }
          } else if (isSell) {
            if (sg.score <= 44 && i - lastMarker.SELL > MIN_GAP) { drawMarker(i, 'SELL'); lastMarker.SELL = i; }
          }
        });
      }

      // ---------- سطوح معامله (ناحیه خرید / حد ضرر / اهداف) ----------
      if (this.opts.tradeLevels && this.levels) {
        const lv = this.levels;
        const placed = [];
        const freeY = (yv) => {
          let y = yv, guard = 0;
          while (placed.some((p) => Math.abs(p - y) < 17) && guard++ < 10) y += 17;
          placed.push(y);
          return y;
        };
        const hline = (price, color, label, dash) => {
          const yv0 = Y(price);
          const yv = freeY(yv0);
          if (yv < plotTop || yv > plotTop + plotH) return;
          ctx.save();
          ctx.setLineDash(dash || [5, 4]);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(L, yv);
          ctx.lineTo(XR, yv);
          ctx.stroke();
          ctx.restore();
          ctx.font = FONT_SM;
          const t = label;
          const tw = ctx.measureText(t).width + 10;
          ctx.fillStyle = color;
          this._roundRect(ctx, L + 2, yv - 8, tw, 16, 4);
          ctx.fill();
          ctx.fillStyle = '#061018';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(t, L + 7, yv);
        };
        // باند ناحیه (خرید=سبز / فروش=نارنجی) — فقط بخش داخل ناحیهٔ رسم کشیده می‌شود
        const band = (zone, fill, stroke, label, textColor, labelAtTop) => {
          if (!zone) return;
          const y1 = Y(zone[1]), y2 = Y(zone[0]);
          if (!isFinite(y1) || !isFinite(y2)) return;
          const top = Math.max(Math.min(y1, y2), plotTop);
          const bot = Math.min(Math.max(y1, y2), plotTop + plotH);
          if (bot - top < 2) return;
          ctx.fillStyle = fill;
          ctx.fillRect(L, top, XR - L, bot - top);
          ctx.strokeStyle = stroke;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(L, top, XR - L, bot - top);
          ctx.setLineDash([]);
          ctx.font = FONT_SM;
          ctx.fillStyle = textColor;
          ctx.textAlign = 'left';
          ctx.textBaseline = labelAtTop ? 'top' : 'bottom';
          ctx.fillText(label, L + 6, labelAtTop ? top + 3 : bot - 3);
        };
        band(lv.buy_zone, 'rgba(34,197,94,.10)', 'rgba(34,197,94,.45)', 'BUY ZONE', 'rgba(74,222,128,.9)', false);
        band(lv.sell_range, 'rgba(251,146,60,.10)', 'rgba(251,146,60,.45)', 'SELL ZONE', 'rgba(253,186,116,.95)', true);
        hline(lv.stop, '#ef4444', `SL ${this._fmt(lv.stop)}`);
        (lv.targets || []).slice(0, 3).forEach((t, k) => {
          hline(t, k === 0 ? 'rgba(34,211,238,.9)' : 'rgba(34,211,238,.55)', `TP${k + 1} ${this._fmt(t)}`, [3, 5]);
        });
      }

      const line = (arr, color, width, dash) => {
        if (!arr) return;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        if (dash) ctx.setLineDash(dash);
        ctx.beginPath();
        let st = false;
        for (let i = 0; i < n; i++) {
          const v = arr[i];
          if (v == null || isNaN(v)) { st = false; continue; }
          const x = X(i), yv = Y(v);
          st ? ctx.lineTo(x, yv) : (ctx.moveTo(x, yv), (st = true));
        }
        ctx.stroke();
        ctx.restore();
      };
      if (on('ema20')) line(d.ema20, this.colors.ema20, 1.5);
      if (on('ema50')) line(d.ema50, this.colors.ema50, 1.5);
      if (on('ema200')) line(d.ema200, this.colors.ema200, 1.7);
      if (on('vwap')) line(d.vwap, this.colors.vwap, 1.2, [4, 3]);

      // عنوان قاب قیمت + آخرین قیمت روی محور
      const li = this.hover >= 0 ? this.hover : n - 1;
      const lastPrice = d.close[li];
      ctx.font = FONT_SM;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      let lx = L + 4;
      const legend = [];
      if (on('ema20')) legend.push(['EMA20', this.colors.ema20]);
      if (on('ema50')) legend.push(['EMA50', this.colors.ema50]);
      if (on('ema200')) legend.push(['EMA200', this.colors.ema200]);
      if (on('vwap')) legend.push(['VWAP', this.colors.vwap]);
      legend.forEach(([t, c]) => {
        ctx.fillStyle = c;
        ctx.fillText(t, lx, pp.top + 9);
        lx += ctx.measureText(t).width + 12;
      });
      const tags = (typeof placed !== 'undefined' && placed) ? placed.slice() : [];
      if (lastPrice != null) {
        const prev = li > 0 ? d.close[li - 1] : lastPrice;
        this._tagSafe(ctx, pp, tags, Y(lastPrice), compact(lastPrice, decP),
          lastPrice >= prev ? this.colors.up : this.colors.down);
      }

      /* ================= قاب حجم ================= */
      if (this.opts.volume) {
        const vp = pane('vol');
        const vTop = vp.top + vp.head, vH = vp.h - vp.head;
        const vmax = Math.max(...d.volume.map((v) => v || 0)) || 1;
        drawHGrid(vp, 0, vmax, [vmax, vmax / 2], (v) => compact(v, 0), { zero: false });
        const bwv = Math.max(1, bw * 0.9);
        for (let i = 0; i < n; i++) {
          const v = d.volume[i] || 0;
          const h = (v / vmax) * vH;
          const up = d.close[i] >= d.open[i];
          ctx.fillStyle = up ? 'rgba(34,197,94,.55)' : 'rgba(239,68,68,.55)';
          ctx.fillRect(X(i) - bwv / 2, vTop + vH - h, bwv, h);
        }
        ctx.font = FONT_SM;
        ctx.fillStyle = this.colors.text;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('حجم', L + 4, vp.top + 9);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(compact(d.volume[li] || 0, 0), L + 34, vp.top + 9);
      }

      /* ================= قاب نوسان‌سنج ================= */
      if (showOsc) {
        const op = pane('osc');
        const oTop = op.top + op.head, oH = op.h - op.head;
        const YZ = (v) => oTop + oH - (v / 100) * oH;

        // نوار رنگی رنج (مثل چارت کارگزاری)
        ctx.fillStyle = 'rgba(56,189,248,.055)';
        ctx.fillRect(L, YZ(70), XR - L, YZ(30) - YZ(70));
        ctx.fillStyle = 'rgba(239,68,68,.05)';
        ctx.fillRect(L, YZ(100), XR - L, YZ(70) - YZ(100));
        ctx.fillStyle = 'rgba(34,197,94,.05)';
        ctx.fillRect(L, YZ(30), XR - L, YZ(0) - YZ(30));

        drawHGrid(op, 0, 100, [100, 70, 50, 30, 0], (v) => String(v));
        // خطوط مرجع ۳۰ و ۷۰
        [[70, 'rgba(239,68,68,.45)'], [30, 'rgba(34,197,94,.45)'], [50, 'rgba(148,163,184,.28)']].forEach(([v, c]) => {
          ctx.strokeStyle = c;
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(L, YZ(v)); ctx.lineTo(R, YZ(v)); ctx.stroke();
          ctx.setLineDash([]);
        });

        const oline = (arr, color, w) => {
          if (!arr) return;
          ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath();
          let st = false;
          for (let i = 0; i < n; i++) {
            const v = arr[i];
            if (v == null || isNaN(v)) { st = false; continue; }
            st ? ctx.lineTo(X(i), YZ(v)) : (ctx.moveTo(X(i), YZ(v)), (st = true));
          }
          ctx.stroke();
        };
        if (this.opts.stoch) {
          ctx.save(); ctx.globalAlpha = 0.95;
          oline(d.stoch, this.colors.stoch, 1.3);
          oline(d.stoch_d, this.colors.stochD, 1.1);
          ctx.restore();
        }
        if (this.opts.rsi) oline(d.rsi, this.colors.rsi, 1.7);

        // عنوان و مقادیر لحظه‌ای
        ctx.font = FONT_SM; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        let ox = L + 4;
        if (this.opts.rsi) {
          ctx.fillStyle = this.colors.rsi;
          const t = `RSI(14) ${(d.rsi[li] ?? 0).toFixed(2)}`;
          ctx.fillText(t, ox, op.top + 9); ox += ctx.measureText(t).width + 14;
        }
        if (this.opts.stoch) {
          ctx.fillStyle = this.colors.stoch;
          const t = `Stoch RSI(14,3,3) ${(d.stoch[li] ?? 0).toFixed(2)}`;
          ctx.fillText(t, ox, op.top + 9); ox += ctx.measureText(t).width + 10;
          ctx.fillStyle = this.colors.stochD;
          const t2 = `${(d.stoch_d[li] ?? 0).toFixed(2)}`;
          ctx.fillText(t2, ox, op.top + 9);
        }
        const otags = [];
        if (this.opts.stoch && d.stoch[li] != null) {
          this._tagSafe(ctx, op, otags, YZ(d.stoch[li]), d.stoch[li].toFixed(1), '#b45309');
        }
        if (this.opts.rsi && d.rsi[li] != null) {
          this._tagSafe(ctx, op, otags, YZ(d.rsi[li]), d.rsi[li].toFixed(1), this.colors.rsi);
        }
      }

      /* ================= قاب MACD ================= */
      if (this.opts.macd) {
        const mp = pane('macd');
        const mTop = mp.top + mp.head, mH = mp.h - mp.head;
        const vals = [...d.macd, ...d.macd_sig, ...d.macd_hist].filter((v) => v != null && !isNaN(v));
        const a = Math.max(...vals.map(Math.abs)) || 1;
        const lim = a * 1.12;
        const YM = (v) => mTop + mH - ((v + lim) / (2 * lim)) * mH;
        const mDec = lim >= 10 ? 0 : lim >= 1 ? 1 : 2;
        drawHGrid(mp, -lim, lim, [lim, 0, -lim], (v) => compact(v, mDec), { zero: true });

        for (let i = 0; i < n; i++) {
          const v = d.macd_hist[i];
          if (v == null) continue;
          ctx.fillStyle = v >= 0 ? this.colors.histPos : this.colors.histNeg;
          const y0 = YM(0), y1 = YM(v);
          ctx.fillRect(X(i) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
        }
        const mline = (arr, color, w) => {
          if (!arr) return;
          ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath();
          let st = false;
          for (let i = 0; i < n; i++) {
            const v = arr[i];
            if (v == null) { st = false; continue; }
            st ? ctx.lineTo(X(i), YM(v)) : (ctx.moveTo(X(i), YM(v)), (st = true));
          }
          ctx.stroke();
        };
        mline(d.macd, this.colors.macd, 1.5);
        mline(d.macd_sig, this.colors.macdSig, 1.2);

        ctx.font = FONT_SM; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        let mx2 = L + 4;
        ctx.fillStyle = this.colors.macd;
        ctx.fillText(`MACD(12,26,9)`, mx2, mp.top + 9); mx2 += ctx.measureText(`MACD(12,26,9)`).width + 12;
        const mParts = [[d.macd[li], this.colors.macd], [d.macd_sig[li], this.colors.macdSig],
                        [d.macd_hist[li], (d.macd_hist[li] ?? 0) >= 0 ? '#22c55e' : '#ef4444']];
        mParts.forEach(([v, c]) => {
          const t = v == null ? '—' : compact(v, Math.max(2, mDec));
          ctx.fillStyle = c;
          ctx.fillText(t, mx2, mp.top + 9);
          mx2 += ctx.measureText(t).width + 10;
        });
        const mtags = [];
        if (d.macd_hist[li] != null) {
          this._tagSafe(ctx, mp, mtags, YM(d.macd_hist[li]),
            compact(d.macd_hist[li], Math.max(2, mDec)), d.macd_hist[li] >= 0 ? '#16a34a' : '#dc2626');
        }
      }

      /* ================= قاب جریان پول ================= */
      if (this.opts.flow) {
        const fp = pane('flow');
        const fTop = fp.top + fp.head, fH = fp.h - fp.head;
        const YF = (v) => fTop + fH - ((Math.max(-100, Math.min(100, v)) + 100) / 200) * fH;
        // نوار ورود/خروج پول
        ctx.fillStyle = 'rgba(34,211,238,.06)';
        ctx.fillRect(L, YF(100), XR - L, YF(25) - YF(100));
        ctx.fillStyle = 'rgba(239,68,68,.06)';
        ctx.fillRect(L, YF(-25), XR - L, YF(-100) - YF(-25));
        drawHGrid(fp, -100, 100, [100, 0, -100], (v) => String(v), { zero: true });

        // پرشدگی بین خط جریان و صفر
        const grad = ctx.createLinearGradient(0, fTop, 0, fTop + fH);
        grad.addColorStop(0, 'rgba(34,211,238,.22)');
        grad.addColorStop(1, 'rgba(34,211,238,0)');
        ctx.beginPath();
        let st = false;
        for (let i = 0; i < n; i++) {
          const v = d.flow[i];
          if (v == null) continue;
          st ? ctx.lineTo(X(i), YF(v)) : (ctx.moveTo(X(i), YF(v)), (st = true));
        }
        for (let i = n - 1; i >= 0; i--) {
          if (d.flow[i] != null) ctx.lineTo(X(i), YF(0));
        }
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = this.colors.flow;
        ctx.lineWidth = 1.7;
        ctx.beginPath(); st = false;
        for (let i = 0; i < n; i++) {
          const v = d.flow[i];
          if (v == null) continue;
          st ? ctx.lineTo(X(i), YF(v)) : (ctx.moveTo(X(i), YF(v)), (st = true));
        }
        ctx.stroke();

        ctx.font = FONT_SM; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillStyle = this.colors.text;
        ctx.fillText('جریان پول هوشمند', L + 4, fp.top + 9);
        const fv = d.flow[li] ?? 0;
        ctx.fillStyle = fv >= 0 ? '#22d3ee' : '#f87171';
        ctx.fillText(fv.toFixed(1), L + 108, fp.top + 9);
        const ftags = [];
        this._tagSafe(ctx, fp, ftags, YF(fv), fv.toFixed(0), fv >= 0 ? '#0e7490' : '#b91c1c');
      }

      if (narrow) { host.scrollLeft = host.scrollWidth; }

      /* ================= محور تاریخ ================= */
      ctx.font = FONT_SM;
      ctx.fillStyle = this.colors.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const ticks = Math.max(3, Math.min(8, Math.floor(plotW / 96)));
      const yDate = totalH - DATE_H / 2 - 2;
      for (let k = 0; k <= ticks; k++) {
        const i = Math.min(n - 1, Math.round((k * (n - 1)) / ticks));
        const dt = new Date(d.dates[i]);
        const label = dt.toLocaleDateString('fa-IR', { month: 'short', day: 'numeric' });
        const lw = ctx.measureText(label).width / 2 + 8;
        ctx.fillText(label, Math.max(L + lw, Math.min(R - lw, X(i))), yDate);
        ctx.strokeStyle = 'rgba(148,163,184,.10)';
        ctx.beginPath();
        ctx.moveTo(X(i), TOP);
        ctx.lineTo(X(i), yDate - 9);
        ctx.stroke();
      }

      /* ================= کراس‌هیر ================= */
      if (this.hover >= 0) {
        const x = X(this.hover);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(226,232,240,.4)';
        ctx.beginPath();
        ctx.moveTo(x, TOP);
        ctx.lineTo(x, panes[panes.length - 1].top + panes[panes.length - 1].h);
        ctx.stroke();
        // برچسب تاریخ روی محور
        ctx.setLineDash([]);
        const dt = new Date(d.dates[this.hover]);
        this._tag(ctx, x + ctx.measureText(' ').width, TOP + 4,
          dt.toLocaleDateString('fa-IR', { month: 'short', day: 'numeric' }), '#94a3b8', 'center');
        ctx.restore();
      }
    }
  }

  window.CandleChart = Chart;
})();
