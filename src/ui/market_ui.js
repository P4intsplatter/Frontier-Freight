import { money, lbs, num, units, dur, pretty, ART } from './fmt.js';

const CATS = ['all', 'food', 'livestock', 'ore', 'lumber', 'textile', 'tool', 'weapon', 'luxury', 'fuel', 'medicine'];
const LOTS = [1, 5, 10, 25];
let root, api, S, N = 0, cat = 'all', lot = 1, note = { text: '', good: true }, last = '', parts = {};

// A line under the town name when it is booming or busting, so the unusual prices make sense.
const MOOD = {
  boom: '<p class="mood boom"><b>Boom town.</b> Money is flowing: prices run high, and producers have plenty on the shelves.</p>',
  bust: '<p class="mood bust"><b>Bust town.</b> Nobody can afford much: prices are low, but the shelves are nearly bare.</p>',
};

export function mount(rootEl, state, a) {
  root = rootEl; api = a; S = state;
  root.innerHTML = `<div class="mk-top"></div>
    <div class="chips" role="group" aria-label="Goods category"></div>
    <div class="chips" role="group" aria-label="Lot size"></div>
    <p class="note" role="status"></p><div class="mk-list"></div>`;
  const [top, cats, lots, nt, list] = root.children;
  parts = { top, cats, lots, nt, list };
  cats.innerHTML = CATS.map(c => `<button class="chip" data-cat="${c}">${pretty(c)}</button>`).join('');
  lots.innerHTML = LOTS.map(n => `<button class="chip" data-lot="${n}">Lot of ${n}</button>`).join('');
  root.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if ('ledger' in b.dataset) { const w = api.activeWagon(); api.openLedger(w && w.location); return; }
    if (b.dataset.cat) cat = b.dataset.cat;
    else if (b.dataset.lot) lot = +b.dataset.lot;
    else if (b.dataset.act) {
      const w = api.activeWagon(), buy = b.dataset.act === 'buy';
      const own = w.cargo[b.dataset.good] || 0, q = buy ? lot : Math.min(lot, own);
      const r = api.trade(w.uid, w.location, b.dataset.good, buy ? q : -q);
      note = r.ok ? { text: `${buy ? 'Bought' : 'Sold'} ${q} for ${money(Math.abs(r.cost))}.`, good: true } : { text: r.error || 'Trade failed.', good: false };
    }
    render();
  };
  render();
}

export function update(state, now) { S = state; N = now; render(); }

function render() {
  if (!root) return;
  parts.cats.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-pressed', b.dataset.cat === cat));
  parts.lots.querySelectorAll('[data-lot]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.lot === lot));
  const w = api.activeWagon();
  let top = '', list = '';
  if (!w) top = '<h2>No wagon</h2><p>Buy a wagon to start trading.</p>';
  else if (w.trip) {
    top = `<h2>On the trail</h2><p>${api.wagonName(w)} reaches ${api.townName(w.trip.to)} in ${dur(w.trip.eta_ms - N)}. Trading opens when it arrives.</p>`;
  } else {
    const cap = api.capacityFor(w.uid), load = api.cargoWeight(w.uid);
    top = `<h2>${api.townName(w.location)}</h2>
      <div class="cap" role="img" aria-label="Load ${lbs(load)} of ${lbs(cap)}"><i style="width:${Math.min(100, load / cap * 100)}%"></i></div>
      <small>Load ${lbs(load)} of ${lbs(cap)}</small>${MOOD[api.townStatus(w.location)] || ''}`;
    const stock = S.towns[w.location].stock;
    list = api.data.goods.filter(g => cat === 'all' || g.category === cat).map(g => {
      const own = w.cargo[g.id] || 0;
      const avail = units(stock[g.id]);
      const hold = S.towns[w.location] && S.towns[w.location].lock && S.towns[w.location].lock[g.id];
      const holdLine = hold && hold.left > 0 ? `<small class="hold">Sell price held for ${num(hold.left)} more</small>` : '';
      const paid = own ? ` <span class="paid">(bought at ${Number(w.cost && w.cost[g.id]) > 0 ? '$' + num(w.cost[g.id]) : '?'})</span>` : '';
      return `<div class="row"><img src="${ART.good(g.id)}" alt="" width="40" height="40" onerror="this.style.visibility='hidden'">
        <div class="nm"><b>${g.name}</b><small>For sale: ${num(avail)}</small><small>On wagon: ${num(own)}${paid}</small>${holdLine}</div>
        <button class="px" data-act="buy" data-good="${g.id}" ${avail ? '' : 'disabled'}><span>Buy</span><b>${money(api.getPrice(w.location, g.id, 'buy'))}</b></button>
        <button class="px" data-act="sell" data-good="${g.id}" ${own ? '' : 'disabled'}><span>Sell</span><b>${money(api.getPrice(w.location, g.id, 'sell'))}</b></button></div>`;
    }).join('') || '<p class="empty">No goods in this category.</p>';
  }
  top += '<button class="btn alt" data-ledger>Open Mercantile Ledger</button>';
  const key = top + list + note.text + note.good;
  if (key === last) return;
  last = key;
  parts.top.innerHTML = top; parts.list.innerHTML = list;
  parts.nt.textContent = note.text; parts.nt.className = 'note ' + (note.good ? 'pos' : 'neg');
}
