import { STARTING_CASH, MARKET_VOLUME, mulberry32 } from "./config.js";
import { sanitize as sanitizeSeen } from "./seen.js";

const STORAGE_KEY = "ff_save_v1";
const CURRENT_VERSION = 1;
const SKILL_IDS = ["trailcraft", "marksmanship", "bargaining", "animal_handling"];

let catalog = {
  towns: [],
  economy: {},
  wagons: [],
  goods: [],
  skills: [],
};

export function init(data) {
  if (!data || typeof data !== "object") return;
  catalog = {
    towns: Array.isArray(data.towns) ? data.towns : [],
    economy: data.economy && typeof data.economy === "object" ? data.economy : {},
    wagons: Array.isArray(data.wagons) ? data.wagons : [],
    goods: Array.isArray(data.goods) ? data.goods : [],
    skills: Array.isArray(data.skills) ? data.skills : [],
  };
}

function buildInitialTowns(townsList, economyMap, rng) {
  const townsState = {};
  for (const town of townsList) {
    if (!town || !town.id) continue;
    const econ = economyMap[town.id] || {};
    const stock = {};
    for (const [goodId, rates] of Object.entries(econ)) {
      const prod = Number(rates?.prod) || 0;
      const cons = Number(rates?.cons) || 0;
      const baseQty = Math.max(5, Math.round((prod + cons) * 2 * MARKET_VOLUME + rng() * 10));
      stock[goodId] = baseQty;
    }
    townsState[town.id] = {
      stock,
      shock: {},
    };
  }
  return townsState;
}

function buildInitialSkills(skillsList) {
  const skills = {};
  if (Array.isArray(skillsList) && skillsList.length > 0) {
    for (const sk of skillsList) {
      if (sk && sk.id) skills[sk.id] = 0;
    }
  }
  for (const id of SKILL_IDS) {
    if (!(id in skills)) skills[id] = 0;
  }
  return skills;
}

function buildStarterWagon(townsList) {
  const startTownId =
    townsList.find((t) => t && t.id === "omaha")?.id ||
    townsList[0]?.id ||
    null;
  const wagonDef =
    [...catalog.wagons].sort(
      (a, b) => (a.unlock_level || 0) - (b.unlock_level || 0)
    )[0] || null;
  return {
    uid: "wagon_1",
    type_id: wagonDef?.id || "buckboard",
    hp: Number(wagonDef?.durability) || 100,
    guards: 0,
    cargo: {},
    location: startTownId,
    trip: null,
  };
}

export function newGame(seed) {
  const numericSeed = Number.isFinite(Number(seed)) ? Number(seed) >>> 0 : 1;
  const rng = mulberry32(numericSeed);
  const towns = buildInitialTowns(catalog.towns, catalog.economy, rng);
  const skills = buildInitialSkills(catalog.skills);
  const wagon = { ...buildStarterWagon(catalog.towns), cash: STARTING_CASH }; // the starting money rides on the first wagon

  return {
    version: CURRENT_VERSION,
    seed: numericSeed,
    level: 1,
    xp: 0,
    skills,
    wagons: [wagon],
    towns,
    contracts: { active: [], available: [] },
    seen: {},
    market_ms: 0,
    lastTick_ms: 0,
    log: [],
  };
}

export function migrate(state) {
  if (!state || typeof state !== "object") {
    return newGame(1);
  }

  const base = newGame(state.seed ?? 1);
  const migratedSkills = { ...base.skills };
  if (state.skills && typeof state.skills === "object") {
    for (const [k, v] of Object.entries(state.skills)) {
      migratedSkills[k] = Number.isFinite(Number(v)) ? Number(v) : 0;
    }
  }

  const migratedWagons = Array.isArray(state.wagons)
    ? state.wagons.map((w, idx) => ({
        uid: w?.uid || `wagon_${idx + 1}`,
        type_id: w?.type_id || "buckboard",
        hp: Number.isFinite(Number(w?.hp)) ? Number(w.hp) : 100,
        guards: Number.isFinite(Number(w?.guards)) ? Number(w.guards) : 0,
        cargo: w?.cargo && typeof w.cargo === "object" ? { ...w.cargo } : {},
        cash: Number.isFinite(Number(w?.cash)) ? Math.max(0, Math.round(Number(w.cash))) : 0,
        ...(w?.spoil && typeof w.spoil === "object" && Object.keys(w.spoil).length
          ? { spoil: Object.fromEntries(Object.entries(w.spoil).filter(([, v]) => Number.isFinite(Number(v)) && Number(v) >= 0).map(([k, v]) => [k, Number(v)])) }
          : {}),
        ...(w?.cost && typeof w.cost === "object"
          ? (() => {
              const c = Object.fromEntries(Object.entries(w.cost).filter(([k, v]) => Number.isFinite(Number(v)) && Number(v) > 0 && Number(w?.cargo?.[k]) > 0).map(([k, v]) => [k, Number(v)]));
              return Object.keys(c).length ? { cost: c } : {};
            })()
          : {}),
        location: w?.location ?? null,
        trip: w?.trip && typeof w.trip === "object" ? { ...w.trip } : null,
      }))
    : base.wagons;

  const migratedTowns = { ...base.towns };
  if (state.towns && typeof state.towns === "object") {
    for (const [townId, tData] of Object.entries(state.towns)) {
      const existingStock = migratedTowns[townId]?.stock || {};
      migratedTowns[townId] = {
        stock:
          tData?.stock && typeof tData.stock === "object"
            ? { ...tData.stock }
            : { ...existingStock },
        shock:
          tData?.shock && typeof tData.shock === "object"
            ? { ...tData.shock }
            : {},
        ...(tData?.lock && typeof tData.lock === "object"
          ? (() => {
              const l = Object.fromEntries(Object.entries(tData.lock)
                .filter(([, v]) => Number(v?.sell) > 0 && Number(v?.left) > 0)
                .map(([k, v]) => [k, { sell: Number(v.sell), left: Math.floor(Number(v.left)) }]));
              return Object.keys(l).length ? { lock: l } : {};
            })()
          : {}),
        ...(Number(tData?.deal?.sold) > 0 ? { deal: { sold: Number(tData.deal.sold) } } : {}),
        ...((tData?.mood?.kind === "boom" || tData?.mood?.kind === "bust") && Number.isFinite(Number(tData.mood.until_ms))
          ? { mood: { kind: tData.mood.kind, until_ms: Number(tData.mood.until_ms) } }
          : {}),
      };
    }
  }

  // Saves from before every wagon had its own purse kept one pool of money in state.cash: it goes on the first wagon.
  if (!migratedWagons.length) migratedWagons.push({ ...base.wagons[0] });
  if (Number.isFinite(Number(state.cash))) {
    const own = Number.isFinite(Number(state.wagons?.[0]?.cash)) ? migratedWagons[0].cash : 0;
    migratedWagons[0].cash = own + Math.max(0, Math.round(Number(state.cash)));
  }

  const contracts =
    state.contracts && typeof state.contracts === "object"
      ? {
          active: Array.isArray(state.contracts.active) ? [...state.contracts.active] : [],
          available: Array.isArray(state.contracts.available)
            ? [...state.contracts.available]
            : [],
        }
      : { active: [], available: [] };

  const meta =
    state.meta && typeof state.meta === "object"
      ? {
          rev: Number.isFinite(Number(state.meta.rev)) ? Math.max(0, Math.floor(Number(state.meta.rev))) : 0,
          savedAt_ms: Number.isFinite(Number(state.meta.savedAt_ms)) ? Number(state.meta.savedAt_ms) : 0,
          deviceId: typeof state.meta.deviceId === "string" ? state.meta.deviceId.slice(0, 64) : "",
        }
      : null;

  return {
    version: CURRENT_VERSION,
    seed: Number.isFinite(Number(state.seed)) ? Number(state.seed) >>> 0 : base.seed,
    level: Number.isFinite(Number(state.level)) ? Number(state.level) : 1,
    xp: Number.isFinite(Number(state.xp)) ? Number(state.xp) : 0,
    skills: migratedSkills,
    wagons: migratedWagons,
    towns: migratedTowns,
    contracts,
    seen: sanitizeSeen(state.seen),
    market_ms: Number.isFinite(Number(state.market_ms)) && Number(state.market_ms) > 0 ? Number(state.market_ms) : 0,
    lastTick_ms: Number.isFinite(Number(state.lastTick_ms))
      ? Number(state.lastTick_ms)
      : 0,
    log: Array.isArray(state.log) ? [...state.log] : [],
    ...(meta ? { meta } : {}),
  };
}

function getStorage() {
  return typeof globalThis !== "undefined" && globalThis.localStorage
    ? globalThis.localStorage
    : null;
}

/**
 * Save to localStorage. With a stamp {now, deviceId} the live state also gets meta
 * {rev, savedAt_ms, deviceId}: used to compare saves from different devices.
 */
export function save(state, stamp) {
  const storage = getStorage();
  if (!storage) return false;
  if (stamp && typeof stamp === "object") {
    const prev = state.meta && typeof state.meta === "object" ? state.meta : {};
    state.meta = {
      rev: (Number(prev.rev) || 0) + 1,
      savedAt_ms: Number(stamp.now) || 0,
      deviceId: String(stamp.deviceId || prev.deviceId || ""),
    };
  }
  const normalized = migrate(state);
  storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return true;
}

export function load() {
  const storage = getStorage();
  if (!storage) return null;
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return migrate(parsed);
  } catch {
    return null;
  }
}