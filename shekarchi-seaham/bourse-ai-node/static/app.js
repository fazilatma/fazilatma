/* ==================================================================
   شکارچی سهام — اپلیکیشن سمت مرورگر
================================================================== */
const S = {
  market: localStorageGet('market', 'tse'),
  tab: 'scanner',
  symbol: localStorageGet('symbol_' + localStorageGet('market', 'tse'), ''),
  symbols: {},
  scan: null,
  scanLoading: false,
  chartOpts: Object.assign(
    { ema20: true, ema50: true, ema200: true, vwap: false, bb: true, rsi: true, stoch: true, macd: true, flow: true, volume: true },
    localStorageGet('chartOpts', {})
  ),
  filters: { preset: 'all', sector: 'all', minScore: 0, sort: 'score' },
  report: null,
  capital: localStorageGet('capital', 100000000),
};

function localStorageGet(k, d) {
  try { const v = localStorage.getItem('bsai_' + k); return v == null ? d : JSON.parse(v); }
  catch (e) { return d; }
}
function localStorageSet(k, v) {
  try { localStorage.setItem('bsai_' + k, JSON.stringify(v)); } catch (e) { /* sandbox */ }
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

/* --------------------------- helpers --------------------------- */
function fmt(v, d) {
  if (v == null || isNaN(v)) return '—';
  if (d == null) {
    const a = Math.abs(v);
    d = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4;
  }
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function flowStr(v) {
  if (v == null || isNaN(v)) return '—';
  const r = Math.round(v);
  return String(r === 0 ? 0 : r);
}
function pct(v, d = 2) {
  if (v == null || isNaN(v)) return '—';
  return (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
}
function bigNum(v) {
  if (v == null) return '—';
  if (v >= 1e9) return (v / 1e9).toFixed(1) + ' میلیارد';
  if (v >= 1e6) return (v / 1e6).toFixed(0) + ' میلیون';
  if (v >= 1e3) return (v / 1e3).toFixed(0) + ' هزار';
  return String(Math.round(v));
}
function scoreColor(s) {
  if (s >= 72) return '#15803d';
  if (s >= 55) return '#0e7490';
  if (s >= 38) return '#a16207';
  return '#dc2626';
}
const ACTION_CLASS = { UNVERIFIED: 'b-unverified', BUY: 'b-buy', ACCUMULATE: 'b-acc', WATCH: 'b-watch', HOLD: 'b-hold', REDUCE: 'b-reduce', SELL: 'b-sell' };
function badge(a, fa) { return `<span class="badge ${ACTION_CLASS[a] || 'b-hold'}">${fa}</span>`; }

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(t._tm);
  t._tm = setTimeout(() => { t.className = 'toast'; }, 3200);
}

async function api(path, params) {
  const q = new URLSearchParams(params || {});
  const res = await fetch(path + (q.toString() ? '?' + q.toString() : ''));
  const js = await res.json();
  if (!res.ok) throw new Error(js.error || 'خطای سرور');
  return js;
}

function sparkline(values, color) {
  if (!values || !values.length) return '';
  const W = 78, H = 26;
  const pts = values.map((v, i) => [i / (values.length - 1) * W, H - (v / 100) * (H - 3) - 1.5]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const up = values[values.length - 1] >= values[0];
  const c = color || (up ? '#15803d' : '#dc2626');
  const gid = 'sg' + Math.random().toString(36).slice(2, 8);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c}" stop-opacity=".35"/><stop offset="100%" stop-color="${c}" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="${d} L${W} ${H} L0 ${H} Z" fill="url(#${gid})"/>
    <path d="${d}" fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>
  </svg>`;
}

function gauge(score, label) {
  const r = 34, circ = 2 * Math.PI * r;
  const col = scoreColor(score);
  const off = circ * (1 - Math.max(0, Math.min(100, score)) / 100);
  return `<div class="gauge">
    <svg width="84" height="84" viewBox="0 0 84 84">
      <circle cx="42" cy="42" r="${r}" fill="none" stroke="rgba(148,163,184,.18)" stroke-width="7"/>
      <circle cx="42" cy="42" r="${r}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round"
        stroke-dasharray="${circ}" stroke-dashoffset="${off}" style="transition:stroke-dashoffset .7s"/>
    </svg>
    <div class="txt" style="color:${col}">${score.toFixed(0)}<small>${label || 'امتیاز'}</small></div>
  </div>`;
}

function meter(label, val, color) {
  return `<div class="meter">
    <div class="top"><span>${label}</span><span>${val.toFixed(0)}</span></div>
    <div class="track"><div class="fill" style="width:${Math.max(2, Math.min(100, val))}%;background:${color}"></div></div>
  </div>`;
}

/* --------------------------- data pill --------------------------- */
async function updateHealth() {
  try {
    const h = await api('/api/health');
    const d = h.data[S.market] || {};
    const pv = h.providers || {};
    const liveCount = d.live || 0;
    const simCount = d.sim || 0;
    const importedCount = (S.symbols[S.market] || []).length && 0; // placeholder
    const pill = $('#dataPill');
    const mine = S.market === 'tse' ? pv.tsetmc : pv.yahoo;
    let cls = 'sim', txt = '';
    if (mine) {
      txt = liveCount > 0 ? `داده زنده (${liveCount} نماد)` : (simCount > 0 ? `داده زنده · ${simCount} نماد شبیه‌سازی` : 'داده زنده');
      cls = liveCount > 0 ? 'live' : 'sim';
    } else {
      txt = S.market === 'tse' ? 'بورس تهران: بدون دسترسی — CSV وارد کنید' : 'داده داخلی (شبیه‌سازی)';
      cls = 'sim';
    }
    pill.innerHTML = `<span class="dot ${cls}"></span>${txt}`;
    pill.title = `منابع: Yahoo=${pv.yahoo ? '✔' : '✘'} · TSETMC=${pv.tsetmc ? '✔' : '✘'}\n` +
      `آخرین به‌روزرسانی: ${d.last_update ? new Date(d.last_update).toLocaleString('fa-IR') : '—'}\n` +
      `زنده: ${liveCount} | شبیه‌سازی: ${simCount}`;
  } catch (e) { /* silent */ }
}

/* --------------------------- search --------------------------- */
function setupSearch() {
  const input = $('#searchInput');
  const box = $('#suggest');
  let list = [];

  function refreshList() {
    const arr = (S.symbols[S.market] || []);
    list = arr;
  }
  function render(q) {
    const query = q.trim().toLowerCase();
    let items = list;
    if (query) {
      items = list.filter((x) =>
        x.symbol.toLowerCase().includes(query) ||
        (x.name || '').toLowerCase().includes(query) ||
        (x.sector || '').toLowerCase().includes(query));
    }
    items = items.slice(0, 40);
    if (!items.length) { box.style.display = 'none'; return; }
    box.innerHTML = items.map((x) => `<div class="item" data-sym="${x.symbol}">
        <div><b>${x.symbol}</b> <small>${x.name}</small></div>
        <small>${x.sector}</small></div>`).join('');
    box.style.display = 'block';
    $$('.item', box).forEach((el) => {
      el.onclick = () => { input.value = ''; box.style.display = 'none'; openSymbol(el.dataset.sym); };
    });
  }
  input.addEventListener('focus', () => { refreshList(); render(input.value); });
  input.addEventListener('input', () => render(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const query = input.value.trim().toLowerCase();
      if (!query) return;
      const match = (S.symbols[S.market] || []).find((x) =>
        x.symbol.toLowerCase() === query || (x.name || '').toLowerCase().includes(query));
      if (match) { input.value = ''; box.style.display = 'none'; openSymbol(match.symbol); }
      else toast('نماد پیدا نشد', true);
    }
    if (e.key === 'Escape') box.style.display = 'none';
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.searchbox')) box.style.display = 'none';
  });
}

/* --------------------------- navigation --------------------------- */
function setTab(tab) {
  S.tab = tab;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render();
}
function openSymbol(sym) {
  S.symbol = sym;
  localStorageSet('symbol_' + S.market, sym);
  setTab('symbol');
}

async function ensureSymbols() {
  if (!S.symbols[S.market]) {
    const all = await api('/api/symbols');
    S.symbols = all;
  }
}

function render() {
  const view = $('#view');
  if (S.tab === 'scanner') return renderScanner(view);
  if (S.tab === 'symbol') return renderSymbolView(view);
  if (S.tab === 'heatmap') return renderHeatmap(view);
  if (S.tab === 'portfolio') return renderPortfolio(view);
  if (S.tab === 'quick') return renderQuick(view);
  if (S.tab === 'import') return renderImport(view);
  if (S.tab === 'alerts') return renderAlerts(view);
  if (S.tab === 'sources') return renderSources(view);
  if (S.tab === 'guide') return renderGuide(view);
}

/* ======================== SCANNER ======================== */
const PRESETS = [
  { id: 'all', label: 'همه نمادها', cls: '' },
  { id: 'all_low', label: '🎯 هر سه اندیکاتور در کف', cls: 'gold' },
  { id: 'buy', label: 'سیگنال خرید', cls: '' },
  { id: 'flow', label: 'جریان پول مثبت', cls: '' },
  { id: 'acc', label: 'جذب پول هوشمند', cls: '' },
  { id: 'exhaust', label: 'تخلیه فروش', cls: '' },
  { id: 'win', label: 'برد تاریخی > ۶۰%', cls: '' },
  { id: 'dist', label: '⚠️ توزیع/خروج پول', cls: '' },
];

function applyFilter(rows) {
  const f = S.filters;
  let out = rows.filter((r) => !r.error);
  if (f.sector !== 'all') out = out.filter((r) => r.sector === f.sector);
  if (f.minScore) out = out.filter((r) => r.score >= f.minScore);
  switch (f.preset) {
    case 'all_low': out = out.filter((r) => r.all_low); break;
    case 'buy': out = out.filter((r) => r.action === 'BUY' || r.action === 'ACCUMULATE'); break;
    case 'flow': out = out.filter((r) => r.flow > 5); break;
    case 'acc': out = out.filter((r) => r.acc); break;
    case 'exhaust': out = out.filter((r) => r.rsi <= 35 || r.stoch <= 25); break;
    case 'win': out = out.filter((r) => (r.win20 || 0) > 60); break;
    case 'dist': out = out.filter((r) => r.dist); break;
    default: break;
  }
  const sorters = {
    score: (a, b) => b.score - a.score,
    flow: (a, b) => b.flow - a.flow,
    win: (a, b) => (b.win20 || 0) - (a.win20 || 0),
    change: (a, b) => b.change - a.change,
    rsi: (a, b) => a.rsi - b.rsi,
  };
  out.sort(sorters[S.filters.sort] || sorters.score);
  return out;
}

async function loadScan(force) {
  if (S.scanLoading) return;
  S.scanLoading = true;
  const view = $('#view');
  const keep = view.querySelector('#scanBody');
  if (!keep) view.innerHTML = `<div class="loading"><div class="loader"></div><div>در حال اسکن بازار…</div></div>`;
  try {
    const data = await api('/api/scan', { market: S.market, force: force ? 1 : 0 });
    S.scan = data;
    S.scanLoading = false;
    if (S.tab === 'scanner') renderScanner(view);
    updateHealth();
  } catch (e) {
    S.scanLoading = false;
    toast('خطا در اسکن: ' + e.message, true);
    view.innerHTML = `<div class="empty"><div class="big">⚠️</div>${e.message}</div>`;
  }
}

function renderScanner(view) {
  if (!S.scan) { loadScan(); return; }
  const rows = applyFilter(S.scan.rows);
  const all = S.scan.rows.filter((r) => !r.error);
  const regime = S.scan.regime;
  const counts = {
    buy: all.filter((r) => (r.action === 'BUY' || r.action === 'ACCUMULATE') && r.verified !== false).length,
    unverified: all.filter((r) => r.action_display === 'UNVERIFIED').length,
    low: all.filter((r) => r.all_low).length,
    acc: all.filter((r) => r.acc).length,
    dist: all.filter((r) => r.dist).length,
  };
  const sectors = [...new Set(all.map((r) => r.sector))].sort();
  const top = all.slice(0, 3);

  view.innerHTML = `
  <div class="grid g4" style="margin-bottom:14px">
    <div class="stat">
      <div class="lbl"><span>رژیم بازار</span><span class="pill" style="padding:1px 7px;font-size:10px">${regime.ret60 >= 0 ? '▲' : '▼'} ${regime.ret60}% /۶۰روز</span></div>
      <div class="val" style="color:${regime.label === 'bull' ? '#15803d' : regime.label === 'bear' ? '#dc2626' : '#a16207'}">${regime.label_fa}</div>
      <div class="sub">ADX ${regime.adx}</div>
    </div>
    <div class="stat">
      <div class="lbl"><span>سیگنال خرید معتبر</span></div>
      <div class="val" style="color:#0e7490">${counts.buy} <span style="font-size:12px;color:#64748b">نماد</span></div>
      <div class="sub">از ${all.length} نماد · ${counts.unverified} غیرقابل‌استناد</div>
    </div>
    <div class="stat">
      <div class="lbl"><span>هر سه اندیکاتور در کف</span></div>
      <div class="val" style="color:#92400e">${counts.low} <span style="font-size:12px;color:#64748b">نماد</span></div>
      <div class="sub">الگوی محبوب شما · جذب پول: ${counts.acc}</div>
    </div>
    <div class="stat">
      <div class="lbl"><span>بهترین گزینه فعلی</span></div>
      <div class="val" style="font-size:16px">${top[0] ? top[0].symbol : '—'}</div>
      <div class="sub">${top.map((x) => x.symbol).join(' · ') || '—'}</div>
    </div>
  </div>

  ${(() => {
    const verified = all.filter((r) => r.verified !== false).length;
    const sim = all.length - verified;
    const unv = all.filter((r) => r.action_display === 'UNVERIFIED').length;
    if (verified === 0) {
      return `<div class="alert danger" style="margin-bottom:12px">
        <b>⚠️ توجه:</b> در این اسکن هیچ نمادی داده واقعی ندارد؛ همه تحلیل‌ها روی «داده شبیه‌سازی» اجرا شده‌اند
        و سیگنال‌های خرید <b>غیرقابل‌استناد</b> هستند.
        <div style="margin-top:7px"><button class="btn sm" id="goImport">📥 ورود داده واقعی (CSV کارگزاری)</button></div>
      </div>`;
    }
    return `<div class="note" style="margin-bottom:12px">
      ✅ <b>${verified}</b> نماد با داده واقعی تحلیل شده است
      ${unv ? `· <span style="color:#92400e">${unv} سیگنال خرید روی داده شبیه‌سازی، غیرقابل‌استناد</span>` : ''}
      ${sim ? `· ${sim} نماد هنوز شبیه‌سازی — <a href="#" id="goImport2">وارد کردن داده واقعی</a>` : ''}
    </div>`;
  })()}

  <div class="note" style="margin-bottom:14px">
    <b>${regime.label_fa}</b> — ${regime.note}
    ${counts.dist ? ` <span style="color:#92400e">| ${counts.dist} نماد نشانه توزیع (خروج پول) دارند.</span>` : ''}
  </div>

  <div class="filters">
    ${PRESETS.map((p) => `<button class="chip ${p.cls} ${S.filters.preset === p.id ? 'on' : ''}" data-preset="${p.id}">${p.label}</button>`).join('')}
    <div class="spacer"></div>
    <select id="sectorSel">
      <option value="all">همه گروه‌ها</option>
      ${sectors.map((s) => `<option ${S.filters.sector === s ? 'selected' : ''} value="${s}">${s}</option>`).join('')}
    </select>
    <select id="scoreSel">
      <option value="0">حداقل امتیاز: همه</option>
      ${[40, 50, 60, 70, 80].map((v) => `<option ${S.filters.minScore == v ? 'selected' : ''} value="${v}">امتیاز ≥ ${v}</option>`).join('')}
    </select>
    <select id="sortSel">
      <option value="score" ${S.filters.sort === 'score' ? 'selected' : ''}>مرتب‌سازی: امتیاز</option>
      <option value="flow" ${S.filters.sort === 'flow' ? 'selected' : ''}>جریان پول</option>
      <option value="win" ${S.filters.sort === 'win' ? 'selected' : ''}>نرخ برد تاریخی</option>
      <option value="rsi" ${S.filters.sort === 'rsi' ? 'selected' : ''}>کم‌ترین RSI</option>
      <option value="change" ${S.filters.sort === 'change' ? 'selected' : ''}>بیشترین رشد روز</option>
    </select>
    <button class="btn sm" id="csvBtn">⬇ خروجی CSV</button>
  </div>

  <div id="scanBody">
    ${rows.length ? `
    <div class="tbl-wrap">
      <table>
        <thead><tr>
          <th>#</th><th>نماد</th><th>قیمت</th><th>تغییر</th><th>۶۰ روز</th>
          <th>RSI</th><th>Stoch RSI</th><th>MACD Hist</th><th>جریان پول</th>
          <th>امتیاز پتانسیل</th><th>سیگنال</th><th>برد ۲۰روزه</th><th>ناحیه خرید</th><th>حد ضرر</th><th></th>
        </tr></thead>
        <tbody>
        ${rows.map((r, i) => `
          <tr data-sym="${r.symbol}">
            <td class="num" style="color:#64748b">${i + 1}</td>
            <td><div class="sym">${r.symbol}<small>${r.name}</small></div></td>
            <td class="num">${fmt(r.price)}</td>
            <td class="num" style="color:${r.change >= 0 ? '#15803d' : '#dc2626'}">${pct(r.change)}</td>
            <td>${sparkline(r.spark)}</td>
            <td class="num" style="color:${r.rsi <= 30 ? '#15803d' : r.rsi >= 70 ? '#dc2626' : '#334155'}">${fmt(r.rsi, 1)}</td>
            <td class="num" style="color:${r.stoch <= 20 ? '#15803d' : r.stoch >= 80 ? '#dc2626' : '#334155'}">${fmt(r.stoch, 1)}</td>
            <td class="num" style="color:${r.macd_hist >= 0 ? '#15803d' : '#dc2626'}">${fmt(r.macd_hist, 3)}</td>
            <td class="num" style="color:${r.flow >= 0 ? '#0e7490' : '#b91c1c'}">${flowStr(r.flow)}</td>
            <td>
              <div class="scorebar">
                <div class="track"><div class="fill" style="width:${r.score}%;background:${scoreColor(r.score)}"></div></div>
                <b style="color:${scoreColor(r.score)}">${r.score.toFixed(0)}</b>
              </div>
              ${r.all_low ? '<span style="font-size:10px;color:#92400e">🎯 سه‌گانه در کف</span>' : ''}
            </td>
            <td>${badge(r.action_display || r.action, r.action_fa_display || r.action_fa)}
              ${r.data_source === 'imported' ? '<div style="font-size:10px;color:#15803d;margin-top:2px">داده واقعی شما</div>'
                : (r.verified === false && (r.action === 'BUY' || r.action === 'ACCUMULATE')
                    ? '<div style="font-size:10px;color:#b91c1c;margin-top:2px">روی داده شبیه‌سازی</div>' : '')}
            </td>
            <td class="num" style="color:${(r.win20 || 0) >= 60 ? '#15803d' : '#52657c'}">${r.win20 != null ? r.win20.toFixed(0) + '%' : '—'}<small style="color:#475569;display:block;font-size:10px;direction:ltr">${r.avg20 != null ? pct(r.avg20, 1) : ''}</small></td>
            <td class="num range-cell" style="color:#15803d">${r.buy_zone ? fmt(r.buy_zone[0]) + ' – ' + fmt(r.buy_zone[1]) : '—'}</td>
            <td class="num" style="color:#b91c1c">${r.stop ? fmt(r.stop) : '—'}</td>
            <td><button class="btn sm" data-open="${r.symbol}">تحلیل</button></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>` : `<div class="empty"><div class="big">🔍</div>هیچ نمادی با این فیلترها پیدا نشد.<br><small>فیلترها را ساده‌تر کنید یا دکمه «همه نمادها» را بزنید.</small></div>`}
  </div>`;

  ['#goImport', '#goImport2'].forEach((sel) => {
    const el = $(sel);
    if (el) el.onclick = (e) => { e.preventDefault(); setTab('import'); };
  });
  $$('[data-preset]').forEach((b) => b.onclick = () => { S.filters.preset = b.dataset.preset; renderScanner(view); });
  $('#sectorSel').onchange = (e) => { S.filters.sector = e.target.value; renderScanner(view); };
  $('#scoreSel').onchange = (e) => { S.filters.minScore = +e.target.value; renderScanner(view); };
  $('#sortSel').onchange = (e) => { S.filters.sort = e.target.value; renderScanner(view); };
  $$('[data-open], [data-sym]').forEach((el) => {
    el.onclick = (e) => { e.stopPropagation(); openSymbol(el.dataset.open || el.dataset.sym); };
  });
  $('#csvBtn').onclick = () => exportCsv(rows);
}

function exportCsv(rows) {
  const head = ['نماد', 'نام', 'گروه', 'قیمت', 'تغییر%', 'RSI', 'StochRSI', 'MACD_Hist', 'جریان پول', 'امتیاز', 'سیگنال', 'نرخ برد ۲۰روزه', 'میانگین بازده ۲۰روزه', 'ناحیه خرید', 'حد ضرر'];
  const lines = [head.join(',')];
  rows.forEach((r) => lines.push([
    r.symbol, `"${r.name}"`, `"${r.sector}"`, r.price, r.change, r.rsi, r.stoch, r.macd_hist, r.flow,
    r.score, `"${r.action_fa}"`, r.win20 ?? '', r.avg20 ?? '',
    r.buy_zone ? `${r.buy_zone[0]}-${r.buy_zone[1]}` : '', r.stop ?? '',
  ].join(',')));
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `scan_${S.market}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  toast('فایل CSV دانلود شد');
}

/* ======================== SYMBOL VIEW ======================== */
async function renderSymbolView(view) {
  if (!S.symbol) {
    const list = (S.symbols[S.market] || []);
    view.innerHTML = `<div class="card">
      <h3>📈 تحلیل نماد</h3>
      <p style="color:#52657c;font-size:13px">یک نماد را از جست‌وجوی بالای صفحه انتخاب کنید، یا از فهرست زیر:</p>
      <div class="filters" style="margin-top:10px">
        ${list.map((x) => `<button class="chip" data-sym="${x.symbol}">${x.symbol}</button>`).join('')}
      </div></div>`;
    $$('[data-sym]', view).forEach((b) => b.onclick = () => openSymbol(b.dataset.sym));
    return;
  }
  view.innerHTML = `<div class="loading"><div class="loader"></div><div>در حال تحلیل ${S.symbol}…</div></div>`;
  try {
    const rep = await api('/api/report', { market: S.market, symbol: S.symbol });
    S.report = rep;
    drawSymbol(view, rep);
  } catch (e) {
    view.innerHTML = `<div class="empty"><div class="big">⚠️</div>${e.message}</div>`;
  }
}

/* ======================== بازهٔ خرید / بازهٔ فروش ======================== */
// کارت «در چه بازه‌ای بخرم / در چه بازه‌ای بفروشم» — صریح، عددی، و هم‌راستا با موتور امتیازدهی
function rangeCard(rep, A, cur) {
  const t = A.trade || {};
  const close = A.detail.close;
  if (!t.sell_range) return '';
  const dist = (p) => pct((p / close - 1) * 100, 1);
  const buyBox = t.buy_range ? `
      <div class="range-box buy">
        <div class="k">🟢 در این بازه بخرید</div>
        <div class="v">${fmt(t.buy_range[0])}<span class="dash">تا</span>${fmt(t.buy_range[1])} <small>${cur}</small></div>
        <div class="pct">${dist(t.buy_range[0])} تا ${dist(t.buy_range[1])} نسبت به قیمت فعلی (${fmt(close)})</div>
        ${t.entry != null ? `<div class="pct" style="color:#166534">نقطهٔ ورود مورد انتظار: <b>${fmt(t.entry)}</b>${t.entry_risk_pct != null ? ` · حد ضرر ${t.entry_risk_pct}٪ پایین‌تر` : ''}</div>` : ''}
        <div class="txt">${t.buy_note || ''}</div>
      </div>` : `
      <div class="range-box none">
        <div class="k">🚫 الان نخرید</div>
        <div class="v">—</div>
        <div class="pct">سیگنال خرید فعال نیست</div>
        <div class="txt">${t.buy_note || ''}</div>
      </div>`;
  const sellBox = `
      <div class="range-box sell">
        <div class="k">🟠 در این بازه بفروشید</div>
        <div class="v">${fmt(t.sell_range[0])}<span class="dash">تا</span>${fmt(t.sell_range[1])} <small>${cur}</small></div>
        <div class="pct">${dist(t.sell_range[0])} تا ${dist(t.sell_range[1])} نسبت به قیمت فعلی</div>
        <div class="txt">${t.sell_note || ''}</div>
      </div>`;
  const ladderRows = (t.sell_ladder || []).map((s) => {
    const g = (s.price / close - 1) * 100;
    return `<tr>
      <td>${s.label}</td>
      <td class="num">${fmt(s.price)}</td>
      <td class="num" style="color:${g >= 0 ? '#15803d' : '#b91c1c'}">${pct(g, 1)}</td>
      <td><span class="pctbar"><i style="width:${s.pct}%"></i></span> <span class="num">${s.pct}٪</span></td>
    </tr>`;
  }).join('');
  return `
  <div class="card range-card" style="margin-top:14px">
    <h3>🎯 بازهٔ خرید و بازهٔ فروش
      <span class="hint">قیمت فعلی ${fmt(close)} ${cur} · حد ضرر ${fmt(t.stop)} (${t.risk_pct != null ? t.risk_pct : Math.abs(1 - t.stop / close) * 100}٪ پایین‌تر${t.buy_range && t.entry_risk_pct != null ? ' · ' + t.entry_risk_pct + '٪ زیر نقطهٔ ورود' : ''}) · سود/ریسک هدف اول از نقطهٔ ورود ≈ ${fmt(t.rr, 1)}</span>
    </h3>
    <div class="range-grid">
      ${buyBox}
      ${sellBox}
    </div>
    <div class="ladder-wrap">
      <div>
        <div class="ladder-title">نردبان قیمت — از حد ضرر تا هدف سوم</div>
        ${rangeLadder(t, close)}
      </div>
      <div>
        <div class="grid g4" style="gap:8px">
          <div class="stat"><div class="lbl">حد ضرر</div>
            <div class="val" style="color:#dc2626">${fmt(t.stop)}</div>
            <div class="sub">${dist(t.stop)}${t.buy_range && t.entry_risk_pct != null ? ' · ' + t.entry_risk_pct + '٪ زیر ورود' : ''}</div></div>
          <div class="stat"><div class="lbl">حمایت نزدیک</div>
            <div class="val" style="color:#15803d">${t.support != null ? fmt(t.support) : '—'}</div><div class="sub">${t.support != null ? dist(t.support) : ''}</div></div>
          <div class="stat"><div class="lbl">مقاومت نزدیک</div>
            <div class="val" style="color:#fb923c">${t.resistance != null ? fmt(t.resistance) : '—'}</div><div class="sub">${t.resistance != null ? dist(t.resistance) : ''}</div></div>
          ${A.action === 'REDUCE' || A.action === 'SELL' ? `
          <div class="stat"><div class="lbl">سقف ۲۰ روزه (مرجع خروج)</div>
            <div class="val" style="color:#9a3412">${A.recent_high != null ? fmt(A.recent_high) : '—'}</div>
            <div class="sub">${A.recent_high != null ? dist(A.recent_high) : ''}</div></div>` : `
          <div class="stat"><div class="lbl">هدف ۱ / ۲ / ۳</div>
            <div class="val" style="color:#0e7490;font-size:13.5px;line-height:1.5">${t.targets.map((x) => fmt(x)).join('<br>')}</div>
            <div class="sub">${(t.reward_pct || t.targets.map((x) => (x / close - 1) * 100)).map((x) => pct(x, 1)).join(' · ')}</div></div>`}
        </div>
        <table class="ladder-table">
          <thead><tr><th>پلکان فروش</th><th>قیمت</th><th>سود</th><th>درصد پوزیشن</th></tr></thead>
          <tbody>${ladderRows}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

// نوار افقی نسبت‌دار: حد ضرر ← بازهٔ خرید ← قیمت فعلی ← بازهٔ فروش ← هدف ۳
function rangeLadder(t, close) {
  const bLo = t.buy_range ? t.buy_range[0] : null, bHi = t.buy_range ? t.buy_range[1] : null;
  const sLo = t.sell_range ? t.sell_range[0] : null, sHi = t.sell_range ? t.sell_range[1] : null;
  const pts = new Set([t.stop, close, t.targets[2]]);
  [bLo, bHi, sLo, sHi].forEach((x) => { if (x != null) pts.add(x); });
  const arr = [...pts].sort((a, b) => a - b);
  const lo = arr[0] * 0.995, hi = arr[arr.length - 1] * 1.005;
  const all = [lo, ...arr, hi];
  const span = (hi - lo) || 1;
  const colorAt = (p) => {
    const inBuy = bLo != null && p >= bLo && p <= bHi;
    const inSell = sLo != null && p >= sLo && p <= sHi;
    if (inBuy && inSell) return 'rgba(245,158,11,.5)';
    if (inBuy) return 'rgba(34,197,94,.6)';
    if (inSell) return 'rgba(251,146,60,.55)';
    if (p < t.stop) return 'rgba(239,68,68,.3)';
    return 'rgba(148,163,184,.12)';
  };
  let segs = '';
  for (let k = 0; k < all.length - 1; k++) {
    const a = all[k], b = all[k + 1];
    const w = ((b - a) / span) * 100;
    if (w <= 0) continue;
    segs += `<div class="ladder-seg" style="flex:0 0 ${w.toFixed(3)}%;background:${colorAt((a + b) / 2)}"></div>`;
  }
  const curPos = ((close - lo) / span) * 100;
  const chips = [
    { p: t.stop, txt: 'حد ضرر', c: '#dc2626' },
    ...(bLo != null ? [{ p: bLo, txt: 'شروع خرید', c: '#15803d' }, { p: bHi, txt: 'پایان خرید', c: '#15803d' }] : []),
    { p: close, txt: 'قیمت فعلی', c: '#172b45' },
    ...(sLo != null ? [{ p: sLo, txt: 'شروع فروش', c: '#9a3412' }, { p: sHi, txt: 'پایان فروش', c: '#9a3412' }] : []),
    { p: t.targets[2], txt: 'هدف ۳', c: '#0e7490' },
  ].sort((a, b) => a.p - b.p);
  return `
    <div class="ladder">
      <div class="ladder-bar" title="از چپ (کم) به راست (زیاد)">
        ${segs}
        <div class="ladder-cur" style="left:${curPos.toFixed(2)}%"></div>
      </div>
      <div class="ladder-axis"><span>${fmt(lo)}</span><span>${fmt(hi)}</span></div>
      <div class="ladder-chips">
        ${chips.map((c) => `<span class="lchip" style="border-color:${c.c}55;color:${c.c}">${c.txt} <b>${fmt(c.p)}</b></span>`).join('')}
      </div>
    </div>`;
}

function drawSymbol(view, rep) {
  const A = rep.analysis, N = rep.narrative, d = A.detail, t = A.trade;
  const cur = rep.currency === '$' ? '$' : 'تومان';
  const p = A.parts;
  const srcLabel = rep.source === 'userinput' ? 'داده واقعی (ورودی شما)'
    : rep.source === 'imported' ? 'داده واقعی (وارد‌شده توسط شما)'
    : rep.source === 'live' ? 'داده زنده' : rep.source === 'cache' ? 'داده ذخیره‌شده'
    : 'داده داخلی (شبیه‌سازی)';
  const srcLive = rep.source === 'imported' || rep.source === 'live' || rep.source === 'userinput';
  const actA = A.action_display || A.action;
  const actFa = A.action_fa_display || A.action_fa;
  const hist = N.history;

  view.innerHTML = `
  ${rep.data_warning ? `<div class="alert danger" style="margin-bottom:12px">
      <b>⚠️ هشدار مهم:</b> ${rep.data_warning}
      <div style="margin-top:6px"><button class="btn sm" id="gotoImport">📥 وارد کردن داده واقعی</button>
      <button class="btn sm" id="jumpChart">دیدن سقف و کف واقعی روی چارت</button></div>
    </div>` : ''}
  <div class="sym-head">
    <div class="title" style="flex:1;min-width:180px">
      <h2>${rep.symbol}</h2>
      <div class="sub">${rep.name} · ${rep.sector} · ${rep.market_label}</div>
      <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">
        <span class="pill"><span class="dot ${srcLive ? 'live' : 'sim'}"></span>${srcLabel}</span>
        <span class="pill" title="بازه قیمت کل داده">کف/سقف داده: <span class="chg">${fmt(rep.range.min)} – ${fmt(rep.range.max)}</span></span>
        <span class="pill">${new Date(rep.updated * 1000).toLocaleString('fa-IR')}</span>
      </div>
    </div>
    <div>
      <div class="price">${fmt(d.close)} <small>${cur}</small></div>
      <div style="font-size:13px;font-weight:700;color:${d.change_1d >= 0 ? '#15803d' : '#dc2626'}">
        <span class="chg">${pct(d.change_1d)}</span> امروز
      </div>
    </div>
    ${gauge(A.score, 'پتانسیل')}
    <div style="min-width:150px">
      <div style="font-size:11.5px;color:#52657c;margin-bottom:5px">سیگنال</div>
      ${badge(actA, actFa)}
      ${A.all_low ? '<div style="font-size:11px;color:#92400e;margin-top:6px">🎯 هر سه اندیکاتور در کف</div>' : ''}
      ${A.dist_signal ? '<div style="font-size:11px;color:#b91c1c;margin-top:6px">⚠️ نشانه توزیع پول</div>' : ''}
    </div>
  </div>

  ${rangeCard(rep, A, cur)}

  <div class="grid g2" style="margin-top:14px">
    <div class="card">
      <h3>📊 تصویر لحظه‌ای اندیکاتورها <span class="hint">${rep.currency === '$' ? 'قیمت به دلار' : 'قیمت به تومان'}</span></h3>
      <div class="grid g4" style="gap:9px">
        <div class="stat"><div class="lbl">RSI (14)</div>
          <div class="val" style="color:${d.rsi <= 30 ? '#15803d' : d.rsi >= 70 ? '#b91c1c' : '#334155'}">${fmt(d.rsi, 1)}</div>
          <div class="sub">${d.rsi <= 30 ? 'اشباع فروش' : d.rsi >= 70 ? 'اشباع خرید' : 'میانه'}</div></div>
        <div class="stat"><div class="lbl">Stoch RSI</div>
          <div class="val" style="color:${d.stoch_rsi <= 20 ? '#15803d' : d.stoch_rsi >= 80 ? '#b91c1c' : '#334155'}">${fmt(d.stoch_rsi, 1)}</div>
          <div class="sub">${d.stoch_rsi <= 20 ? 'کف مطلق' : d.stoch_rsi >= 80 ? 'سقف' : 'میانه'}</div></div>
        <div class="stat"><div class="lbl">MACD Hist</div>
          <div class="val" style="color:${d.macd_hist >= 0 ? '#15803d' : '#b91c1c'}">${fmt(d.macd_hist, 3)}</div>
          <div class="sub">${d.macd_hist > d.macd_hist_prev ? 'در حال بهبود' : 'در حال افت'}</div></div>
        <div class="stat"><div class="lbl">جریان پول</div>
          <div class="val" style="color:${A.flow >= 0 ? '#0e7490' : '#b91c1c'}">${fmt(A.flow, 0)}</div>
          <div class="sub">${A.flow_rising ? 'صعودی' : 'نزولی'} · ${A.flow >= 0 ? 'ورود پول' : 'خروج پول'}</div></div>
        <div class="stat"><div class="lbl">ADX</div><div class="val">${fmt(d.adx, 0)}</div><div class="sub">${d.adx > 25 ? 'روند قوی' : 'روند ضعیف'}</div></div>
        <div class="stat"><div class="lbl">حجم / میانگین</div><div class="val">${fmt(d.vol_spike, 2)}×</div><div class="sub">${d.vol_spike > 1.5 ? 'ورود حجم' : 'حجم عادی'}</div></div>
        <div class="stat"><div class="lbl">MFI</div><div class="val">${fmt(d.mfi, 0)}</div><div class="sub">${d.mfi <= 20 ? 'کم‌ریسک' : d.mfi >= 80 ? 'پرریسک' : 'میانه'}</div></div>
        <div class="stat"><div class="lbl">قدرت نسبی</div><div class="val" style="color:${d.rs >= 0 ? '#15803d' : '#b91c1c'}">${pct(d.rs, 1)}</div><div class="sub">نسبت به شاخص</div></div>
      </div>
    </div>

    <div class="card">
      <h3>🧠 موتور امتیازدهی <span class="hint">امتیاز کل: ${A.score} از ۱۰۰</span></h3>
      ${meter('تخلیه فروش (کف اندیکاتورها)', p.exhaustion, '#a16207')}
      ${meter('جریان پول هوشمند', p.flow, '#0e7490')}
      ${meter('تایید بازگشت / مومنتوم', p.reversal, '#15803d')}
      ${meter('روند و قدرت نسبی', p.trend, '#0369a1')}
      ${meter('حجم و ورود پول', p.volume, '#7c3aed')}
      ${meter('فشردگی نوسان (آماده انفجار)', p.squeeze, '#fb923c')}
      <div class="note" style="margin-top:10px;font-size:11.5px">
        امتیاز پتانسیل <b>${A.score}</b> · رژیم بازار: <b>${N.regime.label_fa}</b>
        (ضریب ${N.regime.risk_multiplier}× → امتیاز تعدیل‌شده ${A.score_market ?? A.score})
        ${A.history_bias ? `· تعدیل سابقه تاریخی: ${A.history_bias > 0 ? '+' : ''}${A.history_bias}` : ''}
        <br>آستانه خرید در این رژیم: ${A.thresholds ? A.thresholds.buy : '—'} از ۱۰۰
      </div>
    </div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3>📈 نمودار تحلیلی
      <span class="hint">${rep.chart.agg || 'روزانه'} · ${rep.chart.close.length} کندل نمایش از ${rep.chart.total_bars} کندل داده — موس را روی نمودار ببرید</span></h3>
    <div class="filters" id="chartChips">
      ${[['ema20', 'EMA20', '#0369a1'], ['ema50', 'EMA50', '#a16207'], ['ema200', 'EMA200', '#7c3aed'],
        ['vwap', 'VWAP', '#f472b6'], ['bb', 'باند بولینگر', '#0369a1'], ['rsi', 'RSI', '#0369a1'],
        ['stoch', 'Stoch RSI', '#a16207'], ['macd', 'MACD', '#0369a1'], ['flow', 'جریان پول', '#0e7490'],
        ['volume', 'حجم', '#52657c']].map(([k, label, c]) =>
          `<button class="chip ${S.chartOpts[k] ? 'on' : ''}" data-opt="${k}" style="${S.chartOpts[k] ? 'border-color:' + c + '88;color:' + c : ''}">${label}</button>`).join('')}
    </div>
    <div class="chart-box" id="chartHost"></div>
    <div class="legend-row" style="margin-top:10px;gap:16px">
      <span><b style="color:#15803d">▲</b> سیگنال خرید</span>
      <span><b style="color:#0e7490">△</b> خرید پله‌ای</span>
      <span><b style="color:#dc2626">▼</b> فروش / کاهش</span>
      <span><b style="color:#7c3aed">▮</b> نوار بنفش = هر سه اندیکاتور در کف</span>
      <span><b style="color:#15803d">▬</b> ناحیه خرید / <b style="color:#dc2626">▬</b> حد ضرر / <b style="color:#fb923c">▬</b> بازهٔ فروش / <b style="color:#0e7490">▬</b> اهداف</span>
      <span style="margin-inline-start:auto">
        ${(rep.signals || []).filter((x) => x.action === 'BUY').length} سیگنال خرید ·
        ${(rep.signals || []).filter((x) => x.action === 'SELL').length} فروش ·
        ${(rep.signals || []).filter((x) => x.all_low).length} نقطه کف سه‌گانه
        در ${(rep.signals || []).length} کندل بررسی‌شده</span>
    </div>
  </div>

  <div class="grid g2" style="margin-top:14px">
    <div class="card">
      <h3>🗺 نقشه معاملاتی</h3>
      <div class="levels">
        <div class="lvl buy"><div class="k">ناحیه خرید پیشنهادی</div><div class="v">${fmt(t.buy_zone[0])} – ${fmt(t.buy_zone[1])}</div><div class="k">${cur}</div></div>
        <div class="lvl stop"><div class="k">حد ضرر</div><div class="v">${fmt(t.stop)}</div><div class="k">${Math.abs(1 - t.stop / d.close) * 100 > 0 ? (Math.abs(1 - t.stop / d.close) * 100).toFixed(1) + '% پایین‌تر' : ''}</div></div>
        <div class="lvl tgt"><div class="k">اهداف سود</div><div class="v">${t.targets.map((x) => fmt(x)).join(' / ')}</div><div class="k">سود/ریسک ≈ ${t.rr}</div></div>
      </div>
      <p style="font-size:13px;color:#334155;margin:12px 0 0;line-height:1.9">${N.plan.text}</p>
      <div class="note" style="margin-top:12px">${t.position_note}</div>
    </div>

    <div class="card">
      <h3>💡 چرا این سیگنال؟</h3>
      <ul class="reasons">
        ${A.reasons.map((r) => {
          const cls = r.startsWith('⚠️') ? 'warn' : '';
          return `<li class="${cls}">${r}</li>`;
        }).join('')}
      </ul>
      <h3 style="margin-top:16px">⚠️ ریسک‌ها و شرایط ابطال</h3>
      <ul class="reasons">${N.risks.map((r) => `<li class="bad">${r}</li>`).join('')}</ul>
    </div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3>🤖 تحلیل هوشمند <span class="hint">${N.headline}</span></h3>
    <div class="narrative">${N.paragraphs.map((x) => `<p>${md(x)}</p>`).join('')}</div>
    <div class="grid g3" style="margin-top:14px">
      ${['10', '20', '40'].map((h) => {
        const s = hist.horizons[h] || {};
        return `<div class="stat">
          <div class="lbl">بازده ${h} روز بعد از الگوی مشابه</div>
          <div class="val" style="color:${(s.avg || 0) >= 0 ? '#15803d' : '#b91c1c'}">${s.n ? pct(s.avg, 1) : '—'}</div>
          <div class="sub">${s.n ? `برد ${s.win_rate.toFixed(0)}% · ${s.n} نمونه · بدترین ${s.worst.toFixed(1)}%` : 'نمونه کافی نیست'}</div>
        </div>`;
      }).join('')}
    </div>
    <div class="note warn" style="margin-top:12px">${N.disclaimer}</div>
  </div>`;

  if ($('#gotoImport')) $('#gotoImport').onclick = () => setTab('import');
  if ($('#jumpChart')) $('#jumpChart').onclick = () => $('#chartHost').scrollIntoView({ block: 'center' });

  // نمودار
  const chart = new CandleChart($('#chartHost'));
  chart.setData(rep.chart, S.chartOpts);
  chart.setSignals(rep.signals || [], A.trade);
  $$('[data-opt]').forEach((b) => b.onclick = () => {
    const k = b.dataset.opt;
    S.chartOpts[k] = !S.chartOpts[k];
    localStorageSet('chartOpts', S.chartOpts);
    chart.setOption(k, S.chartOpts[k]);
    drawSymbol(view, rep);
  });
}

function md(s) {
  return s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

/* ======================== HEATMAP ======================== */
async function renderHeatmap(view) {
  if (!S.scan) {
    view.innerHTML = `<div class="loading"><div class="loader"></div><div>در حال ساخت نقشه بازار…</div></div>`;
    try { S.scan = await api('/api/scan', { market: S.market }); } catch (e) { view.innerHTML = `<div class="empty">${e.message}</div>`; return; }
  }
  const rows = S.scan.rows.filter((r) => !r.error);
  const cell = (r) => {
    const s = r.score;
    const bg = s >= 72 ? 'rgba(34,197,94,.30)' : s >= 55 ? 'rgba(34,211,238,.24)' : s >= 38 ? 'rgba(245,158,11,.18)' : 'rgba(239,68,68,.16)';
    const bd = s >= 72 ? 'rgba(34,197,94,.6)' : s >= 55 ? 'rgba(34,211,238,.5)' : s >= 38 ? 'rgba(245,158,11,.45)' : 'rgba(239,68,68,.4)';
    return `<div class="heat" data-sym="${r.symbol}" style="background:${bg};border-color:${bd}">
      <b>${r.symbol}</b>
      <div class="scr" style="color:${scoreColor(s)}">${s.toFixed(0)}</div>
      <small>${r.action_fa_display || r.action_fa} · RSI ${r.rsi.toFixed(0)}</small>
      <small style="opacity:.7">${r.sector}</small>
    </div>`;
  };
  const sectors = [...new Set(rows.map((r) => r.sector))];
  view.innerHTML = `
    <div class="card">
      <h3>🌡 نقشه حرارتی بازار <span class="hint">رنگ = امتیاز پتانسیل رشد · کلیک = تحلیل کامل</span></h3>
      <div class="legend-row" style="margin-bottom:14px">
        <span><span class="sw" style="background:rgba(34,197,94,.55)"></span>۷۲+ آماده حرکت</span>
        <span><span class="sw" style="background:rgba(34,211,238,.5)"></span>۵۵–۷۲ در تدارک</span>
        <span><span class="sw" style="background:rgba(245,158,11,.45)"></span>۳۸–۵۵ خنثی</span>
        <span><span class="sw" style="background:rgba(239,68,68,.4)"></span>زیر ۳۸ ضعیف</span>
      </div>
      ${sectors.map((sec) => `<div style="margin-bottom:16px">
        <div style="font-size:12px;color:#52657c;font-weight:700;margin-bottom:8px">${sec}</div>
        <div class="heat-grid">${rows.filter((r) => r.sector === sec).map(cell).join('')}</div>
      </div>`).join('')}
    </div>`;
  $$('[data-sym]', view).forEach((el) => el.onclick = () => openSymbol(el.dataset.sym));
}

/* ======================== PORTFOLIO ======================== */
async function renderPortfolio(view) {
  view.innerHTML = `<div class="loading"><div class="loader"></div><div>در حال ساخت سبد پیشنهادی…</div></div>`;
  try {
    const data = await api('/api/portfolio', { market: S.market, capital: S.capital || 0 });
    const plan = data.plan;
    view.innerHTML = `
      <div class="card">
        <h3>💼 سبد پیشنهادی هوشمند</h3>
        <div class="filters">
          <label style="font-size:12.5px;color:#52657c">سرمایه کل (${S.market === 'tse' ? 'تومان' : 'دلار'}):</label>
          <input type="number" id="capInput" value="${S.capital}" min="0" step="1000000" style="width:190px">
          <button class="btn sm" id="capBtn">محاسبه</button>
          <div class="spacer"></div>
          <span class="pill">رژیم بازار: ${data.regime.label_fa}</span>
        </div>
        <div class="note" style="margin-bottom:14px">${data.regime.note} <br><b>${plan.mode}</b></div>
        ${plan.rows.length ? `
        <div class="tbl-wrap"><table style="min-width:760px">
          <thead><tr><th>نماد</th><th>سیگنال</th><th>امتیاز</th><th>وزن پیشنهادی</th><th>مبلغ</th><th>ناحیه خرید</th><th>حد ضرر</th></tr></thead>
          <tbody>${plan.rows.map((r) => `<tr data-sym="${r.symbol}">
            <td><div class="sym">${r.symbol}<small>${r.name}</small></div></td>
            <td>${badge(r.action === 'خرید' ? 'BUY' : r.action.includes('پله') ? 'ACCUMULATE' : 'WATCH', r.action)}</td>
            <td class="num" style="color:${scoreColor(r.score)}">${r.score.toFixed(0)}</td>
            <td class="num">${r.weight}%</td>
            <td class="num">${r.amount ? fmt(r.amount, 0) : '—'}</td>
            <td class="num range-cell" style="color:#15803d">${r.buy_zone ? fmt(r.buy_zone[0]) + ' – ' + fmt(r.buy_zone[1]) : '—'}</td>
            <td class="num" style="color:#b91c1c">${r.stop ? fmt(r.stop) : '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty">سیگنال فعالی برای تشکیل سبد وجود ندارد.</div>'}
        <div class="grid g3" style="margin-top:14px">
          <div class="stat"><div class="lbl">نقد نگه‌داشته‌شده</div><div class="val">${plan.cash_reserve}%</div><div class="sub">برای فرصت‌های بعدی / مدیریت ریسک</div></div>
          <div class="stat"><div class="lbl">تعداد پوزیشن</div><div class="val">${plan.rows.length}</div><div class="sub">حداکثر ۳۵% روی یک نماد</div></div>
          <div class="stat"><div class="lbl">قاعده طلایی</div><div class="val" style="font-size:13px;line-height:1.6">${plan.note}</div></div>
        </div>
      </div>`;
    $('#capBtn').onclick = () => {
      S.capital = +$('#capInput').value || 0;
      localStorageSet('capital', S.capital);
      renderPortfolio(view);
    };
    $$('[data-sym]', view).forEach((el) => el.onclick = () => openSymbol(el.dataset.sym));
  } catch (e) {
    view.innerHTML = `<div class="empty">${e.message}</div>`;
  }
}

/* ======================== IMPORT REAL DATA ======================== */
const SAMPLE_CSV = `تاریخ,باز,بیشترین,کمترین,پایانی,حجم
1404/08/25,48200,48900,47900,48600,18500000
1404/08/26,48600,49400,48400,49200,24300000
1404/08/27,49200,49600,48700,48900,16200000
1404/08/28,48900,49300,48500,49100,21000000
1404/08/29,49100,49500,48800,49350,17600000
1404/08/30,49350,49700,49000,49400,15200000
1404/09/01,49400,49800,49100,48610,21000000
1404/09/02,48610,49200,48300,48800,26400000
1404/09/03,48800,49100,48400,48650,19100000
1404/09/04,48650,49000,48000,48300,22500000
1404/09/05,48300,49100,48200,48950,31000000
1404/09/06,48950,49300,48700,49100,24000000
1404/09/07,49100,49500,48800,49300,18000000
1404/09/08,49300,49600,48900,49000,16800000
1404/09/09,49000,49300,48400,48610,44762000`;


/* ================ ⚡ بررسی چارت واقعی (ورودی دستی) ================ */
function renderQuick(view) {
  if (!S.quick) S.quick = { symbol: '', market: 'tse', closes: '', ohlc: '', vol: '' };
  const q = S.quick;
  view.innerHTML = `
  <div class="card">
    <h3>⚡ بررسی چارت واقعی <span class="hint">اعداد را از چارت کارگزاری خودت اینجا بگذار — تحلیل روی داده واقعی انجام می‌شود، نه شبیه‌سازی</span></h3>
    <p style="font-size:12.5px;color:#52657c;line-height:2;margin:0 0 12px">
      این صفحه داده بازار را از اینترنت نمی‌گیرد؛ هر چه شما وارد کنید را با همان موتور اندیکاتورها
      (RSI + Stoch RSI + MACD + جریان پول) تحلیل می‌کند. حداقل <b>۴۰ کندل</b> لازم است (هر چه بیشتر، دقیق‌تر).
      <br>سه راه دارید:
      <b>۱)</b> فقط قیمت‌های پایانی روزانه را با ویرگول بچسبانید ·
      <b>۲)</b> خروجی CSV کارگزاری را در تب «📥 ورود داده واقعی» بگذارید ·
      <b>۳)</b> از «🔌 اتصال به منبع داده» منبع زنده وصل کنید.
    </p>
    <div class="filters" style="gap:8px">
      <input class="input" id="qSym" placeholder="نماد (مثلاً شغدیر)" value="${q.symbol}" style="max-width:180px">
      <select class="input" id="qMkt" style="max-width:200px">
        <option value="tse" ${q.market === 'tse' ? 'selected' : ''}>بورس تهران</option>
        <option value="global" ${q.market === 'global' ? 'selected' : ''}>بازارهای جهانی</option>
      </select>
      <button class="chip on" id="qModeClose">فقط قیمت پایانی</button>
      <button class="chip" id="qModeOhlc">OHLC کامل</button>
    </div>
    <textarea id="qData" class="input" rows="7" spellcheck="false"
      style="width:100%;margin-top:10px;font-family:ui-monospace,monospace;direction:ltr;text-align:left;font-size:12.5px;line-height:1.7"
      placeholder="110800, 112000, 109500, 113200, ...   ← قیمت پایانی روزانه از قدیم به جدید
یا در حالت OHLC:
110800 112500 109200 111900; 111900 114000 111000 113800; ...">${q.closes || q.ohlc}</textarea>
    <div class="filters" style="margin-top:10px">
      <button class="btn primary" id="qRun">تحلیل کن</button>
      <label style="font-size:12px;color:#52657c;display:flex;align-items:center;gap:6px">
        حجم (اختیاری، با ویرگول): <input class="input" id="qVol" style="max-width:260px" value="${q.vol || ''}" placeholder="5.7M, 4.2M ...">
      </label>
    </div>
  </div>
  <div id="qOut"></div>`;

  const ta = $('#qData');
  let mode = 'closes';
  const setMode = (m) => {
    mode = m;
    $('#qModeClose').classList.toggle('on', m === 'closes');
    $('#qModeOhlc').classList.toggle('on', m === 'ohlc');
    ta.placeholder = m === 'closes'
      ? '110800, 112000, 109500, 113200, ...   ← قیمت پایانی روزانه از قدیم به جدید'
      : '110800 112500 109200 111900; 111900 114000 111000 113800; ...';
  };
  $('#qModeClose').onclick = () => setMode('closes');
  $('#qModeOhlc').onclick = () => setMode('ohlc');

  $('#qRun').onclick = async () => {
    const raw = ta.value.trim();
    if (!raw) { toast('داده‌ای وارد کنید'); return; }
    const params = { market: $('#qMkt').value, symbol: $('#qSym').value.trim() };
    if (mode === 'closes') params.closes = raw; else params.ohlc = raw;
    const v = $('#qVol').value.trim();
    if (v) params.vol = v;
    $('#qOut').innerHTML = `<div class="loading"><div class="loader"></div><div>در حال اجرای موتور اندیکاتورها…</div></div>`;
    try {
      const rep = await api('/api/quickcheck', params);
      S.quick = { symbol: params.symbol, market: params.market, closes: mode === 'closes' ? raw : S.quick.closes, ohlc: mode === 'ohlc' ? raw : S.quick.ohlc, vol: v };
      $('#qOut').innerHTML = '<div id="qHost"></div>';
      const host = $('#qHost');
      const wrapper = document.createElement('div');
      wrapper.id = 'qWrap';
      host.appendChild(wrapper);
      drawSymbol(wrapper, rep);
      const banner = document.createElement('div');
      banner.className = 'alert ok';
      const t = (rep.analysis && rep.analysis.trade) || {};
      const buySummary = t.buy_range
        ? `🟢 بازهٔ خرید: <b>${fmt(t.buy_range[0])} – ${fmt(t.buy_range[1])}</b>`
        : `🚫 <b>الان نخرید</b>`;
      const sellSummary = t.sell_range
        ? `🟠 بازهٔ فروش: <b>${fmt(t.sell_range[0])} – ${fmt(t.sell_range[1])}</b>`
        : '';
      banner.innerHTML = `<b>✅ منبع داده: ورودی واقعی شما (${rep.quickcheck.bars} کندل)</b> — تحلیل روی همین داده انجام شد.`
        + `<span class="banner-ranges">${buySummary} · ${sellSummary} · 🛑 حد ضرر: <b>${fmt(t.stop)}</b></span>`;
      wrapper.prepend(banner);
    } catch (e) {
      $('#qOut').innerHTML = `<div class="empty"><div class="big">⚠️</div>${e.message}</div>`;
    }
  };
}

async function renderImport(view) {
  let info = { imported: [] };
  try { info = await api('/api/import_info', { market: S.market }); } catch (e) { /* ignore */ }
  const known = (S.symbols[S.market] || []);
  const cur = S.market === 'tse' ? 'تومان' : '$';

  view.innerHTML = `
  <div class="card">
    <h3>📥 ورود داده واقعی (CSV کارگزاری) <span class="hint">دقیق‌ترین راه — بدون نیاز به اینترنت برنامه</span></h3>
    <p style="font-size:13px;color:#334155;margin-top:0">
      اگر به داده زنده دسترسی ندارید، از سایت کارگزاری (مثلاً <b>آگاه</b> → تاریخچه قیمت / نمودار →
      «دریافت فایل CSV») یا هر منبع دیگری، فایل تاریخچه نماد را بگیرید و اینجا بارگذاری کنید.
      از این لحظه، همه تحلیل‌ها و سیگنال‌های آن نماد روی <b>داده واقعی خودتان</b> اجرا می‌شود.
      <br><span style="color:#0369a1">راهنمای کامل تهیه فایل: فایل <b>راهنمای-CSV.md</b> در پوشه پروژه · یا اسکریپت آماده
      <code style="font-family:monospace;direction:ltr;display:inline-block">python3 tools/make_history.py --template out/sample_history.csv</code>
      · تبدیل هر فایل خام: <code style="font-family:monospace;direction:ltr;display:inline-block">python3 tools/make_history.py --convert raw.csv --out data/incoming/شغدیر.csv</code></span>
    </p>

    <div class="grid g2" style="gap:14px;align-items:start">
      <div>
        <div class="filters" style="margin-bottom:8px">
          <label style="font-size:12.5px;color:#52657c;min-width:46px">نماد:</label>
          <input id="impSymbol" list="impSymbols" placeholder="مثلاً تاپیکو"
                 style="flex:1;padding:9px 12px;background:rgba(248,250,252,.95);border:1px solid var(--line2);border-radius:10px;color:var(--text);font-family:inherit">
          <datalist id="impSymbols">${known.map((x) => `<option value="${x.symbol}">`).join('')}</datalist>
        </div>
        <textarea id="impText" placeholder="این‌جا محتوای CSV را بچسبانید یا فایل را انتخاب کنید…
ستون‌های لازم: تاریخ، باز، بیشترین، کمترین، پایانی، حجم
تاریخ شمسی (1404/09/09 یا 14040909) یا میلادی (2025-11-30) — نام ستون‌ها فارسی یا انگلیسی"
          style="width:100%;height:190px;background:rgba(248,250,252,.95);border:1px solid var(--line2);border-radius:12px;
                 color:#cfe3ff;font-family:monospace;font-size:12px;padding:10px;resize:vertical;direction:ltr;text-align:left"></textarea>
        <div class="filters" style="margin-top:10px">
          <input type="file" id="impFile" accept=".csv,.txt,.tsv" style="font-size:12px;color:#52657c">
          <div class="spacer"></div>
          <button class="btn sm" id="impSample">نمونه</button>
          <button class="btn primary" id="impGo">تحلیل این داده</button>
        </div>
        <div id="impMsg" class="note" style="margin-top:10px;display:none"></div>
      </div>

      <div>
        <div class="note" style="margin-bottom:10px">
          <b>چه ستون‌هایی لازم است؟</b><br>
          حداقل: <b>تاریخ</b> و <b>قیمت پایانی</b>. اگر باز/بیشترین/کمترین/حجم هم باشد،
          اندیکاتورها دقیق‌تر می‌شوند (ATR و حجم بدون آن‌ها تقریبی می‌شود).
        </div>
        <div class="note warn">
          <b>چند نکته تجربی:</b>
          <ul style="margin:6px 0;padding-inline-start:18px;font-size:12.5px">
            <li>حداقل ۳۰ تا ۶۰ کندل بدهید تا سیگنال معنادار شود؛ ایده‌آل ۱ تا ۳ سال داده روزانه.</li>
            <li>قیمت‌ها را <b>تعدیل‌شده</b> بگیرید (کارگزاری گزینه «تعدیل شده» دارد) تا جهش‌های
                افزایش سرمایه، اندیکاتورها را خراب نکند.</li>
            <li>برای بازارهای جهانی: از Yahoo Finance → Historical Data → Download CSV.</li>
          </ul>
        </div>
        ${info.imported.length ? `
        <h3 style="margin-top:8px">✅ داده‌های واقعی وارد‌شده (${info.imported.length})</h3>
        <div class="tbl-wrap"><table style="min-width:0">
          <thead><tr><th>نماد</th><th>تعداد کندل</th><th>آخرین قیمت</th><th>آخرین تاریخ</th><th></th></tr></thead>
          <tbody>${info.imported.map((x) => `<tr>
            <td><b>${x.symbol}</b></td>
            <td class="num">${x.rows}</td>
            <td class="num">${fmt(x.last_close)} ${cur}</td>
            <td class="num" style="direction:ltr">${x.last_date ? new Date(x.last_date * 1000).toLocaleDateString('fa-IR') : '—'}</td>
            <td style="white-space:nowrap">
              <button class="btn sm" data-open-imp="${x.symbol}">تحلیل</button>
              <button class="btn sm" data-del-imp="${x.symbol}" title="حذف">✕</button>
            </td></tr>`).join('')}</tbody>
        </table></div>` : ''}
      </div>
    </div>
  </div>`;

  $('#impSample').onclick = () => {
    $('#impText').value = SAMPLE_CSV;
    if (!$('#impSymbol').value) $('#impSymbol').value = 'نمونه';
    toast('نمونه CSV گذاشته شد — دکمه «تحلیل این داده» را بزنید');
  };
  $('#impFile').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      $('#impText').value = rd.result;
      if (!$('#impSymbol').value) $('#impSymbol').value = f.name.replace(/\.[^.]+$/, '');
    };
    rd.readAsText(f, 'utf-8');
  };
  $('#impGo').onclick = async () => {
    const symbol = $('#impSymbol').value.trim();
    const text = $('#impText').value;
    const msg = $('#impMsg');
    msg.style.display = 'block';
    if (!symbol) { msg.className = 'note warn'; msg.innerHTML = 'نماد را وارد کنید.'; return; }
    if (!text.trim()) { msg.className = 'note warn'; msg.innerHTML = 'محتوای CSV خالی است.'; return; }
    msg.className = 'note'; msg.innerHTML = 'در حال پردازش…';
    try {
      const res = await fetch('/api/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: S.market, symbol, text }),
      });
      const js = await res.json();
      if (!res.ok) throw new Error(js.error || 'خطا');
      msg.className = 'note';
      msg.innerHTML = `✅ <b>${js.rows}</b> کندل خوانده شد (${js.skipped} ردیف نامعتبر) · آخرین قیمت
        <b>${fmt(js.last_close)}</b> · ستون‌ها: ${Object.keys(js.columns).length}`;
      await ensureSymbols().catch(() => {});
      S.scan = null;
      openSymbol(symbol);
    } catch (e) {
      msg.className = 'note warn';
      msg.innerHTML = '⚠️ ' + e.message;
    }
  };
  $$('[data-open-imp]', view).forEach((b) => b.onclick = () => openSymbol(b.dataset.openImp));
  $$('[data-del-imp]', view).forEach((b) => b.onclick = async () => {
    await fetch('/api/import_delete', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ market: S.market, symbol: b.dataset.delImp }) });
    S.scan = null;
    toast('داده وارد‌شده حذف شد');
    renderImport(view);
  });
}

/* ======================== SOURCES ======================== */
async function renderSources(view) {
  view.innerHTML = `<div class="loading"><div class="loader"></div><div>در حال خواندن تنظیمات منبع…</div></div>`;
  let d;
  try { d = await api('/api/sources'); } catch (e) { view.innerHTML = `<div class="empty">${e.message}</div>`; return; }
  const t = d.settings.tse || {}, g = d.settings.global || {};
  const lastTest = t.last_test || null;

  view.innerHTML = `
  <div class="card">
    <h3>🔌 اتصال به منبع داده <span class="hint">اگر روی سیستم شما TSETMC/آگاه باز می‌شود، این‌جا وصلش کنید</span></h3>
    <p style="font-size:13px;color:#334155;margin-top:0">
      برنامه به ترتیب منابع را امتحان می‌کند تا یکی جواب بدهد. اگر پشت VPN یا محدودیت هستید،
      می‌توانید <b>پروکسی</b> یا <b>کوکی مرورگر</b> بدهید، یا آدرس یک <b>منبع دلخواه CSV</b> (هر سایتی که برایتان باز است) تنظیم کنید.
    </p>

    <div class="grid g2" style="gap:14px;align-items:start">
      <div>
        <div class="filters">
          <span class="pill">ترتیب امتحان منابع:</span>
          ${(d.providers.cdn ? Object.entries(d.providers) : []).map(([k, v]) =>
            `<label class="chip ${(t.order || []).includes(k) ? 'on' : ''}" data-order="${k}">${v.name}</label>`).join('')}
        </div>
        <label style="font-size:12.5px;color:#52657c">پروکسی (خالی = بدون پروکسی)</label>
        <input class="al-inp" id="scProxy" placeholder="http://127.0.0.1:8080   یا   socks5://127.0.0.1:1080" value="${t.proxy || ''}" style="direction:ltr">
        <label style="font-size:12.5px;color:#52657c">User-Agent مرورگر</label>
        <input class="al-inp" id="scUA" value="${(t.user_agent || '').replace(/"/g, '&quot;')}" style="direction:ltr">
        <label style="font-size:12.5px;color:#52657c">Cookie (اگر سایت نیاز دارد)</label>
        <input class="al-inp" id="scCookie" placeholder="TSESSIONID=...; other=..." value="${(t.cookie || '').replace(/"/g, '&quot;')}" style="direction:ltr">
        <div class="filters">
          <label style="font-size:12.5px;color:#52657c">Referer:</label>
          <input class="al-inp" id="scReferer" value="${t.referer || ''}" style="direction:ltr;margin-bottom:0;max-width:65%">
          <label style="font-size:12.5px;color:#52657c">Timeout(s):</label>
          <input class="al-inp" id="scTimeout" type="number" value="${t.timeout || 8}" style="max-width:90px;margin-bottom:0">
        </div>
      </div>

      <div>
        <label style="font-size:12.5px;color:#52657c">منبع دلخواه CSV (اختیاری)</label>
        <input class="al-inp" id="scCsvUrl" placeholder="https://mysite.ir/api/history?symbol={symbol}" value="${t.custom_csv_url || ''}" style="direction:ltr">
        <div class="note" style="font-size:11.5px;margin-bottom:10px">
          آدرس باید CSV تاریخچه قیمت برگرداند (همان قالب ورود داده: تاریخ، باز، بیشترین، کمترین، پایانی، حجم).
          با <code>{symbol}</code> نماد جایگذاری می‌شود.
        </div>
        <label style="font-size:12.5px;color:#52657c">کد نماد (insCode) — فقط اگر خودکار پیدا نشد</label>
        <div class="filters">
          <input class="al-inp" id="scCodeSym" placeholder="نام نماد" style="max-width:40%;margin-bottom:0">
          <input class="al-inp" id="scCodeVal" placeholder="insCode مثلاً 46348559193224090" style="max-width:57%;direction:ltr;margin-bottom:0">
        </div>
        <div class="note" style="margin-top:10px;font-size:11.5px">
          کدهای آماده: ${Object.entries(d.known_codes).slice(0, 6).map(([k, v]) => `<code>${k}</code>`).join(' · ')} …
        </div>
        <div class="filters" style="margin-top:12px">
          <button class="btn primary" id="scSave">💾 ذخیره اتصال</button>
          <button class="btn" id="scTest">🔍 تست همه منابع</button>
        </div>
        <div id="scMsg" class="note" style="margin-top:10px;display:none"></div>
      </div>
    </div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3>📋 نتیجه تست اتصال <span class="hint">${lastTest ? new Date(lastTest.ts * 1000).toLocaleString('fa-IR') : 'هنوز تست نشده'}</span></h3>
    ${(lastTest && lastTest.results && lastTest.results.length) ? `<div class="tbl-wrap"><table style="min-width:0">
      <thead><tr><th>منبع</th><th>وضعیت</th><th>زمان پاسخ</th><th>تعداد کندل</th><th>آخرین قیمت</th><th>جزئیات</th></tr></thead>
      <tbody>${lastTest.results.map((r) => `<tr>
        <td><b>${r.name}</b></td>
        <td>${r.ok ? '<span style="color:#15803d">✅ سالم</span>' : '<span style="color:#b91c1c">❌ ناموفق</span>'}</td>
        <td class="num">${r.ms} ms</td>
        <td class="num">${r.bars || '—'}</td>
        <td class="num">${r.last ? fmt(r.last) : '—'}</td>
        <td style="font-size:11.5px;color:#52657c;direction:ltr;text-align:left">${r.detail || ''}</td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty" style="padding:20px">دکمه «تست همه منابع» را بزنید.</div>'}
  </div>

  <div class="card" style="margin-top:14px">
    <h3>💡 راهنمای عملی</h3>
    <details class="doc" open>
      <summary>اگر روی سیستم من TSETMC باز می‌شود چه کنم؟</summary>
      <ul>
        <li>احتمالاً سرور برنامه از شبکه دیگری است. ساده‌ترین راه: <b>فایل CSV</b> را از کارگزاری بگیرید و در
            تب «ورود داده واقعی» یا پوشه <code>data/incoming</code> بگذارید (کاملاً خودکار).</li>
        <li>یا اگر یک پراکسی/شکن دارید، آدرسش را در فیلد <b>پروکسی</b> بگذارید (مثل <code>http://127.0.0.1:8080</code>)
            و دکمه تست را بزنید.</li>
        <li>یا یک <b>سرور واسط</b> روی سیستم خودتان بسازید (script در README) و آدرسش را در «منبع دلخواه CSV» بگذارید.</li>
      </ul>
    </details>
    <details class="doc">
      <summary>چرا سایت‌های ایرانی از سرور من باز نمی‌شوند؟</summary>
      <ul>
        <li>بعضی دامنه‌ها (TSETMC، آگاه، ره‌آورد) IPهای خارج از ایران را محدود یا مسدود می‌کنند؛
            نتیجه‌اش timeout در handshake SSL است.</li>
        <li>این محدودیت، محدودیت <b>شبکه</b> است، نه limitation برنامه؛ به همین دلیل چند مسیر جایگزین گذاشته‌ام.</li>
      </ul>
    </details>
  </div>`;

  const order = new Set(t.order || []);
  $$('[data-order]').forEach((b) => b.onclick = () => {
    const k = b.dataset.order;
    if (order.has(k)) order.delete(k); else order.add(k);
    b.classList.toggle('on', order.has(k));
  });
  const msg = (txt, ok) => { const m = $('#scMsg'); m.style.display = 'block';
    m.className = 'note' + (ok ? '' : ' warn'); m.innerHTML = txt; };

  async function save() {
    const overrides = Object.assign({}, t.ins_code_overrides || {});
    const cs = $('#scCodeSym').value.trim(), cv = $('#scCodeVal').value.trim();
    if (cs && cv) overrides[cs] = cv;
    const payload = { tse: {
      order: [...order], proxy: $('#scProxy').value.trim(), user_agent: $('#scUA').value.trim(),
      cookie: $('#scCookie').value.trim(), referer: $('#scReferer').value.trim(),
      timeout: +$('#scTimeout').value || 8, custom_csv_url: $('#scCsvUrl').value.trim(),
      ins_code_overrides: overrides,
    } };
    const r = await fetch('/api/sources_save', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload) });
    const js = await r.json();
    if (!r.ok) throw new Error(js.error || 'خطا');
    return js;
  }
  $('#scSave').onclick = async () => {
    try { await save(); msg('✅ تنظیمات اتصال ذخیره شد. برای اعمال، دکمه «به‌روزرسانی» بالای صفحه را بزنید.', true); }
    catch (e) { msg('⚠️ ' + e.message, false); }
  };
  $('#scTest').onclick = async () => {
    try {
      await save();
      msg('در حال تست منابع… (تا ۳۰ ثانیه)', true);
      const r = await fetch('/api/sources_test', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: 'tse', symbol: 'فولاد' }) });
      const js = await r.json();
      if (!r.ok) throw new Error(js.error || 'خطا');
      const okAny = (js.results || []).some((x) => x.ok);
      msg((okAny ? '✅ حداقل یک منبع سالم است.' : '❌ هیچ منبعی جواب نداد.') +
        '<br>' + (js.results || []).map((x) => `${x.ok ? '✅' : '❌'} <b>${x.name}</b> — ${x.ms}ms — ${x.detail}`).join('<br>'),
        okAny);
      renderSources(view);
    } catch (e) { msg('⚠️ ' + e.message, false); }
  };
}

/* ======================== ALERTS ======================== */
const WEEKDAYS = [['0', 'دوشنبه'], ['1', 'سه‌شنبه'], ['2', 'چهارشنبه'], ['3', 'پنجشنبه'],
                  ['4', 'جمعه'], ['5', 'شنبه'], ['6', 'یکشنبه']];

async function renderAlerts(view) {
  view.innerHTML = `<div class="loading"><div class="loader"></div><div>در حال بارگذاری تنظیمات هشدار…</div></div>`;
  let data;
  try { data = await api('/api/alerts'); } catch (e) { view.innerHTML = `<div class="empty">${e.message}</div>`; return; }
  const cfg = data.config, ch = cfg.channels || {}, nx = data.next || {};

  view.innerHTML = `
  <div class="grid g2" style="gap:14px;align-items:start">
    <div class="card">
      <h3>⏰ زمان‌بندی</h3>
      <div class="filters" style="margin-bottom:10px">
        <label class="chip ${cfg.enabled ? 'on' : ''}" id="enabledChip" style="cursor:pointer">
          ${cfg.enabled ? '✅ فعال' : '⛔ غیرفعال'}
        </label>
        <span class="pill">ساعت فعلی تهران: <span class="chg">${data.tz_now}</span></span>
      </div>
      <div class="filters">
        <label style="font-size:12.5px;color:#52657c">ساعت ارسال:</label>
        <input type="time" id="alTime" value="${cfg.time}" style="background:rgba(248,250,252,.95);border:1px solid var(--line2);border-radius:10px;color:#172b45;padding:7px 10px;font-family:inherit">
        <label style="font-size:12.5px;color:#52657c;margin-inline-start:8px">بازار:</label>
        <select id="alMarket">
          <option value="tse" ${cfg.market === 'tse' ? 'selected' : ''}>بورس تهران</option>
          <option value="global" ${cfg.market === 'global' ? 'selected' : ''}>بازارهای جهانی</option>
        </select>
      </div>
      <div class="filters" style="margin-top:6px">
        ${WEEKDAYS.map(([v, n]) => `<button class="chip ${(cfg.weekdays || []).includes(+v) ? 'on' : ''}" data-wd="${v}">${n}</button>`).join('')}
      </div>
      <div class="note" style="margin-top:10px;font-size:12px">
        ${nx.enabled ? `ارسال بعدی: <b>${nx.next_fa || '—'}</b> (به وقت تهران)` :
          'هشدار خودکار خاموش است. با روشن کردن و ذخیره، در ساعت انتخابی هر روز اجرا می‌شود.'}
        <br>اگر سرور ساعت‌ها خاموش باشد، از <b>cron</b> هم می‌توانید استفاده کنید (توضیح پایین صفحه).
      </div>
    </div>

    <div class="card">
      <h3>🎯 آستانه سیگنال</h3>
      <div class="filters">
        <label style="font-size:12.5px;color:#52657c">حداقل امتیاز:</label>
        <input type="number" id="alMin" value="${cfg.min_score}" min="0" max="100" step="5" style="width:90px">
        <label style="font-size:12.5px;color:#52657c">حداکثر تعداد:</label>
        <input type="number" id="alMax" value="${cfg.max_items}" min="1" max="30" style="width:80px">
      </div>
      <div class="filters" style="margin-top:4px">
        <label class="chip ${cfg.only_buy ? 'on' : ''}" id="alOnlyBuy">فقط سیگنال خرید / پله‌ای</label>
        <label class="chip ${cfg.only_verified ? 'on' : ''}" id="alOnlyVerified">فقط داده واقعی</label>
      </div>
      <div class="note" style="margin-top:10px;font-size:12px">
        پیشنهاد: «فقط داده واقعی» را روشن بگذارید تا هیچ سیگنالی روی داده شبیه‌سازی ارسال نشود.
      </div>
      <div class="filters" style="margin-top:12px">
        <button class="btn primary" id="alSave">💾 ذخیره تنظیمات</button>
        <button class="btn" id="alRun">📤 همین حالا بفرست</button>
        <button class="btn" id="alPreview">👁 پیش‌نمایش پیام</button>
      </div>
    </div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3>📡 کانال‌های دریافت</h3>
    <div class="grid g2" style="gap:12px">
      <div>
        <div class="filters">
          <label class="chip ${ch.telegram?.enabled ? 'on' : ''}" data-ch="telegram">تلگرام</label>
          <button class="btn sm" data-test="telegram">تست</button>
          <span style="font-size:11px;color:${ch.telegram?.token_set ? '#15803d' : '#64748b'}">
            ${ch.telegram?.token_set ? 'توکن ذخیره شده' : 'توکن ثبت نشده'}</span>
        </div>
        <input class="al-inp" id="tgToken" placeholder="Bot Token (از @BotFather)" value="${ch.telegram?.token || ''}" style="direction:ltr">
        <input class="al-inp" id="tgChat" placeholder="Chat ID (مثلاً 123456789)" value="${ch.telegram?.chat_id || ''}" style="direction:ltr">

        <div class="filters" style="margin-top:12px">
          <label class="chip ${ch.bale?.enabled ? 'on' : ''}" data-ch="bale">بله (پیام‌رسان ایرانی)</label>
          <button class="btn sm" data-test="bale">تست</button>
        </div>
        <input class="al-inp" id="baleToken" placeholder="توکن ربات بله" value="${ch.bale?.token || ''}" style="direction:ltr">
        <input class="al-inp" id="baleChat" placeholder="Chat ID بله" value="${ch.bale?.chat_id || ''}" style="direction:ltr">
      </div>

      <div>
        <div class="filters">
          <label class="chip ${ch.webhook?.enabled ? 'on' : ''}" data-ch="webhook">وبهوک / پیامک</label>
          <button class="btn sm" data-test="webhook">تست</button>
        </div>
        <input class="al-inp" id="whUrl" placeholder="https://api.callmebot.com/whatsapp.php?phone=...&text={text}" value="${ch.webhook?.url || ''}" style="direction:ltr" title="در صورت وجود {text}، متن در همان جا قرار می‌گیرد؛ وگرنه JSON با کلید text ارسال می‌شود">
        <div class="note" style="font-size:11.5px;margin:8px 0 12px">
          با وبهوک می‌توانید به واتساپ (CallMeBot)، اسلک، دیسکورد، SMS (کاوه‌نگار/فراز‌اسمس) یا هر سرویس دیگری وصل شوید.
          اگر آدرس شامل <code>{text}</code> باشد، متن به‌صورت GET ارسال می‌شود.
        </div>

        <div class="filters">
          <label class="chip ${ch.email?.enabled ? 'on' : ''}" data-ch="email">ایمیل</label>
          <button class="btn sm" data-test="email">تست</button>
        </div>
        <div class="filters">
          <input class="al-inp" id="emHost" placeholder="SMTP host (مثلاً smtp.gmail.com)" value="${ch.email?.host || ''}" style="direction:ltr;max-width:48%">
          <input class="al-inp" id="emPort" placeholder="587" value="${ch.email?.port || 587}" style="direction:ltr;max-width:22%">
          <input class="al-inp" id="emUser" placeholder="username@site.com" value="${ch.email?.user || ''}" style="direction:ltr;max-width:28%">
        </div>
        <input class="al-inp" id="emPass" type="password" placeholder="${ch.email?.password_set ? 'رمز ذخیره شده — برای تغییر، مقدار تازه بگذارید' : 'رمز عبور / App Password'}" style="direction:ltr">
        <input class="al-inp" id="emTo" placeholder="گیرنده (چند نفر با کاما)" value="${ch.email?.to || ''}" style="direction:ltr">
      </div>
    </div>
    <div id="alMsg" class="note" style="margin-top:12px;display:none"></div>
  </div>

  <div class="card" style="margin-top:14px">
    <h3>🧪 پیش‌نمایش پیام <span class="hint">همان چیزی که به تلگرام/ایمیل می‌رود</span></h3>
    <pre id="alPreviewBox" style="white-space:pre-wrap;font-family:inherit;font-size:12.5px;color:#475569;background:rgba(248,250,252,.6);border:1px solid var(--line);border-radius:12px;padding:12px;max-height:280px;overflow:auto">برای دیدن پیش‌نمایش، دکمه «پیش‌نمایش پیام» را بزنید.</pre>
  </div>

  <div class="card" style="margin-top:14px">
    <h3>📜 تاریخچه ارسال‌ها</h3>
    ${(data.history && data.history.length) ? `
    <div class="tbl-wrap"><table style="min-width:0">
      <thead><tr><th>زمان (تهران)</th><th>بازار</th><th>تعداد سیگنال</th><th>نمادها</th><th>نتیجه کانال‌ها</th><th>گزارش</th></tr></thead>
      <tbody>${data.history.map((h) => `<tr>
        <td class="num" style="direction:ltr">${h.time_fa}</td>
        <td>${h.market === 'tse' ? 'تهران' : 'جهانی'}</td>
        <td class="num">${h.signals}</td>
        <td style="font-size:12px">${(h.symbols || []).join(' · ') || '—'}</td>
        <td style="font-size:11.5px">${(h.results || []).map((r) => `${r.ok ? '✅' : '❌'} ${r.channel}`).join(' ') || '—'}</td>
        <td><a href="/api/alerts_report?name=${encodeURIComponent(h.report)}" target="_blank">مشاهده</a></td>
      </tr>`).join('')}</tbody>
    </table></div>` : '<div class="empty" style="padding:22px">هنوز هشداری ارسال نشده است.</div>'}
  </div>

  <div class="card" style="margin-top:14px">
    <h3>🛠 اجرا روی سرور خودتان (بدون باز بودن سایت)</h3>
    <p style="font-size:13px;color:#334155;margin-top:0">
      اگر می‌خواهید هشدار حتی وقتی مرورگر بسته است ارسال شود، یکی از این دو راه را روی سیستم/سرور خودتان اجرا کنید:
    </p>
    <pre style="direction:ltr;text-align:left;background:rgba(248,250,252,.7);border:1px solid var(--line);border-radius:10px;padding:10px;font-size:12px;color:#155e75;overflow:auto"># ۱) زمان‌بند داخلی (سرور همیشه روشن)
python3 -m app.alerts --daemon

# ۲) با cron (هر روز ۹:۳۰ به وقت سرور)
30 9 * * 1-6  cd /path/to/bourse-ai && /usr/bin/python3 -m app.alerts --once --market tse

# ۳) اجرای دستی یک‌باره
python3 -m app.alerts --once --market global</pre>
    <div class="note" style="margin-top:10px;font-size:12px">
      نکته: برای دریافت هشدار در تلگرام، ابتدا در تلگرام به ربات خود <code>/start</code> بدهید،
      سپس <code>chat_id</code> خود را از <code>api.telegram.org/bot&lt;TOKEN&gt;/getUpdates</code> بردارید.
    </div>
  </div>`;

  const st = {
    enabled: cfg.enabled, onlyBuy: cfg.only_buy, onlyVerified: cfg.only_verified,
    weekdays: (cfg.weekdays || []).slice(),
    chEnabled: { telegram: !!ch.telegram?.enabled, bale: !!ch.bale?.enabled,
                 webhook: !!ch.webhook?.enabled, email: !!ch.email?.enabled },
  };

  const msg = (txt, ok) => { const m = $('#alMsg'); m.style.display = 'block';
    m.className = 'note' + (ok ? '' : ' warn'); m.innerHTML = txt; };

  $('#enabledChip').onclick = () => {
    st.enabled = !st.enabled;
    $('#enabledChip').className = 'chip' + (st.enabled ? ' on' : '');
    $('#enabledChip').textContent = st.enabled ? '✅ فعال' : '⛔ غیرفعال';
  };
  $('#alOnlyBuy').onclick = () => { st.onlyBuy = !st.onlyBuy; $('#alOnlyBuy').classList.toggle('on', st.onlyBuy); };
  $('#alOnlyVerified').onclick = () => { st.onlyVerified = !st.onlyVerified; $('#alOnlyVerified').classList.toggle('on', st.onlyVerified); };
  $$('[data-wd]').forEach((b) => b.onclick = () => {
    const v = +b.dataset.wd;
    const i = st.weekdays.indexOf(v);
    if (i >= 0) st.weekdays.splice(i, 1); else st.weekdays.push(v);
    b.classList.toggle('on', st.weekdays.includes(v));
  });
  $$('[data-ch]').forEach((b) => b.onclick = () => {
    const k = b.dataset.ch;
    st.chEnabled[k] = !st.chEnabled[k];
    b.classList.toggle('on', st.chEnabled[k]);
  });

  function collect() {
    return {
      enabled: st.enabled, time: $('#alTime').value || '09:30',
      weekdays: st.weekdays.sort(), market: $('#alMarket').value,
      min_score: +$('#alMin').value || 0, max_items: +$('#alMax').value || 8,
      only_buy: st.onlyBuy, only_verified: st.onlyVerified,
      channels: {
        telegram: { enabled: st.chEnabled.telegram, token: $('#tgToken').value.trim(), chat_id: $('#tgChat').value.trim() },
        bale: { enabled: st.chEnabled.bale, token: $('#baleToken').value.trim(), chat_id: $('#baleChat').value.trim() },
        webhook: { enabled: st.chEnabled.webhook, url: $('#whUrl').value.trim(), method: 'POST' },
        email: { enabled: st.chEnabled.email, host: $('#emHost').value.trim(),
                 port: +$('#emPort').value || 587, user: $('#emUser').value.trim(),
                 password: $('#emPass').value, to: $('#emTo').value.trim(), use_tls: true },
      },
    };
  }
  async function save() {
    const r = await fetch('/api/alerts_save', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(collect()) });
    const js = await r.json();
    if (!r.ok) throw new Error(js.error || 'خطا در ذخیره');
    return js;
  }

  $('#alSave').onclick = async () => {
    try { const js = await save();
      msg(`✅ ذخیره شد. ${js.next?.enabled ? 'ارسال بعدی: ' + js.next.next_fa : 'هشدار خاموش است.'}`, true);
    } catch (e) { msg('⚠️ ' + e.message, false); }
  };

  $('#alPreview').onclick = async () => {
    try {
      const r = await fetch('/api/alerts_run', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dry_run: true, market: $('#alMarket').value }) });
      const js = await r.json();
      if (!r.ok) throw new Error(js.error || 'خطا');
      $('#alPreviewBox').textContent = js.message;
      msg(`پیش‌نمایش ساخته شد — ${js.signals} سیگنال. فایل گزارش: ${js.report}`, true);
    } catch (e) { msg('⚠️ ' + e.message, false); }
  };

  $('#alRun').onclick = async () => {
    try {
      await save();
      const r = await fetch('/api/alerts_run', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: $('#alMarket').value }) });
      const js = await r.json();
      if (!r.ok) throw new Error(js.error || 'خطا');
      $('#alPreviewBox').textContent = js.message;
      msg(`ارسال شد — ${js.signals} سیگنال<br>` +
        (js.results || []).map((x) => `${x.ok ? '✅' : '❌'} <b>${x.channel}</b>: ${x.detail}`).join('<br>'),
        (js.results || []).every((x) => x.ok));
      renderAlerts(view);
    } catch (e) { msg('⚠️ ' + e.message, false); }
  };

  $$('[data-test]').forEach((b) => b.onclick = async () => {
    const chn = b.dataset.test;
    try {
      await save();
      const r = await fetch('/api/alerts_test', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: chn }) });
      const js = await r.json();
      const res = (js.results || [])[0] || {};
      msg(`${res.ok ? '✅' : '❌'} <b>${chn}</b>: ${res.detail}`, !!res.ok);
    } catch (e) { msg('⚠️ ' + e.message, false); }
  });
}

/* ======================== GUIDE ======================== */
function renderGuide(view) {
  view.innerHTML = `
  <div class="card">
    <h3>📚 منطق فیلتر — چطور سهم «آماده پرواز» را پیدا می‌کنیم؟</h3>
    <p style="color:#334155;font-size:13.5px">
      سه اندیکاتور شما (RSI، Stoch RSI، MACD) ستون فقرات این فیلتر هستند، اما تنها بودنِ
      «کف بودن» اندیکاتور کافی نیست — بسیاری از سهم‌ها در کف می‌مانند و پایین‌تر می‌روند.
      به همین دلیل چهار لایه دیگر اضافه شده که همان چیزی است که «هوش مصنوعی» این فیلتر را می‌سازد:
    </p>

    <details class="doc" open>
      <summary>۱) لایه تخلیه فروش — سیگنال اصلی شما (وزن ۳۴%)</summary>
      <ul>
        <li><b>RSI(14)</b>: زیر ۳۰ اشباع فروش، زیر ۲۵ کف مطلق.</li>
        <li><b>Stoch RSI</b>: زیر ۲۰ کف، زیر ۱۰ کف مطلق — حساس‌ترین اندیکاتور به چرخه‌های کوتاه.</li>
        <li><b>MACD</b>: فاصله خط MACD از خط سیگنال، نرمال‌شده با ATR (نه با عدد خام) تا در نمادهای مختلف قابل مقایسه باشد.</li>
        <li>وقتی <b>هر سه هم‌زمان</b> در کف باشند، برچسب «🎯 سه‌گانه در کف» می‌خورد و ۶ امتیاز پاداش می‌گیرد.</li>
      </ul>
    </details>

    <details class="doc" open>
      <summary>۲) لایه جریان پول هوشمند (وزن ۲۲%) — «قبل از رشد بفهم»</summary>
      <ul>
        <li><b>Smart Money Flow</b> ترکیبی از: فشار خرید درون‌روزی (CLV وزن‌دار حجم)، شیب OBV،
          Chaikin Oscillator و MFI — خروجی بین ‎-۱۰۰ تا +۱۰۰.</li>
        <li><b>جذب پول (Accumulation)</b>: جریان پول مثبت در حالی که قیمت هنوز حرکت نکرده → معمولاً مرحله قبل از حرکت اصلی.</li>
        <li><b>توزیع (Distribution)</b>: حجم بالا + جریان پول منفی → هشدار خروج؛ ۱۴ امتیاز جریمه و علامت ⚠️.</li>
        <li>نسبت حجم هر کندل به میانگین ۲۰ روزه (Volume Spike) به‌عنوان تایید.</li>
      </ul>
    </details>

    <details class="doc">
      <summary>۳) لایه تایید بازگشت (وزن ۲۰%) — تفاوت «کف» با «شروع حرکت»</summary>
      <ul>
        <li>کراس صعودی هیستوگرام MACD (از منفی به مثبت) — قوی‌ترین تایید.</li>
        <li>برگشت Stoch RSI از کف زیر ۴۰ + RSI در حال افزایش زیر ۴۵.</li>
        <li>بسته شدن قیمت بالای VWAP و بالای قیمت باز شدن.</li>
        <li>بدون این لایه، سیگنال «خرید پله‌ای» می‌شود نه «خرید کامل» — همان قاعده «چاقوی در حال سقوط را نگیر».</li>
      </ul>
    </details>

    <details class="doc">
      <summary>۴) لایه روند، قدرت نسبی و فشردگی نوسان</summary>
      <ul>
        <li>موقعیت قیمت نسبت به EMA20/50/200 و شیب ADX با غلبه خریداران (PDI>NDI).</li>
        <li><b>قدرت نسبی</b> (RS): بازده ۶۰ روزه سهم منهای شاخص — سهمی که بهتر از بازار رفتار می‌کند شانس بیشتری دارد.</li>
        <li><b>فشردگی بولینگر</b>: پهنای باند در کم‌ترین سطح ۱۲۰ روز = انرژی ذخیره‌شده برای حرکت انفجاری.</li>
      </ul>
    </details>

    <details class="doc">
      <summary>۵) رژیم بازار و سابقه آماری الگو — بخش «یادگیری»</summary>
      <ul>
        <li>وضعیت شاخص کل (بالای EMA50/200، بازده ۶۰ روزه، ADX) رژیم را تعیین می‌کند و
          امتیاز نهایی در بازار نزولی با ضریب ۰٫۵۵ تعدیل می‌شود (در بازار صعودی ۱٫۰).</li>
        <li>در تاریخ همان سهم، همه نقاطی که همین «الگوی سه‌گانه» رخ داده پیدا می‌شود و
          بازده ۱۰/۲۰/۴۰ روز بعد آماره می‌شود (نرخ برد، میانگین، بدترین/بهترین).
          این عدد در ستون «برد ۲۰روزه» اسکرینر دیده می‌شود.</li>
        <li>نتیجه: فیلتر برای هر سهم <b>مخصوص خودش</b> کالیبره می‌شود، نه یک قاعده ثابت برای همه.</li>
      </ul>
    </details>

    <details class="doc">
      <summary>۶) فرمول امتیاز نهایی</summary>
      <ul>
        <li><code>امتیاز = ۰٫۳۴×تخلیه + ۰٫۲۲×جریان پول + ۰٫۲۰×تایید بازگشت + ۰٫۱۲×روند + ۰٫۰۷×حجم + ۰٫۰۵×فشردگی</code></li>
        <li>پاداش/جریمه‌ها: جذب پول ‎+۸، سه‌گانه در کف ‎+۶، RSI بالای ۷۸ ‎-۱۸، توزیع ‎-۱۴، جریان منفی با RSI بالا ‎-۱۰.</li>
        <li>سیگنال‌ها: <b>≥۷۲ خرید</b> · <b>۵۵–۷۲ زیر نظر</b> · <b>۳۸–۵۵ نگهداری</b> · <b>RSI بالا + جریان منفی کاهش</b> · بقیه فروش.</li>
        <li>حد ضرر: قیمت منهای ۱٫۲ تا ۲٫۲ برابر ATR (بسته به فاصلهٔ کف ۲۰ روزه) و همیشه دست‌کم ۰٫۵ ATR زیر کف بازهٔ خرید. اهداف: ۲، ۳٫۵ و ۵٫۵ برابر ریسک.</li>
        <li><b>بازهٔ خرید</b> — سیگنال خرید/خرید پله‌ای: از کف ۲۰ روزه (حداکثر ۰٫۸۵ ATR پایین‌تر) تا ۰٫۱۲ ATR بالای قیمت فعلی · زیر نظر/نگهداری: فقط در پولبک ۰٫۶ تا ۲ ATR به سمت حمایت (نزدیک‌ترین کف ۲۰/۶۰/۱۲۰ روزه، باند پایینی بولینگر یا EMA20/50) · فروش/کاهش: «الان نخرید».</li>
        <li><b>بازهٔ فروش</b> — هدف ۱ (۲ برابر ریسک) تا هدف ۲ (۳٫۵ برابر) به‌صورت پله‌ای ۴۰٪/۳۵٪، ۲۵٪ باقی با حد ضرر متحرک تا هدف ۳ · در سیگنال فروش: خروج از قیمت فعلی تا نزدیک‌ترین مقاومت. اگر مقاومت ساختاری قبل از هدف اول باشد، در متن هشدار داده می‌شود.</li>
      </ul>
    </details>

    <details class="doc">
      <summary>۷) منبع داده</summary>
      <ul>
        <li>بورس تهران: TSETMC (tsetmc.com) · بازارهای جهانی: Yahoo Finance.</li>
        <li>با هر بار ورود به برنامه و زدن دکمه «به‌روزرسانی»، داده‌ها تازه می‌شوند (کش ۱۵ دقیقه‌ای).</li>
        <li>اگر شبکه در دسترس نباشد، داده داخلیِ شبیه‌سازی‌شده (با ساختار واقع‌گرایانه چرخه و حجم) استفاده می‌شود
          و برچسب «داده داخلی» نشان داده می‌شود — همه محاسبات دقیقاً روی همان داده اجرا می‌شوند.</li>
      </ul>
    </details>

    <div class="note warn" style="margin-top:12px">
      ⚠️ این ابزار تحلیل کمی و آماری ارائه می‌دهد، نه توصیه خرید و فروش. هیچ سیگنالی تضمین‌شده نیست؛
      همیشه با حد ضرر و حجم کنترل‌شده معامله کنید.
    </div>
  </div>`;
}

/* ======================== boot ======================== */
async function boot() {
  // تب‌ها
  $$('#tabs button').forEach((b) => b.onclick = () => setTab(b.dataset.tab));
  // بازار
  $$('#marketSeg button').forEach((b) => b.onclick = () => {
    S.market = b.dataset.market;
    localStorageSet('market', S.market);
    $$('#marketSeg button').forEach((x) => x.classList.toggle('active', x === b));
    S.scan = null;
    S.symbol = localStorageGet('symbol_' + S.market, '');
    ensureSymbols().then(() => { if (S.tab === 'scanner') loadScan(); else render(); });
    updateHealth();
  });
  // به‌روزرسانی
  $('#refreshBtn').onclick = async () => {
    const btn = $('#refreshBtn');
    btn.disabled = true;
    $('#refreshIco').classList.add('spin');
    toast('در حال به‌روزرسانی داده‌ها از منبع…');
    try {
      const r = await api('/api/refresh', { market: S.market });
      S.scan = null;
      toast(r.live ? `به‌روزرسانی شد — ${r.live} نماد زنده` : 'منبع زنده در دسترس نبود؛ داده داخلی تازه‌سازی شد');
      await loadScan(true);
      updateHealth();
    } catch (e) { toast('خطا: ' + e.message, true); }
    btn.disabled = false;
    $('#refreshIco').classList.remove('spin');
  };
  setupSearch();
  await ensureSymbols().catch(() => {});
  updateHealth();
  // به‌روزرسانی خودکار هنگام ورود
  fetch('/api/refresh_async?market=' + S.market).catch(() => {});
  render();
  setInterval(updateHealth, 45000);
}
boot();
