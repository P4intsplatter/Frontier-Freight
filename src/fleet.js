// fleet.js: buying and selling wagons. Pure engine module.
// A new wagon is paid for from the wagon you buy it with, appears in that wagon's town, and starts with no money
// of its own (move some across to put it to work). Selling needs the wagon empty and parked in a town with another
// of your wagons, because the sale price and whatever money the wagon carried go to that other wagon.
import { cashOf, partners, spend } from "./purse.js";

export const RESALE_FRACTION = 1 / 3; // what an old wagon fetches, against what a new one costs

let TYPES = [];

export function init(data) {
  TYPES = Array.isArray(data && data.wagons) ? data.wagons : Object.values((data && data.wagons) || {});
}

export const typeOf = (id) => TYPES.find((t) => t && t.id === id) || null;
export const resaleValue = (typeId) => Math.round((Number(typeOf(typeId)?.cost) || 0) * RESALE_FRACTION);

const wagonOf = (state, uid) => ((state && state.wagons) || []).find((w) => w && w.uid === uid) || null;
const parked = (w) => Boolean(w && w.location && !w.trip);

/** Buy a wagon with the money on `buyerUid`. Returns { ok, uid } or { ok: false, error }. */
export function buy(state, buyerUid, typeId) {
  const t = typeOf(typeId);
  if (!t) return { ok: false, error: "UNKNOWN_WAGON" };
  if ((state.level || 1) < (t.unlock_level || 1)) return { ok: false, error: "LOCKED", level: t.unlock_level };
  const buyer = wagonOf(state, buyerUid);
  if (!parked(buyer)) return { ok: false, error: "NOT_IN_TOWN" };
  if (cashOf(buyer) < t.cost) return { ok: false, error: "INSUFFICIENT_CASH", have: cashOf(buyer), cost: t.cost };
  const n = state.wagons.reduce((m, w) => Math.max(m, parseInt(String(w.uid).replace(/\D/g, ""), 10) || 0), 0);
  spend(buyer, t.cost);
  const wagon = {
    uid: `w${n + 1}`, type_id: typeId, hp: t.durability != null ? t.durability : 100,
    guards: 0, cargo: {}, cash: 0, location: buyer.location, trip: null,
  };
  state.wagons.push(wagon);
  return { ok: true, uid: wagon.uid };
}

/** Can this wagon be sold, and what for? { ok, value, receivers: [uid...], reason? } */
export function sellQuote(state, uid) {
  const w = wagonOf(state, uid);
  if (!w) return { ok: false, reason: "WAGON_NOT_FOUND", value: 0, receivers: [] };
  const value = resaleValue(w.type_id);
  let reason = "";
  const receivers = partners(state, uid).map((x) => x.uid);
  if (state.wagons.length < 2) reason = "LAST_WAGON";
  else if (!parked(w)) reason = "NOT_IN_TOWN";
  else if (Object.values(w.cargo || {}).some((q) => Number(q) > 0)) reason = "HAS_CARGO";
  else if (!receivers.length) reason = "NO_PARTNER";
  return { ok: reason === "", reason, value, receivers };
}

/**
 * Sell a wagon. The price, and any money still on the wagon, go to `toUid`, which must be another of your wagons
 * parked in the same town. Its guards leave with it.
 */
export function sell(state, uid, toUid) {
  const q = sellQuote(state, uid);
  if (!q.ok) return { ok: false, error: q.reason };
  const w = wagonOf(state, uid);
  const to = wagonOf(state, toUid);
  if (!to || !q.receivers.includes(toUid)) return { ok: false, error: "NO_PARTNER" };
  const carried = cashOf(w);
  to.cash = cashOf(to) + q.value + carried;
  state.wagons.splice(state.wagons.indexOf(w), 1);
  return { ok: true, value: q.value, carried, guardsLeft: Number(w.guards) || 0, receiver: toUid };
}
