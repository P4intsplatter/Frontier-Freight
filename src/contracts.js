// contracts.js: pure engine module (no DOM, Date.now(), Math.random()).
import { GAME_MIN_PER_REAL_SEC } from './config.js';

const MAX_AVAILABLE = 6;
const MAX_ACTIVE = 5;
const LOG_CAP = 50;

let TOWNS = [];
let GOODS = [];
let TEMPLATES = [];

const list = (x, key) => {
  if (Array.isArray(x)) return x;
  if (x && Array.isArray(x[key])) return x[key];
  return x ? Object.values(x) : [];
};

export function init(data) {
  TOWNS = list(data.towns, 'towns');
  GOODS = list(data.goods, 'goods');
  TEMPLATES = list(data.contracts, 'contracts');
}

const townById = (id) => TOWNS.find((t) => t.id === id) || null;
const goodById = (id) => GOODS.find((g) => g.id === id) || null;
const townName = (id) => (townById(id) ? townById(id).name : id);

// Real ms for a number of game-days.
function gameDaysToMs(days) {
  return (days * 1440 * 1000) / GAME_MIN_PER_REAL_SEC;
}

function ensure(state) {
  if (!state.contracts) state.contracts = { active: [], available: [] };
  if (!state.contracts.active) state.contracts.active = [];
  if (!state.contracts.available) state.contracts.available = [];
  return state.contracts;
}

function pushLog(state, msg) {
  if (!state.log) state.log = [];
  state.log.push(msg);
  if (state.log.length > LOG_CAP) state.log.splice(0, state.log.length - LOG_CAP);
}

// Cargo may be {goodId: qty} or [{good_id|id|goodId, qty}].
function cargoQty(cargo, goodId) {
  if (!cargo) return 0;
  if (Array.isArray(cargo)) {
    return cargo
      .filter((c) => (c.good_id || c.goodId || c.id) === goodId)
      .reduce((s, c) => s + (c.qty || 0), 0);
  }
  return cargo[goodId] || 0;
}

function takeCargo(cargo, goodId, qty) {
  if (Array.isArray(cargo)) {
    let left = qty;
    for (const c of cargo) {
      if (left <= 0) break;
      if ((c.good_id || c.goodId || c.id) !== goodId) continue;
      const t = Math.min(c.qty || 0, left);
      c.qty -= t;
      left -= t;
    }
    for (let i = cargo.length - 1; i >= 0; i--) if (cargo[i].qty <= 0) cargo.splice(i, 1);
  } else {
    cargo[goodId] = (cargo[goodId] || 0) - qty;
    if (cargo[goodId] <= 0) delete cargo[goodId];
  }
}

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];

function townsWithTag(tag) {
  if (!tag || tag === 'any') return TOWNS;
  return TOWNS.filter((t) => (t.tags || []).includes(tag));
}

function expiredAt(c, now) {
  return c.deadlineMs != null && now > c.deadlineMs;
}

export function refresh(state, now, rng) {
  const cs = ensure(state);

  // Drop expired active contracts.
  cs.active = cs.active.filter((c) => {
    if (expiredAt(c, now)) {
      pushLog(state, `Contract expired: ${c.title}`);
      return false;
    }
    return true;
  });

  const used = new Set([...cs.available, ...cs.active].map((c) => c.tplId));
  const level = state.level || 1;
  let guard = 0;

  while (cs.available.length < MAX_AVAILABLE && guard++ < 60) {
    const pool = TEMPLATES.filter((t) => !used.has(t.id));
    if (!pool.length) break;
    const tpl = pick(pool, rng);

    const fromPool = townsWithTag(tpl.from_tag);
    const fromTown = fromPool.length ? pick(fromPool, rng) : null;
    const toPool = townsWithTag(tpl.to_tag).filter((t) => !fromTown || t.id !== fromTown.id);
    const toTown = toPool.length ? pick(toPool, rng) : null;
    if (!fromTown || !toTown) {
      used.add(tpl.id); // unresolvable template, skip it
      continue;
    }

    const goodId = tpl.good_id || tpl.good;
    const good = goodById(goodId);
    const qty = tpl.qty;
    const base = good && good.base_price != null ? good.base_price : tpl.base_price || 0;
    const reward = Math.max(1, Math.round(base * qty * (tpl.reward_mult || 1)));

    let id = `${tpl.id}_${Math.floor(rng() * 1e6)}`;
    while ([...cs.available, ...cs.active].some((c) => c.id === id)) id += 'x';

    cs.available.push({
      id,
      tplId: tpl.id,
      title: tpl.title || tpl.name || tpl.id,
      goodId,
      qty,
      fromId: fromTown.id,
      toId: toTown.id,
      reward,
      deadlineDays: tpl.deadline_days != null ? tpl.deadline_days : tpl.deadline_game_days != null ? tpl.deadline_game_days : null,
      minLevel: tpl.min_level != null ? tpl.min_level : tpl.unlock_level != null ? tpl.unlock_level : 1,
    });
    used.add(tpl.id);
  }
  void level;
  return cs;
}

export function accept(state, id, now) {
  const cs = ensure(state);
  const i = cs.available.findIndex((c) => c.id === id);
  if (i < 0) return { ok: false, error: 'Contract not available.' };
  const c = cs.available[i];
  if ((state.level || 1) < c.minLevel) return { ok: false, error: `Requires level ${c.minLevel}.` };
  if (cs.active.length >= MAX_ACTIVE) return { ok: false, error: 'Too many active contracts.' };
  cs.available.splice(i, 1);
  cs.active.push({
    ...c,
    acceptedMs: now,
    deadlineMs: c.deadlineDays != null ? now + gameDaysToMs(c.deadlineDays) : null,
  });
  return { ok: true };
}

export function deliver(state, uid, id, now) {
  const cs = ensure(state);
  const i = cs.active.findIndex((c) => c.id === id);
  if (i < 0) return { ok: false, error: 'Contract not active.' };
  const c = cs.active[i];
  if (expiredAt(c, now)) {
    cs.active.splice(i, 1);
    pushLog(state, `Contract expired: ${c.title}`);
    return { ok: false, error: 'Contract expired.' };
  }
  const w = (state.wagons || []).find((x) => x.uid === uid);
  if (!w) return { ok: false, error: 'No such wagon.' };
  if (w.trip || w.location !== c.toId) return { ok: false, error: `Wagon must be in ${townName(c.toId)}.` };
  if (cargoQty(w.cargo, c.goodId) < c.qty) return { ok: false, error: 'Not enough cargo.' };

  takeCargo(w.cargo, c.goodId, c.qty);
  w.cash = Math.max(0, Math.round(Number(w.cash) || 0)) + c.reward;
  cs.active.splice(i, 1);
  pushLog(state, `Delivered ${c.title}: +$${c.reward}`);
  return { ok: true, reward: c.reward };
}

function toView(state, c, now, active) {
  const locked = (state.level || 1) < c.minLevel;
  let canDeliver = false;
  if (active && !expiredAt(c, now)) {
    canDeliver = (state.wagons || []).some(
      (w) => !w.trip && w.location === c.toId && cargoQty(w.cargo, c.goodId) >= c.qty
    );
  }
  return {
    id: c.id,
    title: c.title,
    goodId: c.goodId,
    qty: c.qty,
    fromName: townName(c.fromId),
    toName: townName(c.toId),
    reward: c.reward,
    deadlineMs: active ? c.deadlineMs : null,
    minLevel: c.minLevel,
    locked,
    canDeliver,
  };
}

export function view(state, now) {
  const cs = ensure(state);
  return {
    available: cs.available.map((c) => toView(state, c, now, false)),
    active: cs.active.map((c) => toView(state, c, now, true)),
  };
}
