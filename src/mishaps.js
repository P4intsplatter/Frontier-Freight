// mishaps.js: tiered loss on the trail. Pure engine module (no DOM, no clock; randomness comes from the rng passed in).
//   Under TUNING.minWealth nothing is ever lost on the road, so a thin early game is never knocked flat.
//   From there a trip has a small chance of one mishap: one kind of good in the wagon loses a few units to a scene
//   written for that good (a watch falls off, a horse runs away, a drifter takes a gun, a hungry family needs food).
//   At TUNING.bigWealth and above the loss is a percentage of the whole load, so it still stings at any size.
// Wealth is cash plus the cargo in every wagon at base prices. Scenes live in data/mishaps.json.
let TABLE = { goods: {}, catastrophes: [] };
let PRICE = new Map();
let NAME = new Map();

export const TUNING = {
  minWealth: 2000,       // below this, no mishaps
  bigWealth: 100000,     // at or above this, the loss is a percentage of the load
  chance: 0.08,          // chance per trip (rolled when the trip starts)
  lossMin: 0.05,         // one good: it loses this share of its stack at least ...
  lossMax: 0.15,         // ... and this much at most (always at least one unit)
  pctMin: 0.06,          // a fortune: every stack loses this share at least ...
  pctMax: 0.14,          // ... and this much at most
  guardStopsTheft: 0.3,  // each guard has this chance to stop a theft (up to 90%)
  fromFrac: 0.2,         // the mishap happens this far into the trip at the earliest ...
  toFrac: 0.8,           // ... and this far at the latest
};

export function init(data) {
  TABLE = data && data.mishaps && typeof data.mishaps === "object" ? data.mishaps : { goods: {}, catastrophes: [] };
  PRICE = new Map();
  NAME = new Map();
  for (const g of (data && data.goods) || []) {
    if (g && g.id) { PRICE.set(g.id, Number(g.base_price) || 0); NAME.set(g.id, g.name || g.id); }
  }
}

/** Cash plus all cargo at base prices. */
export function wealth(state) {
  let total = 0;
  for (const w of (state && state.wagons) || []) {
    total += Math.max(0, Number(w && w.cash) || 0);
    for (const [id, q] of Object.entries((w && w.cargo) || {})) total += (Number(q) || 0) * (PRICE.get(id) || 0);
  }
  return total;
}

function wagonOf(state, uid) {
  return Array.isArray(state && state.wagons) ? state.wagons.find((w) => w && w.uid === uid) : null;
}

/** When a trip starts: maybe schedule one mishap for part-way along it. Returns the event or null. */
export function rollTripMishap(state, wagonUid, now, rng) {
  const wagon = wagonOf(state, wagonUid);
  const trip = wagon && wagon.trip;
  if (!trip || typeof rng !== "function") return null;
  if (wealth(state) < TUNING.minWealth) return null; // nothing is lost while you are small
  if (rng() >= TUNING.chance) return null;
  const departMs = Number.isFinite(Number(now)) ? Number(now) : Number(trip.depart_ms) || 0;
  const duration = Math.max(1000, (Number(trip.eta_ms) || departMs + 60_000) - departMs);
  const frac = TUNING.fromFrac + rng() * (TUNING.toFrac - TUNING.fromFrac);
  const ev = { id: "trail_mishap", type: "mishap", name: "Trail mishap", fraction: frac, trigger_ms: Math.round(departMs + duration * frac), resolved: false };
  trip.events = Array.isArray(trip.events) ? trip.events : [];
  trip.events.push(ev);
  trip.events.sort((a, b) => a.trigger_ms - b.trigger_ms);
  return ev;
}

const pick = (arr, rng) => arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];

function pushLog(state, text) {
  if (!Array.isArray(state.log)) state.log = [];
  state.log.push(text);
  if (state.log.length > 50) state.log.splice(0, state.log.length - 50);
}

function removeUnits(wagon, goodId, n) {
  const held = Number(wagon.cargo[goodId]) || 0;
  const left = held - n;
  if (left <= 0) { delete wagon.cargo[goodId]; if (wagon.cost) delete wagon.cost[goodId]; }
  else wagon.cargo[goodId] = left;
}

/**
 * The mishap's time has come. Returns { text, lost: {goodId: n}, mode } or null when there is nothing to lose
 * (the wagon is empty, or you are no longer rich enough). Marks the event resolved either way.
 */
export function applyMishap(state, wagonUid, event, rng) {
  if (event) event.resolved = true;
  const wagon = wagonOf(state, wagonUid);
  if (!wagon || !wagon.cargo || typeof rng !== "function") return null;
  const stacks = Object.entries(wagon.cargo).filter(([, q]) => Number(q) > 0);
  if (!stacks.length) return null;
  const rich = wealth(state);
  if (rich < TUNING.minWealth) return null;

  // a fortune: a share of everything
  if (rich >= TUNING.bigWealth) {
    const pct = TUNING.pctMin + rng() * (TUNING.pctMax - TUNING.pctMin);
    const lost = {};
    let units = 0;
    for (const [id, q] of stacks) {
      const n = Math.min(Number(q), Math.round(Number(q) * pct));
      if (n > 0) { lost[id] = n; units += n; }
    }
    if (!units) { // a small load still loses something: one unit of the dearest good
      const [id] = stacks.slice().sort((a, b) => (PRICE.get(b[0]) || 0) - (PRICE.get(a[0]) || 0))[0];
      lost[id] = 1; units = 1;
    }
    for (const [id, n] of Object.entries(lost)) removeUnits(wagon, id, n);
    const scene = TABLE.catastrophes && TABLE.catastrophes.length ? pick(TABLE.catastrophes, rng).text : "Disaster strikes on the trail.";
    const text = `${scene} You lose about ${Math.round(pct * 100)}% of the load (${units} item${units === 1 ? "" : "s"} across ${Object.keys(lost).length} good${Object.keys(lost).length === 1 ? "" : "s"}).`;
    pushLog(state, text);
    return { text, lost, mode: "percent" };
  }

  // one good, a few units
  const [goodId, heldRaw] = pick(stacks, rng);
  const held = Number(heldRaw);
  const entry = TABLE.goods && TABLE.goods[goodId];
  const scenes = entry && Array.isArray(entry.scenarios) && entry.scenarios.length ? entry.scenarios : [{ kind: "accident", text: "Something goes wrong on the rough trail." }];
  const scene = pick(scenes, rng);
  if (scene.kind === "theft" && Number(wagon.guards) > 0) {
    const stop = Math.min(0.9, Number(wagon.guards) * TUNING.guardStopsTheft);
    if (rng() < stop) {
      const text = "Your guard catches a stranger sneaking at the load and runs him off. Nothing is lost.";
      pushLog(state, text);
      return { text, lost: {}, mode: "single", foiled: true };
    }
  }
  const share = TUNING.lossMin + rng() * (TUNING.lossMax - TUNING.lossMin);
  const n = Math.max(1, Math.min(held, Math.ceil(held * share)));
  removeUnits(wagon, goodId, n);
  const noun = entry && Array.isArray(entry.noun) ? (n === 1 ? entry.noun[0] : entry.noun[1]) : (NAME.get(goodId) || goodId);
  const text = `${scene.text} You ${scene.kind === "charity" ? "give away" : "lose"} ${n} ${noun}.`;
  pushLog(state, text);
  return { text, lost: { [goodId]: n }, mode: "single" };
}
