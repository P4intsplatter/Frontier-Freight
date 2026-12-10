import { money, dur, ART } from './fmt.js';

const TABS = [['map', 'Map'], ['market', 'Market'], ['wagons', 'Wagons'], ['contracts', 'Contracts'], ['skills', 'Skills']];
let api, el = {}, appRoot = null;

function show(root, id) {
  root.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== id; });
  root.querySelectorAll('[data-tab]').forEach(b => {
    if (b.dataset.tab === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

export function mount(root, state, a) {
  api = a; appRoot = root;
  const hud = root.querySelector('#hud'), tabs = root.querySelector('#tabs');
  hud.innerHTML = `<span class="purse"><b class="cash"></b><small class="tot"></small></span><span class="lvl"></span>
    <button class="wag" data-cycle><b></b><span></span></button>
    <button class="gear" data-settings aria-label="Settings" title="Settings">\u2699</button>`;
  el = { cash: hud.querySelector('.cash'), tot: hud.querySelector('.tot'), lvl: hud.querySelector('.lvl'),
         wag: hud.querySelector('.wag b'), where: hud.querySelector('.wag span') };
  hud.onclick = e => {
    if (e.target.closest('[data-settings]')) api.openSettings();
    else if (e.target.closest('[data-cycle]')) api.cycleWagon();
  };
  tabs.innerHTML = TABS.map(([id, label]) =>
    `<button data-tab="${id}"><img src="${ART.tab(id)}" alt="" width="24" height="24" onerror="this.remove()"><span>${label}</span></button>`).join('');
  tabs.onclick = e => { const b = e.target.closest('[data-tab]'); if (b) show(root, b.dataset.tab); };
  show(root, 'map');
}

export function showTab(id) { if (appRoot) show(appRoot, id); }

/** The tab on screen: 'map', 'market', ... */
export function currentTab() {
  const b = appRoot && appRoot.querySelector('[data-tab][aria-current]');
  return b ? b.dataset.tab : null;
}

export function update(state, now) {
  const w = api.activeWagon();
  el.cash.textContent = money(w ? w.cash : 0); // money rides on each wagon
  const all = api.totalCash();
  el.tot.textContent = state.wagons.length > 1 ? `All wagons ${money(all)}` : '';
  el.lvl.textContent = `Level ${state.level}`;
  el.wag.textContent = w ? api.wagonName(w) : 'No wagon';
  el.where.textContent = !w ? '' : w.trip
    ? `To ${api.townName(w.trip.to)}, ${dur(w.trip.eta_ms - now)}`
    : `In ${api.townName(w.location)}`;
}
