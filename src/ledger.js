// ledger.js: the Mercantile Ledger's data. Pure: builds a table from state.seen, no DOM, no clock.
// Columns are the towns the player has visited, in the order first visited. Rows are goods.
// Marks, all judged only against what the player has seen so far (never against the whole map):
//   bestBuy   lowest buy price among seen towns that had the good in stock
//   bestSell  highest sell price among seen towns
//   age       live | fresh | aging | stale, from how long ago the town was last seen (real time)
//   flag      boom | bust price, when a market shock was active on that good at the time
//   st        the town's boom/bust status when it was last seen
export const LIVE_MS = 2500;
export const FRESH_MS = 2 * 60 * 1000;   // about 0.7 game days: prices have barely moved
export const STALE_MS = 6 * 60 * 1000;   // about 2 game days: treat with suspicion

export function ageClass(ageMs) {
  return ageMs < LIVE_MS ? 'live' : ageMs < FRESH_MS ? 'fresh' : ageMs < STALE_MS ? 'aging' : 'stale';
}

const FLAGS = [null, 'boom', 'bust'];

/**
 * What the player is carrying across all wagons: { goodId: { qty, avg } }. avg is the quantity-weighted average
 * price paid, over the wagons that have a record for that good, or null when none does (cargo from an older save).
 */
export function holdings(state) {
  const out = {};
  for (const w of (state && state.wagons) || []) {
    for (const [id, raw] of Object.entries((w && w.cargo) || {})) {
      const q = Number(raw) || 0;
      if (q <= 0) continue;
      const h = out[id] || (out[id] = { qty: 0, paidQty: 0, paid: 0, avg: null });
      h.qty += q;
      const c = Number(w.cost && w.cost[id]) || 0;
      if (c > 0) { h.paidQty += q; h.paid += q * c; }
    }
  }
  for (const h of Object.values(out)) { h.avg = h.paidQty > 0 ? h.paid / h.paidQty : null; delete h.paidQty; delete h.paid; }
  return out;
}

/** Ids of the n most recently seen towns, newest first. Ties go to the town added to the ledger last. */
export function recentTowns(state, n = 2) {
  const seen = (state && state.seen) || {};
  return Object.entries(seen)
    .filter(([, e]) => e && e.g)
    .map(([id, e], i) => ({ id, at: Number(e.at_ms) || 0, i }))
    .sort((a, b) => b.at - a.at || b.i - a.i)
    .slice(0, n)
    .map((x) => x.id);
}

/**
 * show: optional list of town ids to include as columns (in that order). The best-price marks are still judged
 * against every town in the ledger, so a plain cell next to a ringed one elsewhere means "something better is
 * in your ledger", without saying where. visited lists every town with an entry, for the pickers.
 */
export function build(state, goods, nameOf, now, category = 'all', show = null, opts = {}) {
  const held = holdings(state);
  const seen = (state && state.seen) || {};
  const meta = (id) => {
    const e = seen[id];
    const age = Math.max(0, now - e.at_ms);
    return { id, name: nameOf(id), at_ms: e.at_ms, age, ageClass: ageClass(age), st: e.st || 'normal' };
  };
  const allIds = Object.keys(seen).filter((id) => seen[id] && seen[id].g);
  const visited = allIds.map(meta);
  const cols = (Array.isArray(show) ? show.filter((id) => allIds.includes(id)) : allIds).map(meta);
  const best = (goodId) => {
    const buys = [], sells = [];
    for (const id of allIds) {
      const t = seen[id].g[goodId];
      if (!t) continue;
      sells.push(t[1]);
      if (t[2] > 0) buys.push(t[0]); // a town with none to sell cannot be the best place to buy
    }
    return {
      buy: buys.length >= 2 ? Math.min(...buys) : null,
      sell: sells.length >= 2 ? Math.max(...sells) : null,
    };
  };
  const rows = [];
  for (const g of goods) {
    if (category !== 'all' && g.category !== category) continue;
    if (opts.onlyHeld && !held[g.id]) continue;
    const b = best(g.id);
    const cells = {};
    for (const c of cols) {
      const t = seen[c.id].g[g.id];
      cells[c.id] = !t ? null : {
        buy: t[0], sell: t[1], stock: t[2], flag: FLAGS[t[3]] || null,
        bestBuy: b.buy !== null && t[2] > 0 && t[0] === b.buy,
        bestSell: b.sell !== null && t[1] === b.sell,
      };
    }
    rows.push({ good: g, cells, held: held[g.id] || null });
  }
  return { cols, rows, visited, heldCount: Object.keys(held).length };
}
