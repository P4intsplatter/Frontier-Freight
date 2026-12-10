// guards.js: pure engine module (no DOM, Date.now(), Math.random()).
// Guards are a one-time hire, limited by the wagon's guard_slots. Each guard adds crew HP and a
// support shot in combat (see combat.js). They may desert when the wagon reaches a boom town.
import { townStatus } from './status.js';

export const GUARD_COST = 100;
export const DESERT_CHANCE = 0.25; // per guard, each time the wagon arrives in a boom town

let WAGONS = [];

export function init(data) {
  WAGONS = Array.isArray(data.wagons) ? data.wagons : Object.values(data.wagons || {});
}

export function slotsFor(wagon) {
  const def = WAGONS.find((d) => d.id === wagon.type_id);
  return Math.max(0, Number(def && def.guard_slots) || 0);
}

const guardsOf = (w) => Math.max(0, Number(w.guards) || 0);

/** {guards, slots, cost, canHire, reason} for the UI; null for an unknown wagon. */
export function quote(state, uid) {
  const w = (state.wagons || []).find((x) => x.uid === uid);
  if (!w) return null;
  const slots = slotsFor(w);
  const guards = guardsOf(w);
  let reason = '';
  if (slots === 0) reason = 'NO_SLOTS';
  else if (!w.location || w.trip) reason = 'NOT_IN_TOWN';
  else if (guards >= slots) reason = 'FULL';
  else if ((Number(w.cash) || 0) < GUARD_COST) reason = 'INSUFFICIENT_CASH';
  return { guards, slots, cost: GUARD_COST, canHire: reason === '', reason };
}

/** Hire one guard. Returns {ok, cost} or {ok:false, error}. */
export function hire(state, uid) {
  const w = (state.wagons || []).find((x) => x.uid === uid);
  if (!w) return { ok: false, error: 'WAGON_NOT_FOUND' };
  const q = quote(state, uid);
  if (!q.canHire) return { ok: false, error: q.reason };
  w.cash = Math.round(Number(w.cash) || 0) - GUARD_COST;
  w.guards = guardsOf(w) + 1;
  return { ok: true, cost: GUARD_COST };
}

/**
 * Call when a wagon arrives in a town. In a boom town each guard may leave for the gold fields.
 * Returns the number of guards who deserted (0 almost everywhere else).
 */
export function rollDesertion(state, uid, townId, rng, now) {
  const w = (state.wagons || []).find((x) => x.uid === uid);
  if (!w || guardsOf(w) === 0) return 0;
  if (townStatus(state, townId, now) !== 'boom') return 0;
  let gone = 0;
  for (let i = 0; i < guardsOf(w); i++) if (rng() < DESERT_CHANCE) gone++;
  if (gone > 0) {
    w.guards = guardsOf(w) - gone;
    if (!Array.isArray(state.log)) state.log = [];
    state.log.push(`${gone} guard${gone > 1 ? 's' : ''} deserted for the gold fields at ${townId}.`);
    if (state.log.length > 50) state.log.splice(0, state.log.length - 50);
  }
  return gone;
}
