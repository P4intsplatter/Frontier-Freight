// main.js: bootstrap, tick loop, and the UI api object (see SPEC.md "UI api").
import { GAME_MIN_PER_REAL_SEC, toPixel, mulberry32 } from './config.js';
import * as stateMod from './state.js';
import * as economy from './economy.js';
import * as travel from './travel.js';
import * as events from './events.js';
import * as combat from './combat.js';
import * as progression from './progression.js';
import * as contracts from './contracts.js';
import * as hud from './ui/hud.js';
import * as mapView from './ui/map_view.js';
import * as marketUi from './ui/market_ui.js';
import * as inventoryUi from './ui/inventory_ui.js';
import * as contractsUi from './ui/contracts_ui.js';
import * as combatUi from './ui/combat_ui.js';

const DATA_FILES = ['towns', 'goods', 'economy', 'wagons', 'events', 'contracts', 'skills', 'flavor'];
const TABS = [
  { id: 'map', label: 'Map', mod: mapView },
  { id: 'market', label: 'Market', mod: marketUi },
  { id: 'wagons', label: 'Wagons', mod: inventoryUi },
  { id: 'contracts', label: 'Contracts', mod: contractsUi },
  { id: 'skills', label: 'Skills', mod: null }, // filled in if src/ui/skills_ui.js exists
];
const SAVE_EVERY_MS = 5000;
const CONTRACT_REFRESH_MS = 60000;

let data, state, rng;
let activeUid = null;
let activeTab = 'map';
let combatState = null;
let combatUid = null;
const pendingOutlaws = [];
let lastSave = 0;
let lastContractRefresh = 0;
const panels = {};
let hudEl, appEl, toastEl;

const list = (x, key) => (Array.isArray(x) ? x : x && Array.isArray(x[key]) ? x[key] : x ? Object.values(x) : []);
const now = () => Date.now();

// ---------- helpers ----------
const townById = (id) => data.towns.find((t) => t.id === id) || null;
const goodById = (id) => data.goods.find((g) => g.id === id) || null;
const wagonType = (id) => data.wagons.find((w) => w.id === id) || null;
const wagonByUid = (uid) => state.wagons.find((w) => w.uid === uid) || null;

function cargoEntries(cargo) {
  if (!cargo) return [];
  if (Array.isArray(cargo)) return cargo.map((c) => [c.good_id || c.goodId || c.id, c.qty || 0]);
  return Object.entries(cargo);
}

function tripTo(trip) {
  return trip.to || trip.toId || trip.to_id || trip.dest || null;
}

function dist(a, b) {
  let d = travel.distanceMiles(townById(a), townById(b));
  if (!Number.isFinite(d)) d = travel.distanceMiles(a, b);
  return d;
}

function toast(msg) {
  if (!msg || !toastEl) return;
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.style.opacity = '0'), 4000);
}

// ---------- api for UI modules ----------
function buildApi() {
  const api = {
    data: { towns: data.towns, goods: data.goods, wagons: data.wagons },
    toPixel,
    town: (id) => townById(id),
    townName: (id) => (townById(id) ? townById(id).name : id),
    blurb: (id) => (data.flavor && data.flavor.towns && data.flavor.towns[id] ? data.flavor.towns[id].desc : ''),
    townStatus(id) {
      const ts = state.towns[id];
      const s = ts && ts.shock;
      if (!s) return 'normal';
      if (typeof s === 'number') return s > 0.3 ? 'boom' : s < -0.3 ? 'bust' : 'normal';
      const k = s.type || s.kind || s.id || '';
      if (k === 'strike_rich') return 'boom';
      if (k === 'drought' || k === 'strike') return 'bust';
      return 'normal';
    },

    activeWagon() {
      return wagonByUid(activeUid) || state.wagons[0] || null;
    },
    cycleWagon() {
      if (!state.wagons.length) return null;
      const i = state.wagons.findIndex((w) => w.uid === activeUid);
      activeUid = state.wagons[(i + 1) % state.wagons.length].uid;
      refreshUi();
      return api.activeWagon();
    },
    setActiveWagon(uid) {
      if (wagonByUid(uid)) activeUid = uid;
      refreshUi();
    },
    wagonName(w) {
      const t = wagonType(w.type_id);
      const n = state.wagons.indexOf(w) + 1;
      return `${t ? t.name : w.type_id} #${n}`;
    },

    // market / travel
    getPrice: (town, good, side) => economy.getPrice(state, town, good, side),
    trade: (uid, town, good, qty) => economy.trade(state, uid, town, good, qty),
    cargoWeight(uid) {
      const w = wagonByUid(uid);
      if (!w) return 0;
      return cargoEntries(w.cargo).reduce((s, [gid, q]) => {
        const g = goodById(gid);
        return s + q * (g ? (g.weight != null ? g.weight : g.weight_lbs || 0) : 0);
      }, 0);
    },
    capacityFor(uid) {
      const w = wagonByUid(uid);
      const t = w && wagonType(w.type_id);
      return t ? (t.capacity != null ? t.capacity : t.capacity_lbs || 0) : 0;
    },
    // Quote by running startTrip on a throwaway copy of the state, so units stay in travel.js.
    quoteTrip(uid, to, t = now()) {
      const w = wagonByUid(uid);
      if (!w || w.trip || !w.location) return { ok: false, error: 'Wagon is not in a town.' };
      const clone = structuredClone(state);
      const res = travel.startTrip(clone, uid, to, t);
      if (res && res.ok === false) return { ok: false, error: res.error };
      const trip = clone.wagons.find((x) => x.uid === uid).trip;
      if (!trip) return { ok: false, error: 'Cannot travel there.' };
      const etaMs = trip.eta_ms != null ? trip.eta_ms : trip.etaMs != null ? trip.etaMs : trip.eta != null ? trip.eta : trip.arrive_ms;
      return { ok: true, miles: dist(w.location, to), etaMs, durationMs: etaMs - t };
    },
    startTrip(uid, to, t = now()) {
      const res = travel.startTrip(state, uid, to, t);
      refreshUi();
      return res;
    },
    progress: (uid, t = now()) => travel.progress(state, uid, t),

    // wagons
    buyWagon(typeId) {
      const t = wagonType(typeId);
      if (!t) return { ok: false, error: 'Unknown wagon.' };
      const price = t.price != null ? t.price : t.cost || 0;
      if ((state.level || 1) < (t.unlock_level || 1)) return { ok: false, error: `Requires level ${t.unlock_level}.` };
      if (state.cash < price) return { ok: false, error: 'Not enough cash.' };
      const home = state.wagons.find((w) => w.location);
      let n = state.wagons.reduce((m, w) => Math.max(m, parseInt(String(w.uid).replace(/\D/g, ''), 10) || 0), 0);
      state.cash -= price;
      state.wagons.push({
        uid: `w${n + 1}`,
        type_id: typeId,
        hp: t.hp != null ? t.hp : 100,
        guards: 0,
        cargo: {},
        location: home ? home.location : 'omaha',
        trip: null,
      });
      refreshUi();
      return { ok: true };
    },

    // contracts
    contracts: (t = now()) => contracts.view(state, t),
    acceptContract(id) {
      const r = contracts.accept(state, id, now());
      refreshUi();
      return r;
    },
    deliverContract(id) {
      const order = [api.activeWagon(), ...state.wagons].filter(Boolean);
      let last = { ok: false, error: 'No wagon can deliver this.' };
      for (const w of order) {
        const r = contracts.deliver(state, w.uid, id, now());
        if (r.ok) {
          refreshUi();
          return r;
        }
        last = r;
        if (r.error === 'Contract not active.' || r.error === 'Contract expired.') break;
      }
      refreshUi();
      return last;
    },

    // combat
    combat: () => combatState,
    combatAction(action) {
      const r = combat.playerAction(combatState, action, rng);
      if (r) combatState = r;
      combatUi.update(state, now());
      return combatState;
    },
    combatResolve() {
      const res = combat.resolve(state, combatUid, combatState);
      combatState = null;
      combatUid = null;
      stateMod.save(state);
      refreshUi();
      return res;
    },
  };
  return api;
}

// ---------- DOM ----------
function el(tag, props = {}, parent) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  if (parent) parent.appendChild(e);
  return e;
}

function ensure(id, tag, parent) {
  return document.getElementById(id) || el(tag, { id }, parent);
}

function buildShell() {
  appEl = ensure('app', 'div', document.body);
  hudEl = ensure('hud', 'header', appEl);
  const main = ensure('main', 'main', appEl);
  for (const t of TABS) {
    const p = ensure(`panel-${t.id}`, 'section', main);
    p.className = (p.className + ' panel').trim();
    panels[t.id] = p;
  }
  const bar = ensure('tabs', 'nav', appEl);
  bar.innerHTML = '';
  for (const t of TABS) {
    const b = el('button', { className: 'tab', type: 'button' }, bar);
    b.dataset.tab = t.id;
    b.style.minHeight = '44px';
    el('img', { src: `art/tab_${t.id}.svg`, alt: '', width: 24, height: 24 }, b);
    el('span', { textContent: t.label }, b);
    b.addEventListener('click', () => selectTab(t.id));
  }
  toastEl = ensure('toast', 'div', appEl);
  Object.assign(toastEl.style, {
    position: 'fixed', left: '50%', bottom: '72px', transform: 'translateX(-50%)',
    maxWidth: '90%', padding: '8px 14px', background: 'rgba(30,20,10,.92)', color: '#f3e6c8',
    borderRadius: '6px', font: '14px "Alegreya Sans", sans-serif', opacity: '0',
    transition: 'opacity .3s', pointerEvents: 'none', zIndex: 50, textAlign: 'center',
  });
}

function selectTab(id) {
  activeTab = id;
  for (const t of TABS) {
    panels[t.id].hidden = t.id !== id;
  }
  document.querySelectorAll('#tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  refreshUi();
}

function refreshUi() {
  const t = now();
  hud.update(state, t);
  const tab = TABS.find((x) => x.id === activeTab);
  if (tab && tab.mod) tab.mod.update(state, t);
  combatUi.update(state, t);
}

// ---------- tick ----------
function handleEvent(uid, ev) {
  const kind = ev.kind || ev.type || ev.category;
  if (kind === 'outlaw') {
    if (combatState) pendingOutlaws.push({ uid, ev });
    else startOutlaw(uid, ev);
    return;
  }
  events.applyEvent(state, uid, ev);
  const msgId = ev.message_id || ev.id;
  const text = (data.flavor && data.flavor.events && data.flavor.events[msgId]) || ev.name || '';
  toast(text);
}

function startOutlaw(uid, ev) {
  const strength = ev.strength != null ? ev.strength : ev.outlaw_strength != null ? ev.outlaw_strength : 1;
  combatState = combat.startCombat(state, uid, strength, rng);
  combatUid = uid;
  const msgId = ev.message_id || ev.id;
  toast((data.flavor && data.flavor.events && data.flavor.events[msgId]) || 'Outlaws!');
}

function landWagons(t) {
  for (const w of state.wagons) {
    if (!w.trip) continue;
    if (travel.progress(state, w.uid, t) < 1) continue;
    const toId = tripTo(w.trip);
    const evs = [].concat(events.rollEvents(state, w.uid, t, rng) || []);
    w.location = toId;
    w.trip = null;
    for (const ev of evs) handleEvent(w.uid, ev);
  }
}

function tick() {
  try {
    const t = now();
    economy.tick(state, t, rng);
    landWagons(t);
    if (!combatState && pendingOutlaws.length) {
      const p = pendingOutlaws.shift();
      startOutlaw(p.uid, p.ev);
    }
    if (t - lastContractRefresh > CONTRACT_REFRESH_MS) {
      contracts.refresh(state, t, rng);
      lastContractRefresh = t;
    }
    state.lastTick_ms = t;
    if (t - lastSave > SAVE_EVERY_MS) {
      stateMod.save(state);
      lastSave = t;
    }
    if (!wagonByUid(activeUid) && state.wagons.length) activeUid = state.wagons[0].uid;
    refreshUi();
  } catch (e) {
    console.error('tick failed', e);
  }
}

function mapFrame() {
  if (activeTab === 'map' && !document.hidden && state.wagons.some((w) => w.trip)) {
    try {
      mapView.update(state, now());
    } catch (e) {
      console.error(e);
    }
  }
  requestAnimationFrame(mapFrame);
}

// ---------- boot ----------
async function loadData() {
  const out = {};
  await Promise.all(
    DATA_FILES.map(async (n) => {
      const r = await fetch(`data/${n}.json`);
      if (!r.ok) throw new Error(`Failed to load data/${n}.json`);
      out[n] = await r.json();
    })
  );
  return out;
}

async function boot() {
  data = await loadData();

  stateMod.init(data);
  economy.init(data);
  travel.init(data);
  events.init(data);
  combat.init(data);
  progression.init(data);
  contracts.init(data);

  // UI code reads these as arrays.
  data.towns = list(data.towns, 'towns');
  data.goods = list(data.goods, 'goods');
  data.wagons = list(data.wagons, 'wagons');

  state = stateMod.load() || stateMod.newGame(now());
  rng = mulberry32((state.seed + (state.lastTick_ms || 0)) >>> 0);
  activeUid = state.wagons[0] ? state.wagons[0].uid : null;

  try {
    const m = await import('./ui/skills_ui.js');
    TABS.find((t) => t.id === 'skills').mod = m;
  } catch (e) {
    /* skills_ui.js not built yet */
  }

  buildShell();
  const api = buildApi();
  hud.mount(hudEl, state, api);
  for (const t of TABS) if (t.mod) t.mod.mount(panels[t.id], state, api);
  combatUi.mount(appEl, state, api);
  selectTab('map');

  contracts.refresh(state, now(), rng);
  lastContractRefresh = now();
  lastSave = now();

  tick();
  setInterval(tick, 1000);
  requestAnimationFrame(mapFrame);

  const flush = () => {
    try {
      state.lastTick_ms = now();
      stateMod.save(state);
    } catch (e) {
      console.error(e);
    }
  };
  document.addEventListener('visibilitychange', () => (document.hidden ? flush() : tick()));
  window.addEventListener('pagehide', flush);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot().catch((e) => {
  console.error(e);
  const a = document.getElementById('app') || document.body;
  a.textContent = `Could not start the game: ${e.message}`;
});

void GAME_MIN_PER_REAL_SEC;
