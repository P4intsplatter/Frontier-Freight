import { GAME_MIN_PER_REAL_SEC } from "./config.js";

const MS_PER_GAME_DAY = (24 * 60 * 1000) / GAME_MIN_PER_REAL_SEC;
const STOCK_DRIFT_K = 0.3; // per game-day pull toward baseline stock (regional trade)

let goodsById = new Map();
let economyByTown = {};
let wagonsById = new Map();

export function init(data) {
  goodsById = new Map();
  economyByTown = {};
  wagonsById = new Map();

  if (!data || typeof data !== "object") return;

  if (Array.isArray(data.goods)) {
    for (const g of data.goods) {
      if (g && g.id) {
        goodsById.set(g.id, { ...g });
      }
    }
  }

  if (data.economy && typeof data.economy === "object") {
    economyByTown = data.economy;
  }

  if (Array.isArray(data.wagons)) {
    for (const w of data.wagons) {
      if (w && w.id) {
        wagonsById.set(w.id, { ...w });
      }
    }
  }
}

function getStockAndDemand(state, townId, goodId) {
  const townState = state?.towns?.[townId];
  const stock = Number.isFinite(Number(townState?.stock?.[goodId]))
    ? Math.max(0, Number(townState.stock[goodId]))
    : 0;
  const rates = economyByTown?.[townId]?.[goodId] || {};
  const prod = Number(rates.prod) || 0;
  const cons = Number(rates.cons) || 0;
  const baselineStock = Math.max(10, (prod + cons) * 4);
  const demandPressure = cons > prod ? 1 + Math.min(0.5, (cons - prod) / Math.max(1, baselineStock)) : 1;
  return { stock, prod, cons, baselineStock, demandPressure };
}

function getActiveShockMult(townState, goodId, now) {
  const shock = townState?.shock?.[goodId];
  if (!shock || typeof shock !== "object") return 1;
  const untilMs = Number(shock.until_ms) || 0;
  if (untilMs > 0 && now >= untilMs) return 1;
  const mult = Number(shock.mult);
  return Number.isFinite(mult) && mult > 0 ? mult : 1;
}

function getBargainingDiscountOrBonus(state) {
  const xp = Number(state?.skills?.bargaining) || 0;
  const level = Math.min(10, Math.floor(xp / 100));
  return level * 0.02;
}

export function getPrice(state, townId, goodId, side = "buy") {
  const good = goodsById.get(goodId);
  if (!good) return 0;

  const basePrice = Math.max(1, Number(good.base_price) || 1);
  const { stock, baselineStock, demandPressure } = getStockAndDemand(state, townId, goodId);

  // Price rises as stock falls relative to baseline stock / demand
  const ratio = baselineStock / Math.max(1, stock + baselineStock * 0.25);
  const clampedRatio = Math.max(0.45, Math.min(2.6, Math.pow(ratio, 0.55)));
  const shockMult = getActiveShockMult(state?.towns?.[townId], goodId, state?.lastTick_ms ?? 0);

  const skillAdj = getBargainingDiscountOrBonus(state);
  const sideMult = side === "sell" ? Math.max(0.4, 0.72 + skillAdj) : Math.max(0.75, 1.0 - skillAdj * 0.5);

  const rawPrice = basePrice * clampedRatio * demandPressure * shockMult * sideMult;
  return Math.max(1, Math.round(rawPrice));
}

function getActiveSpoilMult(state, now) {
  let mult = 1;
  if (Array.isArray(state?.wagons)) {
    for (const w of state.wagons) {
      const evs = w?.trip?.events;
      if (!Array.isArray(evs)) continue;
      for (const ev of evs) {
        if (!ev) continue;
        const startMs = Number(ev.trigger_ms ?? ev.at_ms ?? ev.start_ms ?? w.trip.depart_ms ?? 0);
        const durMin = Number(ev.effects?.duration_min ?? ev.duration_min ?? 0);
        const endMs = durMin > 0 ? startMs + durMin * 60 * 1000 : Number(w.trip.eta_ms ?? now);
        const active = now >= startMs && now <= endMs;
        const spoil = Number(ev.effects?.spoil_mult ?? ev.spoil_mult);
        if (active && Number.isFinite(spoil) && spoil > 0) {
          mult *= spoil;
        }
      }
    }
  }
  return mult;
}

function pruneExpiredShocks(townState, now) {
  if (!townState.shock || typeof townState.shock !== "object") {
    townState.shock = {};
    return;
  }
  for (const [goodId, shock] of Object.entries(townState.shock)) {
    const untilMs = Number(shock?.until_ms) || 0;
    if (untilMs <= now) {
      delete townState.shock[goodId];
    }
  }
}

function maybeTriggerTownShock(townId, townState, now, rng) {
  if (!rng) return;
  const econ = economyByTown[townId];
  if (!econ || typeof econ !== "object") return;
  const goodIds = Object.keys(econ);
  if (goodIds.length === 0) return;

  // ~8% chance per game-day per town to generate a market shock (drought, strike, gold strike, etc.)
  if (rng() >= 0.08) return;

  const goodId = goodIds[Math.floor(rng() * goodIds.length)];
  const good = goodsById.get(goodId);
  const roll = rng();

  let mult = 1.35;
  if (good?.category === "ore" && roll > 0.55) {
    // Gold/ore strike: supply surge lowers price slightly
    mult = 0.7;
    townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + 15;
  } else if (roll < 0.5) {
    // Drought / strike shortage: price spike & stock drop
    mult = 1.45;
    townState.stock[goodId] = Math.max(0, (Number(townState.stock[goodId]) || 0) - 10);
  } else {
    // Surplus / bumper harvest
    mult = 0.75;
    townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + 12;
  }

  townState.shock[goodId] = {
    mult,
    until_ms: now + MS_PER_GAME_DAY * 3,
  };
}

export function tick(state, now, rng) {
  if (!state || typeof state !== "object") return;
  const currentNow = Number.isFinite(Number(now)) ? Number(now) : 0;
  const prevTick = Number.isFinite(Number(state.lastTick_ms)) && Number(state.lastTick_ms) > 0
    ? Number(state.lastTick_ms)
    : currentNow;

  const elapsedMs = Math.max(0, currentNow - prevTick);
  const gameDays = elapsedMs / MS_PER_GAME_DAY;

  if (!state.towns || typeof state.towns !== "object") {
    state.towns = {};
  }

  const spoilMult = getActiveSpoilMult(state, currentNow);

  if (gameDays > 0) {
    for (const [townId, econ] of Object.entries(economyByTown)) {
      if (!state.towns[townId]) {
        state.towns[townId] = { stock: {}, shock: {} };
      }
      const townState = state.towns[townId];
      if (!townState.stock || typeof townState.stock !== "object") {
        townState.stock = {};
      }
      pruneExpiredShocks(townState, currentNow);

      for (const [goodId, rates] of Object.entries(econ || {})) {
        const good = goodsById.get(goodId);
        const prod = Number(rates?.prod) || 0;
        const cons = Number(rates?.cons) || 0;
        const perishRate = Math.max(0, Number(good?.perish) || 0);

        let qty = Number(townState.stock[goodId]) || 0;
        // Bounded stock model: net production plus regional trade pulling stock
        // toward a baseline. Exact solution of dq/dt = (prod-cons) + K*(base-q),
        // so any elapsed time (including offline) stays stable.
        const baseline = Math.max(10, (prod + cons) * 4);
        const cap = Math.max(baseline * 2, prod * 20);
        const qEq = baseline + (prod - cons) / STOCK_DRIFT_K;
        qty = qEq + (qty - qEq) * Math.exp(-STOCK_DRIFT_K * gameDays);
        qty = Math.min(cap, Math.max(0, qty));

        if (perishRate > 0 && qty > 0) {
          const effectivePerish = Math.min(0.95, perishRate * spoilMult * gameDays);
          qty *= 1 - effectivePerish;
        }

        townState.stock[goodId] = Math.max(0, Math.round(qty * 100) / 100);
      }

      maybeTriggerTownShock(townId, townState, currentNow, rng);
    }

    // Perishing on wagon cargo as well
    if (Array.isArray(state.wagons)) {
      for (const wagon of state.wagons) {
        if (!wagon?.cargo || typeof wagon.cargo !== "object") continue;
        for (const [goodId, rawQty] of Object.entries(wagon.cargo)) {
          const qty = Number(rawQty) || 0;
          if (qty <= 0) continue;
          const good = goodsById.get(goodId);
          const perishRate = Math.max(0, Number(good?.perish) || 0);
          if (perishRate > 0) {
            const effectivePerish = Math.min(0.95, perishRate * spoilMult * gameDays);
            const remaining = Math.max(0, Math.floor(qty * (1 - effectivePerish)));
            if (remaining <= 0) {
              delete wagon.cargo[goodId];
            } else {
              wagon.cargo[goodId] = remaining;
            }
          }
        }
      }
    }
  } else {
    for (const townState of Object.values(state.towns)) {
      if (townState && typeof townState === "object") {
        pruneExpiredShocks(townState, currentNow);
      }
    }
  }

  state.lastTick_ms = currentNow;
}

function getWagonCapacity(wagon) {
  const def = wagonsById.get(wagon?.type_id);
  const cap = Number(def?.capacity);
  return Number.isFinite(cap) && cap > 0 ? cap : 500;
}

function getCurrentCargoWeight(wagon) {
  if (!wagon?.cargo || typeof wagon.cargo !== "object") return 0;
  let total = 0;
  for (const [goodId, rawQty] of Object.entries(wagon.cargo)) {
    const qty = Number(rawQty) || 0;
    if (qty <= 0) continue;
    const w = Number(goodsById.get(goodId)?.weight) || 1;
    total += qty * w;
  }
  return total;
}

export function trade(state, wagonUid, townId, goodId, qty) {
  if (!state || typeof state !== "object") {
    return { ok: false, cost: 0, error: "INVALID_STATE" };
  }
  if (!Number.isInteger(qty) || qty === 0) {
    return { ok: false, cost: 0, error: "INVALID_QTY" };
  }

  const good = goodsById.get(goodId);
  if (!good) {
    return { ok: false, cost: 0, error: "UNKNOWN_GOOD" };
  }

  const wagon = Array.isArray(state.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;
  if (!wagon) {
    return { ok: false, cost: 0, error: "WAGON_NOT_FOUND" };
  }
  if (wagon.trip) {
    return { ok: false, cost: 0, error: "WAGON_IN_TRANSIT" };
  }
  if (wagon.location !== townId) {
    return { ok: false, cost: 0, error: "WAGON_WRONG_TOWN" };
  }

  if (!state.towns || !state.towns[townId]) {
    return { ok: false, cost: 0, error: "TOWN_NOT_FOUND" };
  }

  const townState = state.towns[townId];
  if (!townState.stock || typeof townState.stock !== "object") {
    townState.stock = {};
  }
  if (!wagon.cargo || typeof wagon.cargo !== "object") {
    wagon.cargo = {};
  }

  if (qty > 0) {
    // Buying from town into wagon
    const availableStock = Math.floor(Number(townState.stock[goodId]) || 0);
    if (availableStock < qty) {
      return { ok: false, cost: 0, error: "INSUFFICIENT_STOCK" };
    }

    const goodWeight = Number(good.weight) || 1;
    const capacity = getWagonCapacity(wagon);
    const currentWeight = getCurrentCargoWeight(wagon);
    if (currentWeight + qty * goodWeight > capacity) {
      return { ok: false, cost: 0, error: "INSUFFICIENT_CAPACITY" };
    }

    const unitPrice = getPrice(state, townId, goodId, "buy");
    const totalCost = Math.round(unitPrice * qty);
    const cash = Number(state.cash) || 0;
    if (cash < totalCost) {
      return { ok: false, cost: totalCost, error: "INSUFFICIENT_CASH" };
    }

    state.cash = Math.round(cash - totalCost);
    townState.stock[goodId] = Math.max(0, Math.round((Number(townState.stock[goodId]) - qty) * 100) / 100);
    wagon.cargo[goodId] = (Number(wagon.cargo[goodId]) || 0) + qty;

    return { ok: true, cost: totalCost };
  } else {
    // Selling from wagon to town
    const sellQty = Math.abs(qty);
    const heldQty = Number(wagon.cargo[goodId]) || 0;
    if (heldQty < sellQty) {
      return { ok: false, cost: 0, error: "INSUFFICIENT_CARGO" };
    }

    const unitPrice = getPrice(state, townId, goodId, "sell");
    const totalPayout = Math.round(unitPrice * sellQty);

    const remainingCargo = heldQty - sellQty;
    if (remainingCargo <= 0) {
      delete wagon.cargo[goodId];
    } else {
      wagon.cargo[goodId] = remainingCargo;
    }

    townState.stock[goodId] = (Number(townState.stock[goodId]) || 0) + sellQty;
    state.cash = Math.round((Number(state.cash) || 0) + totalPayout);

    return { ok: true, cost: -totalPayout };
  }
}