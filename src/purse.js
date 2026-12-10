// purse.js: every wagon carries its own money (wagon.cash). Pure engine module.
// What a wagon earns stays on that wagon, and what it buys is paid from it. Money only moves between two wagons
// that are both parked in the same town, by an explicit transfer. This slows down using the profit from one run
// to catch a bargain on the other side of the map.

// Dev switch for balance comparisons: false lets any wagon send money to any other from anywhere, which behaves like
// the single shared pool the game used before wagons had purses. Leave it true.
export const TUNING = { requireTogether: true };

export const cashOf = (w) => Math.max(0, Math.round(Number(w && w.cash) || 0));

/** All the money you have, across every wagon. */
export function totalCash(state) {
  let t = 0;
  for (const w of (state && state.wagons) || []) t += cashOf(w);
  return t;
}

export function earn(w, amount) {
  w.cash = cashOf(w) + Math.max(0, Math.round(Number(amount) || 0));
}

/** Take money from this wagon. False, and nothing changes, if it does not have that much. */
export function spend(w, amount) {
  const a = Math.max(0, Math.round(Number(amount) || 0));
  if (cashOf(w) < a) return false;
  w.cash = cashOf(w) - a;
  return true;
}

const wagonOf = (state, uid) => ((state && state.wagons) || []).find((w) => w && w.uid === uid) || null;
const parked = (w) => Boolean(w && w.location && !w.trip);

/** The other wagons parked in the same town as this one (none if this one is on the road). */
export function partners(state, uid) {
  const w = wagonOf(state, uid);
  if (!parked(w)) return [];
  return state.wagons.filter((x) => x && x.uid !== uid && parked(x) && x.location === w.location);
}

/** Move money from one wagon to another. Both must be parked in the same town. */
export function transfer(state, fromUid, toUid, amount) {
  const from = wagonOf(state, fromUid), to = wagonOf(state, toUid);
  if (!from || !to) return { ok: false, error: "WAGON_NOT_FOUND" };
  if (from === to) return { ok: false, error: "SAME_WAGON" };
  if (TUNING.requireTogether && (!parked(from) || !parked(to) || from.location !== to.location)) return { ok: false, error: "NOT_TOGETHER" };
  const a = Math.round(Number(amount));
  if (!Number.isFinite(a) || a <= 0) return { ok: false, error: "BAD_AMOUNT" };
  if (cashOf(from) < a) return { ok: false, error: "INSUFFICIENT_CASH" };
  from.cash = cashOf(from) - a;
  to.cash = cashOf(to) + a;
  return { ok: true, moved: a };
}
