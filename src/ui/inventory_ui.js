// Wagons tab: fleet, cargo and wagon shop.
// api needs: activeWagon(), setActiveWagon(uid), wagonName(w), townName(id), capacityFor(uid), cargoWeight(uid),
//            data:{goods,wagons}, buyWagon(typeId) -> {ok, error?}
import { money, lbs, num, dur, pretty, ART } from './fmt.js';

let root, api, S, N = 0, last = '', note = { text: '', good: true };

export function mount(rootEl, state, a) {
  root = rootEl; api = a; S = state;
  root.innerHTML = '<p class="note" role="status"></p><div class="inv"></div>';
  root.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.use) api.setActiveWagon(b.dataset.use);
    else if (b.dataset.shop) {
      const r = api.buyWagon(b.dataset.shop);
      note = r.ok ? { text: 'Wagon purchased.', good: true } : { text: r.error || 'Purchase failed.', good: false };
    }
    render();
  };
  render();
}

export function update(state, now) { S = state; N = now; render(); }

function cargoRows(w) {
  const rows = Object.entries(w.cargo || {}).filter(([, q]) => q > 0).map(([id, q]) => {
    const g = api.data.goods.find(x => x.id === id) || { name: pretty(id), weight: 0 };
    return `<div class="row inv-cargo"><img src="${ART.good(id)}" alt="" width="40" height="40" onerror="this.style.visibility='hidden'">
      <div class="nm"><b>${g.name}</b><small>${num(q)} units, ${lbs(q * g.weight)}</small></div></div>`;
  });
  return rows.join('') || '<p class="empty">Empty. Buy goods at the Market.</p>';
}

function render() {
  if (!root) return;
  const active = api.activeWagon();
  const fleet = S.wagons.map(w => {
    const cap = api.capacityFor(w.uid), load = api.cargoWeight(w.uid), isActive = active && active.uid === w.uid;
    const where = w.trip ? `To ${api.townName(w.trip.to)}, ${dur(w.trip.eta_ms - N)}` : `In ${api.townName(w.location)}`;
    const slots = (api.data.wagons.find(x => x.id === w.type_id) || {}).guard_slots || 0;
    return `<section class="card"><div class="card-h"><h3>${api.wagonName(w)}</h3>
        <button class="btn" data-use="${w.uid}" ${isActive ? 'disabled' : ''}>${isActive ? 'Active' : 'Use'}</button></div>
      <small>${where} | Condition ${num(w.hp)} | Guards ${w.guards}/${slots}</small>
      <div class="cap" role="img" aria-label="Load ${lbs(load)} of ${lbs(cap)}"><i style="width:${Math.min(100, load / cap * 100)}%"></i></div>
      <small>Load ${lbs(load)} of ${lbs(cap)}</small>${cargoRows(w)}</section>`;
  }).join('') || '<p class="empty">You have no wagons.</p>';

  const shop = api.data.wagons.map(t => {
    const locked = S.level < t.unlock_level, poor = S.cash < t.cost;
    return `<div class="row inv-shop"><div class="nm"><b>${t.name}</b>
        <small>${lbs(t.capacity)}, ${t.speed_mph} mph${locked ? `, unlocks at level ${t.unlock_level}` : ''}</small></div>
      <button class="px" data-shop="${t.id}" ${locked || poor ? 'disabled' : ''}><span>Buy</span><b>${money(t.cost)}</b></button></div>`;
  }).join('');

  const html = `${fleet}<h2 class="sec">Wagon shop</h2>${shop}`;
  const key = html + note.text + note.good;
  if (key === last) return;
  last = key;
  root.querySelector('.inv').innerHTML = html;
  const n = root.querySelector('.note'); n.textContent = note.text; n.className = 'note ' + (note.good ? 'pos' : 'neg');
}
