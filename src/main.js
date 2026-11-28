// main.js: bootstrap, clock, tick loop, and the `api` the UI modules use (see SPEC.md "UI api").
// hud.js builds the tab bar and switches panels, so main.js only mounts modules and feeds them `now`.
import { toPixel, mulberry32 } from './config.js';
import * as stateMod from './state.js';
import * as economy from './economy.js';
import * as travel from './travel.js';
import * as events from './events.js';
import * as combat from './combat.js';
import * as progression from './progression.js';
import * as contracts from './contracts.js';
import * as awards from './awards.js';
import * as hud from './ui/hud.js';
import * as mapView from './ui/map_view.js';
import * as marketUi from './ui/market_ui.js';
import * as inventoryUi from './ui/inventory_ui.js';
import * as contractsUi from './ui/contracts_ui.js';
import * as combatUi from './ui/combat_ui.js';

const DATA_FILES = ['towns', 'goods', 'economy', 'wagons', 'events', 'contracts', 'skills', 'flavor'];
const SAVE_EVERY_MS = 5000;
const CONTRACT_REFRESH_MS = 60000;

const ERRORS = {
  INVALID_QTY: 'Choose a quantity first.',
  UNKNOWN_GOOD: 'Unknown goods.',
  WAGON_NOT_FOUND: 'No such wagon.',
  WAGON_IN_TRANSIT: 'The wagon must be in a town to trade.',
  WAGON_WRONG_TOWN: 'The wagon must be in this town to trade.',
  TOWN_NOT_FOUND: 'Unknown town.',
  INSUFFICIENT_STOCK: 'The town does not have that much for sale.',
  INSUFFICIENT_CAPACITY: 'The wagon cannot carry that much.',
  INSUFFICIENT_CASH: 'Not enough cash.',
  INSUFFICIENT_CARGO: 'Your wagon is not carrying that much.',
  WAGON_ALREADY_IN_TRANSIT: 'This wagon is already on the trail.',
  INVALID_ORIGIN: 'This wagon is not in a town.',
  INVALID_DESTINATION: 'Unknown destination.',
  SAME_TOWN: 'The wagon is already there.',
};
const friendly = (r) => (r && r.ok === false && ERRORS[r.error] ? { ...r, error: ERRORS[r.error] } : r);

let data, state, rng;
let activeUid = null;
let combatState = null;
let combatUid = null;
const pendingFights = [];
let lastSave = 0;
let lastContractRefresh = 0;
let appEl, toastEl;
const modules = []; // [{ mod, el }] updated every second

const list = (x, key) => (Array.isArray(x) ? x : x && Array.isArray(x[key]) ? x[key] : x ? Object.values(x) : []);
const now = () => Date.now();
const townById = (id) => data.towns.find((t) => t.id === id) || null;
const goodById = (id) => data.goods.find((g) => g.id === id) || null;
const wagonType = (id) => data.wagons.find((w) => w.id === id) || null;
const wagonByUid = (uid) => state.wagons.find((w) => w.uid === uid) || null;
const pixelOf = (id) => {
  const t = townById(id);
  return t ? toPixel(t.lat, t.lon) : { x: 0, y: 0 };
};
const flavorEvent = (msgId) => (data.flavor && data.flavor.events && data.flavor.events[msgId]) || '';

function announce(ups) {
  const skillName = (id) => {
    const sk = data.skills.find((x) => x.id === id);
    return sk ? sk.name : id;
  };
  toast(awards.describe(ups, skillName));
}

function toast(msg) {
  if (!msg || !toastEl) return;
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.style.opacity = '0'), 4500);
}

// ---------- api for UI modules ----------
function buildApi() {
  const api = {
    data: { towns: data.towns, goods: data.goods, wagons: data.wagons },
    toPixel,
    town: townById,
    townName: (id) => (townById(id) ? townById(id).name : id),
    blurb: (id) => (data.flavor && data.flavor.towns && data.flavor.towns[id] ? data.flavor.towns[id].desc : ''),
    townStatus(id) {
      const s = state.towns[id] && state.towns[id].shock;
      if (!s || typeof s !== 'object') return 'normal';
      const k = s.type || s.kind || s.id || '';
      if (k === 'strike_rich') return 'boom';
      if (k === 'drought' || k === 'strike') return 'bust';
      return 'normal';
    },

    activeWagon: () => wagonByUid(activeUid) || state.wagons[0] || null,
    cycleWagon() {
      if (!state.wagons.length) return;
      const i = state.wagons.findIndex((w) => w.uid === activeUid);
      activeUid = state.wagons[(i + 1) % state.wagons.length].uid;
      updateUi();
    },
    setActiveWagon(uid) {
      if (wagonByUid(uid)) activeUid = uid;
      updateUi();
    },
    wagonName(w) {
      const t = wagonType(w.type_id);
      return t ? t.name : w.type_id;
    },

    // market and travel (pre-bound to state, like mock.js)
    getPrice: (townId, goodId, side) => economy.getPrice(state, townId, goodId, side),
    trade(uid, townId, goodId, qty) {
      const raw = economy.trade(state, uid, townId, goodId, qty);
      if (raw.ok && qty < 0) announce(awards.forSale(state, -raw.cost));
      const r = friendly(raw);
      updateUi();
      return r;
    },
    cargoWeight(uid) {
      const w = wagonByUid(uid);
      if (!w || !w.cargo) return 0;
      return Object.entries(w.cargo).reduce((s, [gid, q]) => {
        const g = goodById(gid);
        return s + (Number(q) || 0) * (g ? Number(g.weight) || 0 : 0);
      }, 0);
    },
    capacityFor(uid) {
      const w = wagonByUid(uid);
      const t = w && wagonType(w.type_id);
      return t ? Number(t.capacity) || 0 : 0;
    },
    // Runs startTrip on a throwaway copy so speed and terrain rules stay in travel.js.
    quoteTrip(uid, toId, t = now()) {
      const w = wagonByUid(uid);
      const miles = w && w.location ? travel.distanceMiles(w.location, toId) : 0;
      const r = travel.startTrip(structuredClone(state), uid, toId, t);
      return { distanceMiles: miles, etaMs: r.ok ? r.etaMs : t };
    },
    startTrip(uid, toId, t = now()) {
      const r = travel.startTrip(state, uid, toId, t);
      if (r.ok) events.rollEvents(state, uid, t, rng); // fills trip.events; tick() fires them
      updateUi();
      return friendly(r);
    },
    // Pure: does not land the wagon (tick() does that after firing due events).
    progress(uid, t = now()) {
      const w = wagonByUid(uid);
      if (!w) return { fraction: 0, x: 0, y: 0, arrived: false };
      if (!w.trip) {
        const p = pixelOf(w.location);
        return { fraction: 1, x: p.x, y: p.y, arrived: Boolean(w.location) };
      }
      const a = pixelOf(w.trip.from), b = pixelOf(w.trip.to);
      const span = Math.max(1, w.trip.eta_ms - w.trip.depart_ms);
      const f = Math.max(0, Math.min(1, (t - w.trip.depart_ms) / span));
      return { fraction: f, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, arrived: t >= w.trip.eta_ms };
    },

    buyWagon(typeId) {
      const t = wagonType(typeId);
      if (!t) return { ok: false, error: 'Unknown wagon.' };
      if ((state.level || 1) < (t.unlock_level || 1)) return { ok: false, error: `Unlocks at level ${t.unlock_level}.` };
      if (state.cash < t.cost) return { ok: false, error: 'Not enough cash.' };
      const n = state.wagons.reduce((m, w) => Math.max(m, parseInt(String(w.uid).replace(/\D/g, ''), 10) || 0), 0);
      const home = state.wagons.find((w) => w.location);
      state.cash -= t.cost;
      state.wagons.push({
        uid: `w${n + 1}`,
        type_id: typeId,
        hp: t.durability != null ? t.durability : 100,
        guards: 0,
        cargo: {},
        location: home ? home.location : 'omaha',
        trip: null,
      });
      updateUi();
      return { ok: true };
    },

    contracts: (t = now()) => contracts.view(state, t),
    acceptContract(id) {
      const r = contracts.accept(state, id, now());
      updateUi();
      return r;
    },
    deliverContract(id) {
      const order = [api.activeWagon(), ...state.wagons].filter((w, i, a) => w && a.indexOf(w) === i);
      let last = { ok: false, error: 'No wagon can deliver this.' };
      for (const w of order) {
        const r = contracts.deliver(state, w.uid, id, now());
        if (r.ok) {
          announce(awards.forDelivery(state, r.reward));
          updateUi();
          return r;
        }
        last = r;
        if (r.error === 'Contract not active.' || r.error === 'Contract expired.') break;
      }
      updateUi();
      return last;
    },

    // combat_ui calls combatResolve once; it applies the result and clears combat() to null
    combat: () => combatState,
    combatAction(action) {
      const r = combat.playerAction(combatState, action, rng);
      if (r) combatState = r;
      return combatState;
    },
    combatResolve() {
      const res = combat.resolve(state, combatUid, combatState);
      announce(awards.forCombat(state, combatState.status, combatState.outlawStrength));
      combatState = null;
      combatUid = null;
      save();
      return res;
    },
  };
  return api;
}

// ---------- tick ----------
function startFight(uid, strength) {
  combatState = combat.startCombat(state, uid, strength, rng);
  combatUid = uid;
}

// Fire events whose trigger time has passed, then land wagons whose ETA has passed.
function processTrips(t) {
  for (const w of state.wagons) {
    const trip = w.trip;
    if (!trip) continue;
    for (const ev of trip.events || []) {
      if (ev.resolved || t < ev.trigger_ms) continue;
      const r = events.applyEvent(state, w.uid, ev);
      toast(flavorEvent(ev.message_id) || (r && r.log) || ev.name);
      const pc = trip.pendingCombat;
      if (pc) {
        delete trip.pendingCombat;
        if (combatState) pendingFights.push({ uid: w.uid, strength: pc.outlawStrength });
        else startFight(w.uid, pc.outlawStrength);
      }
    }
    if (t >= trip.eta_ms) {
      w.location = trip.to;
      w.trip = null;
      announce(awards.forArrival(state, travel.distanceMiles(trip.from, trip.to)));
    }
  }
}

function save() {
  try {
    stateMod.save(state);
  } catch (e) {
    console.error('save failed', e);
  }
  lastSave = now();
}

function updateUi() {
  const t = now();
  for (const m of modules) m.mod.update(state, t);
}

function tick() {
  try {
    const t = now();
    economy.tick(state, t, rng); // also sets state.lastTick_ms
    processTrips(t);
    if (!combatState && pendingFights.length) {
      const p = pendingFights.shift();
      startFight(p.uid, p.strength);
    }
    if (t - lastContractRefresh > CONTRACT_REFRESH_MS) {
      contracts.refresh(state, t, rng);
      lastContractRefresh = t;
    }
    if (!wagonByUid(activeUid) && state.wagons.length) activeUid = state.wagons[0].uid;
    if (t - lastSave > SAVE_EVERY_MS) save();
    updateUi();
  } catch (e) {
    console.error('tick failed', e);
  }
}

// ---------- boot ----------
async function loadData() {
  const out = {};
  await Promise.all(
    DATA_FILES.map(async (n) => {
      const r = await fetch(`data/${n}.json`);
      if (!r.ok) throw new Error(`Could not load data/${n}.json`);
      out[n] = await r.json();
    })
  );
  return out;
}

async function boot() {
  data = await loadData();
  for (const k of ['towns', 'goods', 'wagons']) data[k] = list(data[k], k);

  stateMod.init(data);
  economy.init(data);
  travel.init(data);
  events.init(data);
  combat.init(data);
  progression.init(data);
  contracts.init(data);

  state = stateMod.load() || stateMod.newGame(now());
  rng = mulberry32(state.seed + (state.lastTick_ms || 0)); // new sequence after each reload
  activeUid = state.wagons[0] ? state.wagons[0].uid : null;

  appEl = document.getElementById('app');
  toastEl = document.createElement('div');
  toastEl.setAttribute('role', 'status');
  Object.assign(toastEl.style, {
    position: 'fixed', left: '50%', bottom: 'calc(72px + env(safe-area-inset-bottom))', transform: 'translateX(-50%)',
    maxWidth: '90%', padding: '8px 14px', background: 'rgba(30,20,10,.92)', color: '#f3e6c8', borderRadius: '6px',
    font: '15px "Alegreya Sans", sans-serif', opacity: '0', transition: 'opacity .3s', pointerEvents: 'none',
    zIndex: 50, textAlign: 'center',
  });
  document.body.appendChild(toastEl);

  const api = buildApi();
  const panel = (id) => appEl.querySelector(`[data-panel="${id}"]`);
  const optional = await import('./ui/skills_ui.js').catch(() => null);

  const plan = [
    [hud, appEl], // hud.js builds #tabs and panel switching
    [mapView, panel('map')],
    [marketUi, panel('market')],
    [inventoryUi, panel('wagons')],
    [contractsUi, panel('contracts')],
    [combatUi, appEl],
  ];
  if (optional) {
    panel('skills').innerHTML = '';
    plan.push([optional, panel('skills')]);
  }
  for (const [mod, el] of plan) {
    mod.mount(el, state, api);
    modules.push({ mod, el });
  }

  contracts.refresh(state, now(), rng);
  lastContractRefresh = now();
  lastSave = now();

  tick();
  setInterval(tick, 1000);
  (function frame() {
    // map redraws only when dirty or a wagon is moving
    try {
      mapView.update(state, now());
    } catch (e) {
      console.error(e);
    }
    requestAnimationFrame(frame);
  })();

  document.addEventListener('visibilitychange', () => (document.hidden ? save() : tick()));
  window.addEventListener('pagehide', save);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot().catch((e) => {
  console.error(e);
  const a = document.getElementById('app') || document.body;
  a.textContent = `Could not start the game: ${e.message}`;
});
