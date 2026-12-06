import { GAME_MIN_PER_REAL_SEC, TRAVEL_SPEEDUP } from "./config.js";
import { skillLevelFromXp } from "./progression.js";

const MS_PER_GAME_MIN = 1000 / GAME_MIN_PER_REAL_SEC;

let eventsList = [];
let eventsById = new Map();
let townsById = new Map();

export function init(data) {
  eventsList = [];
  eventsById = new Map();
  townsById = new Map();

  if (!data || typeof data !== "object") return;

  if (Array.isArray(data.events)) {
    for (const ev of data.events) {
      if (ev && ev.id) {
        const copy = {
          ...ev,
          terrains: Array.isArray(ev.terrains) ? [...ev.terrains] : [],
          effects: ev.effects && typeof ev.effects === "object" ? { ...ev.effects } : {},
        };
        eventsList.push(copy);
        eventsById.set(copy.id, copy);
      }
    }
  }

  if (Array.isArray(data.towns)) {
    for (const t of data.towns) {
      if (t && t.id) {
        townsById.set(t.id, { ...t });
      }
    }
  }
}

function getTrailcraftLevel(state) {
  const xp = Number(state?.skills?.trailcraft) || 0;
  return skillLevelFromXp("trailcraft", xp);
}

function pickWeightedEvent(candidates, rng) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  let totalWeight = 0;
  for (const c of candidates) {
    const w = Number(c.weight);
    if (Number.isFinite(w) && w > 0) totalWeight += w;
  }
  if (totalWeight <= 0) return null;

  let roll = rng() * totalWeight;
  for (const c of candidates) {
    const w = Number(c.weight);
    if (!Number.isFinite(w) || w <= 0) continue;
    roll -= w;
    if (roll <= 0) return c;
  }
  return candidates[candidates.length - 1];
}

export function rollEvents(state, wagonUid, now, rng) {
  if (!state || typeof state !== "object" || typeof rng !== "function") {
    return [];
  }

  const wagon = Array.isArray(state.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;
  const trip = wagon?.trip;
  if (!trip || typeof trip !== "object") {
    return [];
  }

  const destTown = trip.to ? townsById.get(trip.to) : null;
  const terrain = destTown?.terrain || trip.terrain || null;

  const candidates = eventsList.filter((ev) => {
    if (!Array.isArray(ev.terrains) || ev.terrains.length === 0) return true;
    return terrain ? ev.terrains.includes(terrain) : true;
  });

  if (candidates.length === 0) return [];

  const departMs = Number.isFinite(Number(now))
    ? Number(now)
    : Number(trip.depart_ms) || 0;
  const etaMs = Number(trip.eta_ms) || departMs + 60_000;
  const durationMs = Math.max(1000, etaMs - departMs);

  const trailcraftLvl = getTrailcraftLevel(state);
  const baseEventChance = Math.max(0.10, 0.40 - trailcraftLvl * 0.03);

  const rolled = [];
  if (rng() < baseEventChance) {
    const first = pickWeightedEvent(candidates, rng);
    if (first) {
      const frac = 0.25 + rng() * 0.45;
      const triggerMs = Math.round(departMs + durationMs * frac);
      rolled.push({
        id: first.id,
        type: first.type,
        name: first.name,
        message_id: first.message_id,
        fraction: frac,
        trigger_ms: triggerMs,
        effects: { ...first.effects },
        resolved: false,
      });
    }

    const secondChance = Math.max(0.03, 0.10 - trailcraftLvl * 0.01);
    if (durationMs >= 20_000 / TRAVEL_SPEEDUP && rng() < secondChance) {
      const second = pickWeightedEvent(candidates, rng);
      if (second) {
        const frac = 0.72 + rng() * 0.2;
        const triggerMs = Math.round(departMs + durationMs * frac);
        rolled.push({
          id: second.id,
          type: second.type,
          name: second.name,
          message_id: second.message_id,
          fraction: frac,
          trigger_ms: triggerMs,
          effects: { ...second.effects },
          resolved: false,
        });
      }
    }
  }

  rolled.sort((a, b) => a.trigger_ms - b.trigger_ms);
  trip.events = rolled;
  return rolled;
}

export function applyEvent(state, wagonUid, event) {
  if (!state || typeof state !== "object") {
    return { log: "" };
  }

  const wagon = Array.isArray(state.wagons)
    ? state.wagons.find((w) => w && w.uid === wagonUid)
    : null;

  const evDef = event?.id ? eventsById.get(event.id) : null;
  const effects =
    event?.effects && typeof event.effects === "object"
      ? event.effects
      : evDef?.effects && typeof evDef.effects === "object"
      ? evDef.effects
      : {};

  const eventName = event?.name || evDef?.name || event?.id || "Trail Event";
  const parts = [eventName];

  if (wagon && Number.isFinite(Number(effects.damage)) && Number(effects.damage) > 0) {
    const dmg = Math.round(Number(effects.damage));
    const currentHp = Number.isFinite(Number(wagon.hp)) ? Number(wagon.hp) : 100;
    wagon.hp = Math.max(0, currentHp - dmg);
    parts.push(`wagon took ${dmg} damage (HP: ${wagon.hp})`);
  }

  if (Number.isFinite(Number(effects.outlaw_strength)) && Number(effects.outlaw_strength) > 0) {
    const str = Number(effects.outlaw_strength);
    parts.push(`outlaw threat strength ${str}`);
    if (wagon && wagon.trip && typeof wagon.trip === "object") {
      wagon.trip.pendingCombat = {
        outlawStrength: str,
        eventId: event?.id || evDef?.id || null,
      };
    }
  }

  if (Number.isFinite(Number(effects.speed_mult)) && Number(effects.speed_mult) > 0) {
    const dur = Number(effects.duration_min) || 0;
    parts.push(
      dur > 0
        ? `speed x${Number(effects.speed_mult)} for ${dur}m`
        : `speed x${Number(effects.speed_mult)}`
    );
  }

  if (Number.isFinite(Number(effects.spoil_mult)) && Number(effects.spoil_mult) > 0) {
    parts.push(`spoilage x${Number(effects.spoil_mult)}`);
  }

  if (event && typeof event === "object") {
    event.resolved = true;
    if (!Number.isFinite(Number(event.trigger_ms)) && wagon?.trip) {
      event.trigger_ms = Number(wagon.trip.depart_ms) || 0;
    }
    if (effects.duration_min && !event.end_ms && wagon?.trip) {
      const startMs = Number(event.trigger_ms) || Number(wagon.trip.depart_ms) || 0;
      event.end_ms = startMs + Number(effects.duration_min) * MS_PER_GAME_MIN;
    }
  }

  const logEntry = parts.join(" — ");
  if (!Array.isArray(state.log)) {
    state.log = [];
  }
  state.log.push(logEntry);

  return { log: logEntry };
}
