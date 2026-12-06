// status.js: pure engine module. Is a town booming, busting, or normal right now?
//   boom   = tagged "boomtown", or an active ore strike (an ore good whose price shock is below 1)
//   bust   = an active shortage shock (price multiplier at or above BUST_MULT) and not booming
//   normal = everything else
// Market shocks live in state.towns[id].shock[goodId] = {mult, until_ms} (see economy.js).
export const BUST_MULT = 1.4;

let TOWNS = [];
let GOODS = [];

export function init(data) {
  TOWNS = Array.isArray(data.towns) ? data.towns : Object.values(data.towns || {});
  GOODS = Array.isArray(data.goods) ? data.goods : Object.values(data.goods || {});
}

export function townStatus(state, townId, now) {
  const t = TOWNS.find((x) => x.id === townId);
  if (t && (t.tags || []).includes('boomtown')) return 'boom';
  const at = Number.isFinite(Number(now)) ? Number(now) : Number(state && state.lastTick_ms) || 0;
  const shocks = (state && state.towns && state.towns[townId] && state.towns[townId].shock) || {};
  let bust = false;
  for (const [goodId, s] of Object.entries(shocks)) {
    if (!s || !(Number(s.until_ms) > at)) continue;
    const mult = Number(s.mult);
    const good = GOODS.find((g) => g.id === goodId);
    if (good && good.category === 'ore' && mult < 1) return 'boom';
    if (mult >= BUST_MULT) bust = true;
  }
  return bust ? 'bust' : 'normal';
}

/** 'boom' | 'bust' | null for one good in one town: the same shock rules as townStatus, per good. */
export function goodFlag(state, townId, goodId, now) {
  const at = Number.isFinite(Number(now)) ? Number(now) : Number(state && state.lastTick_ms) || 0;
  const s = state && state.towns && state.towns[townId] && state.towns[townId].shock && state.towns[townId].shock[goodId];
  if (!s || !(Number(s.until_ms) > at)) return null;
  const mult = Number(s.mult);
  const good = GOODS.find((g) => g.id === goodId);
  if (good && good.category === 'ore' && mult < 1) return 'boom';
  return mult >= BUST_MULT ? 'bust' : null;
}
