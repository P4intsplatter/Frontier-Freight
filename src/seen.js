// seen.js: last-seen prices (handoff D2). Pure: no clock, no economy import.
// state.seen = { [townId]: { at_ms, g: { [goodId]: [buy, sell, stock] } } }
// g tuple = [buy, sell, stock, flag] with flag 0 none, 1 boom price, 2 bust price (a market shock on that good).
// st = the town's status when seen: 'normal' | 'boom' | 'bust'. (v1.6 saves have 3-item tuples and no st.)
// A town is snapshotted while one of the player's wagons is in it (and when a wagon leaves),
// so every other town shows what the player saw on their last visit, with its age.

const ST = new Set(["normal", "boom", "bust"]);

export function snapshot(state, townId, now, goodIds, priceFn, opts = {}) {
  if (!state || !townId || !Array.isArray(goodIds) || typeof priceFn !== "function") return null;
  if (!state.seen || typeof state.seen !== "object") state.seen = {};
  const stock = (state.towns && state.towns[townId] && state.towns[townId].stock) || {};
  const g = {};
  for (const id of goodIds) {
    const flag = typeof opts.flag === "function" ? opts.flag(townId, id) : 0;
    g[id] = [priceFn(townId, id, "buy"), priceFn(townId, id, "sell"), Math.max(0, Math.floor(Number(stock[id]) || 0)), flag === 1 || flag === 2 ? flag : 0];
  }
  const st = typeof opts.status === "function" ? opts.status(townId) : "normal";
  state.seen[townId] = { at_ms: Number(now) || 0, st: ST.has(st) ? st : "normal", g };
  return state.seen[townId];
}

/** Snapshot every town that currently has a wagon in it. */
export function observeWagonTowns(state, now, goodIds, priceFn, opts) {
  const done = new Set();
  for (const w of (state && state.wagons) || []) {
    if (!w || w.trip || !w.location || done.has(w.location)) continue;
    done.add(w.location);
    snapshot(state, w.location, now, goodIds, priceFn, opts);
  }
}

export function get(state, townId) {
  const e = state && state.seen && state.seen[townId];
  return e && e.g ? e : null;
}

/** Milliseconds since the town was last seen, or null if never. */
export function ageMs(state, townId, now) {
  const e = get(state, townId);
  return e ? Math.max(0, (Number(now) || 0) - e.at_ms) : null;
}

/** Drop malformed entries from a loaded save; keeps the rest. */
export function sanitize(seen) {
  const out = {};
  if (!seen || typeof seen !== "object") return out;
  for (const [townId, e] of Object.entries(seen)) {
    if (!e || typeof e !== "object" || !Number.isFinite(Number(e.at_ms)) || !e.g || typeof e.g !== "object") continue;
    const g = {};
    for (const [gid, v] of Object.entries(e.g)) {
      if (Array.isArray(v) && (v.length === 3 || v.length === 4) && v.every((n) => Number.isFinite(Number(n)))) {
        const t = v.map(Number);
        g[gid] = [t[0], t[1], t[2], t[3] === 1 || t[3] === 2 ? t[3] : 0];
      }
    }
    out[townId] = { at_ms: Number(e.at_ms), st: ST.has(e.st) ? e.st : "normal", g };
  }
  return out;
}
