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
import * as repair from './repair.js';
import * as status from './status.js';
import * as guards from './guards.js';
import * as seen from './seen.js';
import * as ledgerUi from './ui/ledger_ui.js';
import * as splashUi from './ui/splash_ui.js';
import * as mishaps from './mishaps.js';
import * as purse from './purse.js';
import * as fleet from './fleet.js';
import * as transfer from './transfer.js';
import * as settingsUi from './ui/settings_ui.js';
import * as hud from './ui/hud.js';
import * as mapView from './ui/map_view.js';
import * as marketUi from './ui/market_ui.js';
import * as inventoryUi from './ui/inventory_ui.js';
import * as contractsUi from './ui/contracts_ui.js';
import * as skillsUi from './ui/skills_ui.js';
import * as install from './ui/install.js';
import { createAudio } from './ui/audio.js';
import * as combatUi from './ui/combat_ui.js';

const DATA_FILES = ['towns', 'goods', 'economy', 'wagons', 'events', 'contracts', 'skills', 'flavor', 'mishaps'];
const SAVE_KEY = 'ff_save_v1'; // same key as state.js
const BACKUP_KEY = 'ff_save_backup';
const DEVICE_KEY = 'ff_device_id';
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
  INSUFFICIENT_CASH: 'Not enough money on this wagon. A wagon parked in the same town can move money across (Wagons tab).',
  INSUFFICIENT_CARGO: 'Your wagon is not carrying that much.',
  WAGON_ALREADY_IN_TRANSIT: 'This wagon is already on the trail.',
  INVALID_ORIGIN: 'This wagon is not in a town.',
  INVALID_DESTINATION: 'Unknown destination.',
  SAME_TOWN: 'The wagon is already there.',
  WAGON_TOO_DAMAGED: 'This wagon is too damaged to travel. Repair it, or wait while it heals.',
  NOT_IN_TOWN: 'The wagon must be in a town to be repaired.',
  ALREADY_FULL: 'This wagon needs no repairs.',
  NO_SLOTS: 'This wagon has no room for guards.',
  FULL: 'All guard slots are filled.',
};
const friendly = (r) => (r && r.ok === false && ERRORS[r.error] ? { ...r, error: ERRORS[r.error] } : r);

let data, state, rng, hadSave = false;
let activeUid = null;
let combatState = null;
let combatUid = null;
const pendingFights = [];
let lastSave = 0;
let lastContractRefresh = 0;
let appEl, toastEl;
let staleTab = false; // another tab saved this game: stop saving so we do not overwrite it
let pendingImport = null;
let device = '';
const audio = createAudio();
const modules = []; // [{ mod, el }] updated every second

const list = (x, key) => (Array.isArray(x) ? x : x && Array.isArray(x[key]) ? x[key] : x ? Object.values(x) : []);
const now = () => Date.now();
const townById = (id) => data.towns.find((t) => t.id === id) || null;
const goodById = (id) => data.goods.find((g) => g.id === id) || null;
const activeWagonOf = () => wagonByUid(activeUid) || state.wagons[0] || null;
const wagonType = (id) => data.wagons.find((w) => w.id === id) || null;
const wagonByUid = (uid) => state.wagons.find((w) => w.uid === uid) || null;
const pixelOf = (id) => {
  const t = townById(id);
  return t ? toPixel(t.lat, t.lon) : { x: 0, y: 0 };
};
const flavorEvent = (msgId) => (data.flavor && data.flavor.events && data.flavor.events[msgId]) || '';

function skillName(id) {
  const sk = data.skills.find((x) => x.id === id);
  return sk ? sk.name : id;
}

function announce(ups) {
  toast(awards.describe(ups, skillName));
}

function toast(msg, ms = 4500) {
  if (!msg || !toastEl) return;
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.style.opacity = '0'), ms);
}

// ---------- api for UI modules ----------
function buildApi() {
  const api = {
    data: { towns: data.towns, goods: data.goods, wagons: data.wagons },
    toPixel,
    town: townById,
    townName: (id) => (townById(id) ? townById(id).name : id),
    blurb: (id) => (data.flavor && data.flavor.towns && data.flavor.towns[id] ? data.flavor.towns[id].desc : ''),
    townStatus: (id) => status.townStatus(state, id, now()),

    activeWagon: () => activeWagonOf(),
    cycleWagon() {
      if (!state.wagons.length) return;
      const i = state.wagons.findIndex((w) => w.uid === activeUid);
      activeUid = state.wagons[(i + 1) % state.wagons.length].uid;
      updateUi();
    },
    showTab: (id) => hud.showTab(id),
    setActiveWagon(uid) {
      if (wagonByUid(uid)) activeUid = uid;
      updateUi();
    },
    // "Buckboard Wagon", or "Buckboard Wagon #2" once you own several, so two of a kind can be told apart
    wagonName(w) {
      const t = wagonType(w.type_id);
      const base = t ? t.name : w.type_id;
      const i = state.wagons.indexOf(w);
      return state.wagons.length > 1 && i >= 0 ? `${base} #${i + 1}` : base;
    },

    // market and travel (pre-bound to state, like mock.js)
    seenAt: (townId) => seen.get(state, townId),
    openLedger: (townId) => ledgerUi.open(townId),
    getPrice: (townId, goodId, side) => economy.getPrice(state, townId, goodId, side),
    dealStatus: (townId) => economy.dealStatus(state, townId),
    // What a sale would do (tax, bank run) without making it: run it on a copy of the game.
    previewSale(uid, townId, goodId, qty) {
      const r = economy.trade(structuredClone(state), uid, townId, goodId, qty);
      return r.ok ? { ok: true, gross: r.gross, tax: r.tax, bankRun: Boolean(r.bankRun) } : { ok: false };
    },
    trade(uid, townId, goodId, qty) {
      const raw = economy.trade(state, uid, townId, goodId, qty);
      if (raw.ok && qty < 0) {
        announce(awards.forSale(state, -raw.cost));
        audio.play('cash');
        if (raw.bankRun) toast(`The bank has failed under your sales! Rioters loot ${raw.bankRun.units} items from your wagons.`, 9000);
      }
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
      observe(t); // record the departure town's final prices before the wagon leaves
      const r = travel.startTrip(state, uid, toId, t);
      if (r.ok) {
        events.rollEvents(state, uid, t, rng); // fills trip.events; tick() fires them
        mishaps.rollTripMishap(state, uid, t, rng); // at 2k wealth and up, a small chance of losing goods on the way
      }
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

    // Buying a wagon is paid from the active wagon's own money, and the new wagon starts in its town with none of its own.
    buyWagon(typeId) {
      const buyer = activeWagonOf();
      const t = wagonType(typeId);
      const r = fleet.buy(state, buyer && buyer.uid, typeId);
      if (!r.ok) {
        const msg = {
          UNKNOWN_WAGON: 'Unknown wagon.',
          LOCKED: `Unlocks at level ${r.level}.`,
          NOT_IN_TOWN: 'Your active wagon has to be in a town to buy a new one.',
          INSUFFICIENT_CASH: `This wagon only has ${'$' + Math.round(r.have || 0).toLocaleString('en-US')}. Move money to it from another wagon in the same town first.`,
        }[r.error] || 'Purchase failed.';
        return { ok: false, error: msg };
      }
      audio.play('cash');
      updateUi();
      return { ok: true, uid: r.uid, name: t ? t.name : '' };
    },

    // ---- money lives on each wagon ----
    wagonCash: (uid) => purse.cashOf(state.wagons.find((w) => w.uid === uid)),
    totalCash: () => purse.totalCash(state),
    /** Other wagons parked in the same town as this one: [{uid, cash}] */
    moneyPartners: (uid) => purse.partners(state, uid).map((w) => ({ uid: w.uid, cash: purse.cashOf(w) })),
    transferMoney(fromUid, toUid, amount) {
      const r = purse.transfer(state, fromUid, toUid, amount);
      if (r.ok) { audio.play('cash'); updateUi(); return r; }
      return { ok: false, error: { NOT_TOGETHER: 'Both wagons have to be parked in the same town.', INSUFFICIENT_CASH: 'That wagon does not have that much.', BAD_AMOUNT: 'Enter an amount.', SAME_WAGON: 'Pick a different wagon.', WAGON_NOT_FOUND: 'No such wagon.' }[r.error] || 'Transfer failed.' };
    },

    // ---- selling an old wagon ----
    sellQuote: (uid) => fleet.sellQuote(state, uid),
    sellWagon(uid, toUid) {
      const r = fleet.sell(state, uid, toUid);
      if (!r.ok) {
        return { ok: false, error: { LAST_WAGON: 'You cannot sell your last wagon.', NOT_IN_TOWN: 'The wagon has to be parked in a town.', HAS_CARGO: 'Empty the wagon first (sell its goods at the Market).', NO_PARTNER: 'Another of your wagons has to be parked here to receive the money.' }[r.error] || 'Could not sell the wagon.' };
      }
      if (activeUid === uid) activeUid = r.receiver;
      audio.play('cash');
      updateUi();
      return r;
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
          audio.play('cash');
          updateUi();
          return r;
        }
        last = r;
        if (r.error === 'Contract not active.' || r.error === 'Contract expired.') break;
      }
      updateUi();
      return last;
    },

    // wagon condition: quote -> {hp,max,full,inTown,canTravel,cost,healsPerMin}
    repairQuote: (uid) => repair.quote(state, uid),
    repair(uid) {
      const r = friendly(repair.repair(state, uid));
      if (r.ok) {
        audio.play('cash');
        save();
      }
      updateUi();
      return r;
    },

    // guards: quote -> {guards,slots,cost,canHire,reason}
    guardQuote: (uid) => guards.quote(state, uid),
    hireGuard(uid) {
      const r = friendly(guards.hire(state, uid));
      if (r.ok) {
        audio.play('cash');
        save();
      }
      updateUi();
      return r;
    },

    // settings and save transfer
    openSettings: () => settingsUi.open(),
    openLoad: () => settingsUi.open('load'),
    showSplash: () => splashUi.show(),
    hideSplash: () => splashUi.hide(),
    hasSave: () => hadSave,
    summary: () => transfer.summarize(state),
    lastSavedAt: () => Number(state.meta && state.meta.savedAt_ms) || 0,
    saveNow() {
      if (staleTab) return { ok: false, error: 'This game is open in another tab. Reload first.' };
      try {
        if (!stateMod.save(state, { now: now(), deviceId: device })) return { ok: false, error: 'Your browser would not let the game save.' };
      } catch (e) {
        return { ok: false, error: 'The save failed. Try downloading a save file instead.' };
      }
      lastSave = now(); hadSave = true;
      return { ok: true, savedAt_ms: Number(state.meta && state.meta.savedAt_ms) || 0 };
    },
    exportCode: () => transfer.encodeSave(state, { compact: true }),
    exportFile: () => ({ filename: 'frontier-freight-save.json', text: transfer.fileText(state) }),
    async previewImport(text) {
      const r = await transfer.decodeSave(text, { wagonTypes: new Set(data.wagons.map((w) => w.id)) });
      if (!r.ok) return r;
      pendingImport = transfer.prepareImport(r.state, now());
      return {
        ok: true,
        compact: r.compact,
        relation: transfer.compare(state, pendingImport),
        current: transfer.summarize(state),
        incoming: transfer.summarize(pendingImport),
      };
    },
    applyImport() {
      if (!pendingImport) return { ok: false, error: 'Nothing to import.' };
      writeBackup();
      const next = pendingImport;
      pendingImport = null;
      replaceState(next);
      return { ok: true };
    },
    hasBackup: () => readBackup() !== null,
    undoImport() {
      const prev = readBackup();
      if (!prev) return { ok: false, error: 'Nothing to undo.' };
      try {
        localStorage.removeItem(BACKUP_KEY);
      } catch (e) { /* storage unavailable */ }
      replaceState(transfer.prepareImport(stateMod.migrate(prev), now()));
      return { ok: true };
    },
    newGame() {
      writeBackup();
      replaceState(stateMod.newGame(now()));
      return { ok: true };
    },
    storagePersisted: async () => (navigator.storage && navigator.storage.persisted ? navigator.storage.persisted() : null),
    requestPersist: async () => (navigator.storage && navigator.storage.persist ? navigator.storage.persist() : false),

    // Skills tab: player level plus one entry per skill, effect sizes straight from data/skills.json
    skills() {
      const STAT = {
        travel_speed_mult: 'travel speed',
        wagon_speed_mult: 'wagon speed',
        combat_accuracy: 'shooting accuracy',
        price_mult: 'better prices',
      };
      return {
        player: progression.playerProgress(state),
        skills: data.skills.map((def) => {
          const xp = Number(state.skills[def.id]) || 0;
          const p = progression.skillProgress(def.id, xp);
          const per = Math.round((Number(def.effect && def.effect.per_level) || 0) * 1000) / 10;
          const label = STAT[def.effect && def.effect.stat] || (def.effect && def.effect.stat) || '';
          return {
            id: def.id,
            name: def.name,
            level: p.level,
            max: p.max,
            xp,
            into: p.into,
            need: p.need,
            pct: p.pct,
            effect: `+${per}% ${label} per level`,
            now: `+${Math.round(per * p.level * 10) / 10}% now`,
          };
        }),
      };
    },

    // combat_ui calls combatResolve once; it applies the result and clears combat() to null
    combat: () => combatState,
    combatAction(action) {
      const hadAmmo = combatState.ammo > 0;
      const r = combat.playerAction(combatState, action, rng);
      if (r) combatState = r;
      if (action === 'shoot' && hadAmmo) audio.play('gunshot');
      if (action === 'payoff' && combatState.status === 'paid') audio.play('cash');
      return combatState;
    },
    combatResolve() {
      const cs = combatState;
      const res = combat.resolve(state, combatUid, cs);
      const xp = awards.combatXp(cs.status, cs.outlawStrength);
      const ups = awards.forCombat(state, cs.status, cs.outlawStrength);
      combatState = null;
      combatUid = null;
      save();
      if (res.lootCash) audio.play('cash');
      // the result screen shows the XP and any level-ups, so no toast here
      return { ...res, status: cs.status, xp, xpSkill: skillName('marksmanship'), levelUps: awards.describe(ups, skillName) };
    },
  };
  return api;
}

// ---------- tick ----------
function startFight(uid, strength) {
  audio.play('gunshot'); // the ambush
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
      if (ev.type === 'mishap') { // lost goods on the trail (src/mishaps.js)
        const m = mishaps.applyMishap(state, w.uid, ev, rng);
        if (m) toast(m.text, 9000);
        continue;
      }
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
      // Watching the map as your wagon pulls in? Open the market so you can start trading. Not if you are somewhere
      // else in the app, another wagon arrived, or something (title screen, ledger, settings, a fight) is on screen.
      const watched = wagonByUid(activeUid) || state.wagons[0];
      if (watched && w.uid === watched.uid && hud.currentTab() === 'map'
          && !document.querySelector('.splash:not([hidden]), .ledger:not([hidden]), .modal:not([hidden])')) {
        hud.showTab('market');
      }
      const gone = guards.rollDesertion(state, w.uid, trip.to, rng, t);
      if (gone > 0) {
        const town = townById(trip.to);
        toast(`${gone === 1 ? 'A guard' : gone + ' guards'} deserted for the gold fields at ${town ? town.name : trip.to}.`);
      }
    }
  }
}

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : `${now()}${Math.random().toString(36).slice(2)}`).slice(0, 36);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch (e) {
    return '';
  }
}

function save() {
  if (staleTab) return;
  try {
    stateMod.save(state, { now: now(), deviceId: device });
  } catch (e) {
    console.error('save failed', e);
  }
  lastSave = now();
}

function blockStaleTab() {
  if (staleTab) return;
  staleTab = true;
  const m = document.createElement('div');
  m.className = 'modal';
  m.style.zIndex = 60;
  m.innerHTML = '<h3>Game open elsewhere</h3><p>This game was saved from another tab or window. Reload to continue with the latest save, so nothing gets overwritten.</p><button class="btn" type="button">Reload</button>';
  m.querySelector('button').addEventListener('click', () => location.reload());
  appEl.appendChild(m);
}

// ----- save transfer: replace the running game in place (UI modules hold a reference to `state`)
function readBackup() {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function writeBackup() {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(stateMod.migrate(state)));
  } catch (e) {
    console.error('backup failed', e);
  }
}

function replaceState(next) {
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, next);
  combatState = null;
  combatUid = null;
  pendingFights.length = 0;
  rng = mulberry32(state.seed + (state.lastTick_ms || 0));
  activeUid = state.wagons[0] ? state.wagons[0].uid : null;
  contracts.refresh(state, now(), rng);
  lastContractRefresh = now();
  save();
  tick();
}

function updateUi() {
  const t = now();
  for (const m of modules) m.mod.update(state, t);
}

// Last-seen prices (D2): refresh the snapshot of every town that has a wagon in it.
function priceFn(t, g, side) { return economy.getPrice(state, t, g, side); }
function observe(t) {
  seen.observeWagonTowns(state, t, data.goods.map((g) => g.id), priceFn, {
    status: (town) => status.townStatus(state, town, t),
  });
}

function tick() {
  try {
    const t = now();
    repair.heal(state, state.lastTick_ms, t); // needs the previous tick time, so before economy.tick
    economy.tick(state, t, rng); // also sets state.lastTick_ms
    processTrips(t);
    observe(t);
    if (!combatState && pendingFights.length) {
      const p = pendingFights.shift();
      startFight(p.uid, p.strength);
    }
    if (t - lastContractRefresh > CONTRACT_REFRESH_MS) {
      contracts.refresh(state, t, rng);
      lastContractRefresh = t;
    }
    audio.setTraveling(state.wagons.some((w) => w.trip) && !combatState);
    if (!wagonByUid(activeUid) && state.wagons.length) activeUid = state.wagons[0].uid;
    if (t - lastSave > SAVE_EVERY_MS && !document.hidden) save();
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
  for (const k of ['towns', 'goods', 'wagons', 'skills']) data[k] = list(data[k], k);

  stateMod.init(data);
  economy.init(data);
  travel.init(data);
  events.init(data);
  combat.init(data);
  progression.init(data);
  contracts.init(data);
  repair.init(data);
  status.init(data);
  guards.init(data);
  mishaps.init(data);
  fleet.init(data);

  device = deviceId();
  const loaded = stateMod.load();
  hadSave = Boolean(loaded);
  state = loaded || stateMod.newGame(now());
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

  const plan = [
    [hud, appEl], // hud.js builds #tabs and panel switching
    [mapView, panel('map')],
    [marketUi, panel('market')],
    [inventoryUi, panel('wagons')],
    [contractsUi, panel('contracts')],
    [skillsUi, panel('skills')],
    [settingsUi, appEl],
    [ledgerUi, appEl],
    [combatUi, appEl],
    [splashUi, appEl],
  ];
  panel('skills').innerHTML = ''; // drop the placeholder text
  for (const [mod, el] of plan) {
    mod.mount(el, state, api);
    modules.push({ mod, el });
  }
  splashUi.show(); // title screen: Continue, New Game, Load Game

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

  window.addEventListener('storage', (e) => {
    if (e.key === SAVE_KEY && e.newValue !== null) blockStaleTab();
  });
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); // ask the browser not to evict the save
  } catch (e) { /* not supported */ }

  document.addEventListener('visibilitychange', () => (document.hidden ? save() : tick()));
  window.addEventListener('pagehide', save);

  install.mount(document.body);
  audio.mount(document.body);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot().catch((e) => {
  console.error(e);
  const a = document.getElementById('app') || document.body;
  a.textContent = `Could not start the game: ${e.message}`;
});
