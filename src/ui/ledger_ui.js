// Mercantile Ledger: full-screen overlay comparing the prices you have seen in two towns (see src/ledger.js).
// A toggle limits the rows to goods in your wagons, and carried goods show what you paid.
// A circled buy means you have seen that good sell for more elsewhere; a double-underlined sell means you have seen it for less elsewhere.
// Defaults to the two most recently visited towns; two dropdowns choose any pair of visited towns.
// api needs: data.goods, townName(id), openLedger is provided by main.js and calls open() below.
// Art hooks for later: set --ledger-art on :root (see style.css), or restyle the .lg-* classes.
import { build, recentTowns } from '../ledger.js';
import { ago, num, pretty } from './fmt.js';

const CATS = ['all', 'food', 'livestock', 'ore', 'lumber', 'textile', 'tool', 'weapon', 'luxury', 'fuel', 'medicine'];
let el, api, S, N = 0, cat = 'all', onlyHeld = false, hl = null, last = '', pickKey = '';
let sel = null; // null = follow the two most recently visited towns; otherwise [idA, idB] chosen by the player
let parts = {};

export function mount(rootEl, state, a) {
  api = a; S = state;
  el = document.createElement('div');
  el.className = 'ledger'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Mercantile Ledger');
  el.innerHTML = `<div class="lg-book">
    <header class="lg-head"><h2>Mercantile Ledger</h2><button class="lg-close" data-close aria-label="Close ledger">\u00d7</button></header>
    <div class="lg-pick"><label>Town 1 <select data-slot="0"></select></label><label>Town 2 <select data-slot="1"></select></label></div>
    <div class="lg-legend" aria-label="Key to the marks"></div>
    <div class="chips lg-cats" role="group" aria-label="Goods category"></div>
    <p class="lg-note" role="status"></p>
    <div class="lg-scroll" tabindex="0"><table class="lg-table"></table></div></div>`;
  rootEl.appendChild(el);
  parts = { pick: el.querySelectorAll('.lg-pick select'), legend: el.querySelector('.lg-legend'), cats: el.querySelector('.lg-cats'),
            note: el.querySelector('.lg-note'), scroll: el.querySelector('.lg-scroll'), table: el.querySelector('.lg-table') };
  parts.cats.innerHTML = '<button class="chip toggle" data-held>In my wagons</button>' + CATS.map(c => `<button class="chip" data-cat="${c}">${pretty(c)}</button>`).join('');
  parts.legend.innerHTML = `<span><i class="mk ring"></i> good buy</span><span><i class="mk dbl"></i> good sell</span>
    <span><i class="fl boom"></i> boom</span><span><i class="fl bust"></i> bust</span><span><i class="mk stamp">stale</i> old</span>`;
  el.onclick = e => {
    if (e.target.closest('[data-close]') || e.target === el) return close();
    if (e.target.closest('[data-held]')) { onlyHeld = !onlyHeld; last = ''; render(); return; }
    const c = e.target.closest('[data-cat]');
    if (c) { cat = c.dataset.cat; last = ''; render(); return; }
    const g = e.target.closest('.lg-good');
    if (g) { hl = hl === g.dataset.good ? null : g.dataset.good; last = ''; render(); }
  };
  el.onchange = e => {
    const s = e.target.closest('select[data-slot]');
    if (!s) return;
    const slot = Number(s.dataset.slot), pair = shown().slice();
    const old = pair[slot];
    pair[slot] = s.value;
    if (pair[1 - slot] === s.value) pair[1 - slot] = old; // picking the other column's town swaps them
    sel = pair; last = ''; render();
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el.hidden) close(); });
}

// townId: the town the player opened the ledger from (map sheet), shown beside the most recent other town.
export function open(townId) {
  const recent = recentTowns(S, 40);
  sel = null;
  if (townId && recent.includes(townId)) sel = [townId, recent.find(id => id !== townId)].filter(Boolean);
  pickNote = townId && !recent.includes(townId) ? `No entries for ${api.townName(townId)} yet. Visit it to fill in its page.` : '';
  el.hidden = false; last = ''; pickKey = '';
  render();
  el.querySelector('[data-close]').focus();
}
let pickNote = '';

function close() { el.hidden = true; }

export function update(state, now) { S = state; N = now; if (el && !el.hidden) render(); }

const shown = () => (sel && sel.length ? sel : recentTowns(S, 2));

function head(c) {
  const flag = c.st === 'boom' ? '<span class="stat boom"><i class="fl boom"></i>Boom</span>'
    : c.st === 'bust' ? '<span class="stat bust"><i class="fl bust"></i>Bust</span>' : '';
  const t = ago(c.age).replace(' ago', '');
  const age = c.ageClass === 'live' ? '<span class="age">here now</span>'
    : c.ageClass === 'stale' ? `<span class="age"><i class="mk stamp">stale</i> ${t}</span>`
    : c.ageClass === 'aging' ? `<span class="age">~ ${t}</span>`
    : `<span class="age">${t}</span>`;
  return `<th colspan="3" class="lg-town age-${c.ageClass}" data-town="${c.id}"><span class="nm">${c.name}</span>${flag}${age}</th>`;
}

// "bought at": the average price per unit paid for what is in your wagons now ("?" for cargo from before purchases were tracked)
function paidLine(h) {
  return h ? `<small class="paid">bought at: ${h.avg == null ? '?' : '$' + num(h.avg)}</small>` : '';
}

function cell(c, x) {
  const base = `age-${c.ageClass}`;
  if (!x) return `<td class="${base} none">\u2013</td><td class="${base} none">\u2013</td><td class="${base} none">\u2013</td>`;
  const buy = `<span class="v${x.goodBuy ? ' ring' : ''}">${num(x.buy)}</span>${x.goodBuy ? '<span class="sr">good buy: sells for more somewhere you have seen</span>' : ''}`;
  const sell = `<span class="v${x.goodSell ? ' dbl' : ''}">${num(x.sell)}</span>${x.goodSell ? '<span class="sr">good sell: costs less somewhere you have seen</span>' : ''}`;
  return `<td class="buy ${base}">${buy}</td><td class="sell ${base}">${sell}</td><td class="qty ${base}${x.stock ? '' : ' zero'}">${num(x.stock)}</td>`;
}

// the two pickers: rebuilt only when the list of visited towns changes, so an open dropdown is never disturbed
function syncPickers(visited, pair) {
  const names = visited.slice().sort((a, b) => a.name.localeCompare(b.name));
  const key = names.map(v => v.id).join(',');
  parts.pick.forEach((s, i) => {
    if (pickKey !== key) {
      s.innerHTML = names.length ? names.map(v => `<option value="${v.id}">${v.name}</option>`).join('') : '<option value="">(none yet)</option>';
    }
    s.disabled = !names.length || (i === 1 && names.length < 2);
    if (i === 1 && names.length < 2) s.innerHTML = '<option value="">(none yet)</option>';
    else if (pair[i] && s.value !== pair[i]) s.value = pair[i];
  });
  pickKey = key;
}

function render() {
  if (!el || el.hidden) return;
  parts.cats.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cat === cat));
  parts.cats.querySelector('[data-held]').setAttribute('aria-pressed', onlyHeld);
  const pair = shown();
  const { cols, rows, visited, heldCount } = build(S, api.data.goods, api.townName, N, cat, pair, { onlyHeld });
  syncPickers(visited, pair);
  const emptyNote = !visited.length ? 'The ledger is blank. Prices are written in as you reach each town.'
    : onlyHeld && !rows.length ? (heldCount ? 'None of your cargo is in this category.' : 'Your wagons are empty. Buy goods at the Market.')
    : pickNote;
  parts.note.textContent = emptyNote;
  let html = '';
  if (cols.length) {
    // fixed column widths in percent so two towns always fit the screen without sideways scrolling
    const goodsW = cols.length > 1 ? 28 : 40, unit = (100 - goodsW) / cols.length;
    const colgroup = `<colgroup><col style="width:${goodsW}%">${cols.map(() =>
      `<col style="width:${(unit * 0.36).toFixed(2)}%"><col style="width:${(unit * 0.36).toFixed(2)}%"><col style="width:${(unit * 0.28).toFixed(2)}%">`).join('')}</colgroup>`;
    html = `${colgroup}<thead><tr><th class="lg-corner" rowspan="2">Goods</th>${cols.map(head).join('')}</tr>
      <tr>${cols.map(c => `<th class="sub age-${c.ageClass}">Buy $</th><th class="sub age-${c.ageClass}">Sell $</th><th class="sub age-${c.ageClass}">Qty</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr${hl === r.good.id ? ' class="hl"' : ''}><th class="lg-good" data-good="${r.good.id}" scope="row">${r.good.name}${paidLine(r.held)}</th>${cols.map(c => cell(c, r.cells[c.id])).join('')}</tr>`).join('')}</tbody>`;
  }
  if (html !== last) { parts.table.innerHTML = html; last = html; }
}
