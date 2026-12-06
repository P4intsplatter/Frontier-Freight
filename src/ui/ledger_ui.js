// Mercantile Ledger: full-screen overlay listing every price the player has seen (see src/ledger.js).
// api needs: data.goods, townName(id), openLedger is provided by main.js and calls open() below.
// Art hooks for later: set --ledger-art on :root (see style.css), or restyle the .lg-* classes.
import { build } from '../ledger.js';
import { ago, money, num, pretty } from './fmt.js';

const CATS = ['all', 'food', 'livestock', 'ore', 'lumber', 'textile', 'tool', 'weapon', 'luxury', 'fuel', 'medicine'];
const GOODS_COL = 112; // px, sticky first column
let el, api, S, N = 0, cat = 'all', focus = null, hl = null, last = '', pendingScroll = null;
let parts = {};

export function mount(rootEl, state, a) {
  api = a; S = state;
  el = document.createElement('div');
  el.className = 'ledger'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Mercantile Ledger');
  el.innerHTML = `<div class="lg-book">
    <header class="lg-head"><h2>Mercantile Ledger</h2><button class="lg-close" data-close aria-label="Close ledger">\u00d7</button></header>
    <div class="lg-legend" aria-label="Key to the marks"></div>
    <div class="chips lg-cats" role="group" aria-label="Goods category"></div>
    <p class="lg-note" role="status"></p>
    <div class="lg-scroll" tabindex="0"><table class="lg-table"></table></div></div>`;
  rootEl.appendChild(el);
  parts = { legend: el.querySelector('.lg-legend'), cats: el.querySelector('.lg-cats'), note: el.querySelector('.lg-note'),
            scroll: el.querySelector('.lg-scroll'), table: el.querySelector('.lg-table') };
  parts.cats.innerHTML = CATS.map(c => `<button class="chip" data-cat="${c}">${pretty(c)}</button>`).join('');
  parts.legend.innerHTML = `<span><i class="mk ring"></i> best buy so far</span><span><i class="mk dbl"></i> best sell so far</span>
    <span><i class="fl boom"></i> boom price</span><span><i class="fl bust"></i> bust price</span><span><i class="mk stamp">stale</i> old entry</span>`;
  el.onclick = e => {
    if (e.target.closest('[data-close]') || e.target === el) return close();
    const c = e.target.closest('[data-cat]');
    if (c) { cat = c.dataset.cat; last = ''; render(); return; }
    const g = e.target.closest('.lg-good');
    if (g) { hl = hl === g.dataset.good ? null : g.dataset.good; last = ''; render(); }
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el.hidden) close(); });
}

export function open(townId) {
  focus = townId || null;
  pendingScroll = focus;
  el.hidden = false; last = '';
  render();
  el.querySelector('[data-close]').focus();
}

function close() { el.hidden = true; focus = null; }

export function update(state, now) { S = state; N = now; if (el && !el.hidden) render(); }

function head(c) {
  const flag = c.st === 'boom' ? '<span class="stat boom"><i class="fl boom"></i>Boom</span>'
    : c.st === 'bust' ? '<span class="stat bust"><i class="fl bust"></i>Bust</span>' : '';
  const age = c.ageClass === 'live' ? '<span class="age">here now</span>'
    : c.ageClass === 'stale' ? `<span class="age"><i class="mk stamp">stale</i> ${ago(c.age).replace(' ago', '')}</span>`
    : c.ageClass === 'aging' ? `<span class="age">~ ${ago(c.age).replace(' ago', '')}</span>`
    : `<span class="age">${ago(c.age).replace(' ago', '')}</span>`;
  return `<th colspan="3" class="lg-town age-${c.ageClass}${c.id === focus ? ' focus' : ''}" data-town="${c.id}"><span class="nm">${c.name}</span>${flag}${age}</th>`;
}

function cell(c, x) {
  const base = `age-${c.ageClass}${c.id === focus ? ' focus' : ''}`;
  if (!x) return `<td class="${base} none">\u2013</td><td class="${base} none">\u2013</td><td class="${base} none">\u2013</td>`;
  const fl = x.flag ? `<i class="fl ${x.flag}" title="${x.flag} price"></i><span class="sr">${x.flag} price</span>` : '';
  const buy = `<span class="v${x.bestBuy ? ' ring' : ''}">${money(x.buy)}</span>${x.bestBuy ? '<span class="sr">best buy so far</span>' : ''}`;
  const sell = `<span class="v${x.bestSell ? ' dbl' : ''}">${money(x.sell)}</span>${x.bestSell ? '<span class="sr">best sell so far</span>' : ''}`;
  return `<td class="buy ${base}">${buy}${fl}</td><td class="sell ${base}">${sell}</td><td class="qty ${base}${x.stock ? '' : ' zero'}">${num(x.stock)}</td>`;
}

function render() {
  if (!el || el.hidden) return;
  parts.cats.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cat === cat));
  const { cols, rows } = build(S, api.data.goods, api.townName, N, cat);
  let html;
  if (!cols.length) {
    html = '';
    parts.note.textContent = 'The ledger is blank. Prices are written in as you reach each town.';
  } else {
    parts.note.textContent = focus && !cols.some(c => c.id === focus) ? `No entries for ${api.townName(focus)} yet. Visit it to fill in its page.` : '';
    html = `<thead><tr><th class="lg-corner" rowspan="2">Goods</th>${cols.map(head).join('')}</tr>
      <tr>${cols.map(c => `<th class="sub age-${c.ageClass}">Buy</th><th class="sub age-${c.ageClass}">Sell</th><th class="sub age-${c.ageClass}">Qty</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr${hl === r.good.id ? ' class="hl"' : ''}><th class="lg-good" data-good="${r.good.id}" scope="row">${r.good.name}</th>${cols.map(c => cell(c, r.cells[c.id])).join('')}</tr>`).join('')}</tbody>`;
  }
  if (html !== last) { parts.table.innerHTML = html; last = html; }
  if (pendingScroll) {
    const th = parts.table.querySelector(`th[data-town="${pendingScroll}"]`);
    parts.scroll.scrollLeft = th ? Math.max(0, th.offsetLeft - GOODS_COL) : 0;
    parts.scroll.scrollTop = 0;
    pendingScroll = null;
  }
}
