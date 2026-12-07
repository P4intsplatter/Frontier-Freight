// travel.js
import { MILES_PER_PIXEL, GAME_MIN_PER_REAL_SEC, TRAVEL_SPEEDUP, toPixel } from "./config.js";
import { skillBonus } from "./progression.js";
import { releaseLock } from "./economy.js";
import { canTravel } from "./repair.js";

const MS_PER_GAME_MIN = 1000 / GAME_MIN_PER_REAL_SEC;

let townsById = new Map();
let wagonsById = new Map();

export function init(data) {
  townsById = new Map();
  wagonsById = new Map();

  if (!data || typeof data !== "object") return;

  if (Array.isArray(data.towns)) {
    for (const town of data.towns) {
      if (town && town.id) {
        townsById.set(town.id, { ...town });
      }
    }
  }

  if (Array.isArray(data.wagons)) {
    for (const wagon of data.wagons) {
      if (wagon && wagon.id) {
        wagonsById.set(wagon.id, { ...wagon });
      }
    }
  }
}

function getTownPixel(town) {
  if (!town) return { x: 0, y: 0 };
  if (typeof town.x === "number" && typeof town.y === "number") {
    return { x: town.x, y: town.y };
  }
  return toPixel(Number(town.lat) || 0, Number(town.lon) || 0);
}

export function distanceMiles(townA, townB) {
  const a = typeof townA === "string" ? townsById.get(townA) : townA;
  const b = typeof townB === "string" ? townsById.get(townB) : townB;
  if (!a || !b) return 0;

  const pA = getTownPixel(a);
  const pB = getTownPixel(b);
  const dx = pB.x - pA.x;
  const dy = pB.y - pA.y;
  const distPx = Math.hypot(dx, dy);
  return distPx * MILES_PER_PIXEL;
}

export function speedFor(state, wagonUid, terrain) {
  const wagon = Array.isArray(state?.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;
  const wagonDef = wagon ? wagonsById.get(wagon.type_id) : null;

  const baseSpeed = Math.max(1, Number(wagonDef?.speed_mph) || 6);
  const terrainMultMap = wagonDef?.terrain_mult && typeof wagonDef.terrain_mult === "object"
    ? wagonDef.terrain_mult
    : {};
  const terrainMult = terrain && Number.isFinite(Number(terrainMultMap[terrain]))
    ? Math.max(0.1, Number(terrainMultMap[terrain]))
    : 1;

  // Effect sizes come from data/skills.json (trailcraft and animal_handling both raise speed).
  const trailcraftBonus = (1 + skillBonus(state, "trailcraft")) * (1 + skillBonus(state, "animal_handling"));

  let eventSpeedMult = 1;
  const now = Number(state?.lastTick_ms) || 0;
  const trip = wagon?.trip;
  if (trip && Array.isArray(trip.events)) {
    for (const ev of trip.events) {
      if (!ev) continue;
      const startMs = Number(ev.trigger_ms ?? ev.at_ms ?? ev.start_ms ?? trip.depart_ms ?? 0);
      const durMin = Number(ev.effects?.duration_min ?? ev.duration_min ?? 0);
      const endMs = durMin > 0 ? startMs + durMin * MS_PER_GAME_MIN : Number(trip.eta_ms ?? now);
      const active = now === 0 || (now >= startMs && now <= endMs);
      const mult = Number(ev.effects?.speed_mult ?? ev.speed_mult);
      if (active && Number.isFinite(mult) && mult > 0) {
        eventSpeedMult *= mult;
      }
    }
  }

  return Math.max(0.5, baseSpeed * terrainMult * trailcraftBonus * eventSpeedMult);
}

export function startTrip(state, wagonUid, toId, now) {
  if (!state || typeof state !== "object") {
    return { ok: false, etaMs: 0, error: "INVALID_STATE" };
  }

  const currentNow = Number.isFinite(Number(now)) ? Number(now) : 0;
  const wagon = Array.isArray(state.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;
  if (!wagon) {
    return { ok: false, etaMs: 0, error: "WAGON_NOT_FOUND" };
  }
  if (wagon.trip) {
    return { ok: false, etaMs: 0, error: "WAGON_ALREADY_IN_TRANSIT" };
  }

  const fromId = wagon.location;
  if (!fromId || !townsById.has(fromId)) {
    return { ok: false, etaMs: 0, error: "INVALID_ORIGIN" };
  }
  if (!toId || !townsById.has(toId)) {
    return { ok: false, etaMs: 0, error: "INVALID_DESTINATION" };
  }
  if (fromId === toId) {
    return { ok: false, etaMs: 0, error: "SAME_TOWN" };
  }
  if (!canTravel(wagon)) {
    return { ok: false, etaMs: 0, error: "WAGON_TOO_DAMAGED" };
  }

  const destTown = townsById.get(toId);
  const miles = distanceMiles(fromId, toId);
  const mph = speedFor(state, wagonUid, destTown.terrain);

  // Convert travel hours into game-minutes, then into real milliseconds
  const travelGameMinutes = (miles / Math.max(0.5, mph)) * 60;
  const durationMs = Math.max(1000, Math.round((travelGameMinutes * MS_PER_GAME_MIN) / TRAVEL_SPEEDUP));
  const etaMs = currentNow + durationMs;

  wagon.location = null;
  releaseLock(state, fromId); // leaving the town ends its sell-price holds (unless another wagon of yours is still in it)
  wagon.trip = {
    from: fromId,
    to: toId,
    depart_ms: currentNow,
    eta_ms: etaMs,
    events: [],
  };

  return { ok: true, etaMs };
}

export function progress(state, wagonUid, now) {
  const currentNow = Number.isFinite(Number(now)) ? Number(now) : 0;
  const wagon = Array.isArray(state?.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;

  if (!wagon) {
    return { fraction: 0, x: 0, y: 0, arrived: false };
  }

  if (!wagon.trip) {
    const town = wagon.location ? townsById.get(wagon.location) : null;
    const pos = getTownPixel(town);
    return { fraction: 1, x: pos.x, y: pos.y, arrived: Boolean(town) };
  }

  const fromTown = townsById.get(wagon.trip.from);
  const toTown = townsById.get(wagon.trip.to);
  const pFrom = getTownPixel(fromTown);
  const pTo = getTownPixel(toTown);

  const departMs = Number(wagon.trip.depart_ms) || 0;
  const etaMs = Number(wagon.trip.eta_ms) || departMs + 1;
  const totalSpan = Math.max(1, etaMs - departMs);
  const rawFraction = (currentNow - departMs) / totalSpan;
  const fraction = Math.max(0, Math.min(1, rawFraction));
  const arrived = currentNow >= etaMs;

  const x = pFrom.x + (pTo.x - pFrom.x) * fraction;
  const y = pFrom.y + (pTo.y - pFrom.y) * fraction;

  if (arrived) {
    wagon.location = wagon.trip.to;
    wagon.trip = null;
  }

  return { fraction, x, y, arrived };
}