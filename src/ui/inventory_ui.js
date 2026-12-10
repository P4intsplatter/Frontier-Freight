// Wagons tab: fleet, cargo and wagon shop.
// api needs: activeWagon(), setActiveWagon(uid), wagonName(w), townName(id), capacityFor(uid), cargoWeight(uid),
//            data:{goods,wagons}, buyWagon(typeId) -> {ok, error?},
//            repairQuote(uid) -> {hp,max,full,inTown,canTravel,cost,healsPerMin}, repair(uid) -> {ok, cost?, error?},
//            guardQuote(uid) -> {guards,slots,cost,canHire,reason}, hireGuard(uid) -> {ok, cost?, error?},
//            moneyPartners(uid) -> [{uid,cash}], transferMoney(from,to,amount) -> {ok,error?},
//            sellQuote(uid) -> {ok,value,reason,receivers}, sellWagon(uid,toUid) -> {ok,value,carried,receiver,error?}
import { money, lbs, num, dur, pretty, ART } from './fmt.js';

let root, api, S, N = 0, last = '', note = { text: '', good: true }, confirmSell = null, moneyBox = null, dir = 'send', other = null;

export function mount(rootEl, state, a) {
  root = rootEl; api = a; S = state;
  root.innerHTML = '<p class="note" role="status"></p><div class="inv"></div>';
  root.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.sell) { // selling asks twice
      if (confirmSell !== b.dataset.sell) { confirmSell = b.dataset.sell; render(); return; }
      confirmSell = null;
      const q = api.sellQuote(b.dataset.sell);
      const w = S.wagons.find(x => x.uid === b.dataset.sell);
      const active = api.activeWagon();
      const to = q.receivers.includes(active && active.uid) ? active.uid : q.receivers[0];
      const name = w ? api.wagonName(w) : 'Wagon';
      const r = api.sellWagon(b.dataset.sell, to);
      note = r.ok
        ? { text: `Sold the ${name} for ${money(r.value)}.${r.carried ? ` The ${money(r.carried)} it carried went along.` : ''}${r.guardsLeft ? ` Its ${r.guardsLeft} guard${r.guardsLeft === 1 ? '' : 's'} went with it.` : ''}`, good: true }
        : { text: r.error, good: false };
    } else if (b.dataset.moneyfor) { openMoney(b.dataset.moneyfor); return; }
    else if (b.dataset.use) { confirmSell = null; api.setActiveWagon(b.dataset.use); }
    else if (b.dataset.hire) {
      const r = api.hireGuard(b.dataset.hire);
      note = r.ok ? { text: `Guard hired for ${money(r.cost)}.`, good: true } : { text: r.error || 'Could not hire a guard.', good: false };
    } else if (b.dataset.repair) {
      const r = api.repair(b.dataset.repair);
      note = r.ok ? { text: `Repaired for ${money(r.cost)}.`, good: true } : { text: r.error || 'Repair failed.', good: false };
    } else if (b.dataset.shop) {
      const r = api.buyWagon(b.dataset.shop);
      note = r.ok ? { text: 'Wagon purchased.', good: true } : { text: r.error || 'Purchase failed.', good: false };
    }
    render();
  };
  render();
}

export function update(state, now) { S = state; N = now; render(); if (moneyBox) paintMoney(moneyUid); }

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
    const gq = api.guardQuote(w.uid);
    const hire = gq && gq.slots > 0 && gq.guards < gq.slots && !w.trip
      ? `<div class="card-h"><small>Guards may desert in boom towns.</small>
          <button class="px" data-hire="${w.uid}" ${gq.canHire ? '' : 'disabled'}><span>Hire guard</span><b>${money(gq.cost)}</b></button></div>`
      : '';
    const partners = api.moneyPartners(w.uid);
    const move = partners.length
      ? `<div class="card-h"><small>${partners.length === 1 ? 'Another wagon is parked here.' : partners.length + ' other wagons are parked here.'} Money can move between them.</small>
          <button class="px" data-moneyfor="${w.uid}"><span>Move money</span><b>...</b></button></div>`
      : '';
    const sq = S.wagons.length > 1 ? api.sellQuote(w.uid) : null;
    const why = { NOT_IN_TOWN: 'It has to be parked in a town.', HAS_CARGO: 'Empty it first (sell its goods at the Market).', NO_PARTNER: 'Another of your wagons has to be parked here too.' };
    const sell = sq
      ? `<div class="sellrow"><small>${sq.ok ? `Sells for ${money(sq.value)}, a third of its price. Its guards leave with it.` : (why[sq.reason] || '')}</small>
          <button class="px" data-sell="${w.uid}" ${sq.ok ? '' : 'disabled'}><span>${confirmSell === w.uid ? 'Tap to confirm' : 'Sell wagon'}</span><b>${money(sq.value)}</b></button></div>`
      : '';
    const q = api.repairQuote(w.uid);
    const damaged = q && !q.full;
    const fix = damaged && q.inTown
      ? `<div class="card-h"><small>${q.canTravel ? 'Heals about ' + num(q.healsPerMin) + ' HP per minute while parked.' : 'Too damaged to travel. Heals slowly while parked.'}</small>
          <button class="px" data-repair="${w.uid}" ${(w.cash || 0) < q.cost ? 'disabled' : ''}><span>Repair</span><b>${money(q.cost)}</b></button></div>`
      : '';
    return `<section class="card"><div class="card-h"><h3>${api.wagonName(w)}</h3>
        <button class="btn" data-use="${w.uid}" ${isActive ? 'disabled' : ''}>${isActive ? 'Active' : 'Use'}</button></div>
      <small>${where} | Condition ${num(q ? q.hp : w.hp)}/${num(q ? q.max : w.hp)} | Guards ${w.guards}/${slots}</small>
      <div class="cap" role="img" aria-label="Load ${lbs(load)} of ${lbs(cap)}"><i style="width:${Math.min(100, load / cap * 100)}%"></i></div>
      <small>Load ${lbs(load)} of ${lbs(cap)}</small>
      <small class="cash-line">Money on this wagon: <b>${money(w.cash || 0)}</b></small>${move}${hire}${fix}${sell}${cargoRows(w)}</section>`;
  }).join('') || '<p class="empty">You have no wagons.</p>';

  const shop = api.data.wagons.map(t => {
    const buyer = api.activeWagon();
    const locked = S.level < t.unlock_level, poor = !buyer || (buyer.cash || 0) < t.cost || !buyer.location || Boolean(buyer.trip);
    return `<div class="row inv-shop"><div class="nm"><b>${t.name}</b>
        <small>${lbs(t.capacity)}, ${t.speed_mph} mph${locked ? `, unlocks at level ${t.unlock_level}` : ''}</small></div>
      <button class="px" data-shop="${t.id}" ${locked || poor ? 'disabled' : ''}><span>Buy</span><b>${money(t.cost)}</b></button></div>`;
  }).join('');

  const buyerW = api.activeWagon();
  const shopNote = buyerW ? `<p class="cash-line"><small>Bought with the active wagon's money (<b>${money(buyerW.cash || 0)}</b>) while it is parked in a town. A new wagon starts with no money of its own.</small></p>` : '';
  const html = `${fleet}<h2 class="sec">Wagon shop</h2>${shopNote}${shop}`;
  const key = html + note.text + note.good + (confirmSell || '');
  if (key === last) return;
  last = key;
  root.querySelector('.inv').innerHTML = html;
  const n = root.querySelector('.note'); n.textContent = note.text; n.className = 'note ' + (note.good ? 'pos' : 'neg');
}

// ---- move money between wagons parked in the same town ----
// Buttons only, no typing: this tab refreshes every second while a wagon travels, which would wipe a text field.
function closeMoney() { if (moneyBox) { moneyBox.remove(); moneyBox = null; } }

function openMoney(uid) {
  closeMoney();
  moneyUid = uid;
  dir = 'send'; other = null;
  moneyBox = document.createElement('div');
  moneyBox.className = 'modal moneybox';
  moneyBox.setAttribute('role', 'dialog'); moneyBox.setAttribute('aria-label', 'Move money');
  moneyBox.onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.close) { closeMoney(); render(); return; }
    if (b.dataset.dir) dir = b.dataset.dir;
    else if (b.dataset.other) other = b.dataset.other;
    else if (b.dataset.amt) {
      const from = dir === 'send' ? uid : other, to = dir === 'send' ? other : uid;
      const have = api.wagonCash(from);
      const amount = b.dataset.amt === 'all' ? have : b.dataset.amt === 'half' ? Math.floor(have / 2) : +b.dataset.amt;
      const r = api.transferMoney(from, to, amount);
      moneyNote = r.ok ? { text: `Moved ${money(r.moved)}.`, good: true } : { text: r.error, good: false };
    }
    paintMoney(uid);
  };
  moneyNote = { text: '', good: true };
  document.body.appendChild(moneyBox);
  paintMoney(uid);
}
let moneyNote = { text: '', good: true }, moneyUid = null;

function paintMoney(uid) {
  if (!moneyBox) return;
  const me = S.wagons.find(w => w.uid === uid);
  const partners = api.moneyPartners(uid);
  if (!me || !partners.length) { closeMoney(); render(); return; } // the wagons are no longer together
  if (!other || !partners.some(p => p.uid === other)) other = partners[0].uid;
  const their = S.wagons.find(w => w.uid === other);
  const from = dir === 'send' ? uid : other;
  const have = api.wagonCash(from);
  const amts = [100, 500, 1000, 5000].map(a => `<button class="btn alt" data-amt="${a}" ${have >= a ? '' : 'disabled'}>${money(a)}</button>`).join('');
  moneyBox.innerHTML = `<div class="box"><h3>Move money</h3>
    <p><b>${api.wagonName(me)}</b>: ${money(api.wagonCash(uid))}</p>
    ${partners.length > 1 ? `<div class="opts" role="group" aria-label="Other wagon">${partners.map(p => { const pw = S.wagons.find(w => w.uid === p.uid); return `<button class="btn alt" data-other="${p.uid}" aria-pressed="${p.uid === other}">${api.wagonName(pw)} ${money(p.cash)}</button>`; }).join('')}</div>`
      : `<p><b>${api.wagonName(their)}</b>: ${money(api.wagonCash(other))}</p>`}
    <div class="opts" role="group" aria-label="Direction">
      <button class="btn alt" data-dir="send" aria-pressed="${dir === 'send'}">Send to ${partners.length > 1 ? 'it' : 'the other'}</button>
      <button class="btn alt" data-dir="take" aria-pressed="${dir === 'take'}">Take from ${partners.length > 1 ? 'it' : 'the other'}</button></div>
    <p class="sub">${dir === 'send' ? 'From' : 'From the other wagon:'} ${money(have)} available</p>
    <div class="opts">${amts}
      <button class="btn alt" data-amt="half" ${have >= 2 ? '' : 'disabled'}>Half</button>
      <button class="btn" data-amt="all" ${have > 0 ? '' : 'disabled'}>All ${money(have)}</button></div>
    <p class="note ${moneyNote.good ? 'pos' : 'neg'}" role="status">${moneyNote.text}</p>
    <div class="acts"><button class="btn alt" data-close="1">Done</button></div></div>`;
}
