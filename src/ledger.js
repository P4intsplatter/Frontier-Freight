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

export function build(state, goods, nameOf, now, category = 'all') {
  const seen = (state && state.seen) || {};
  const cols = [];
  for (const [id, e] of Object.entries(seen)) {
    if (!e || !e.g) continue;
    const age = Math.max(0, now - e.at_ms);
    cols.push({ id, name: nameOf(id), at_ms: e.at_ms, age, ageClass: ageClass(age), st: e.st || 'normal' });
  }
  const best = (goodId) => {
    const buys = [], sells = [];
    for (const c of cols) {
      const t = seen[c.id].g[goodId];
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
    rows.push({ good: g, cells });
  }
  return { cols, rows };
}
