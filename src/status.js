// status.js: pure engine module. Is a town booming, busting, or normal right now?
// A town's mood is set by the market step in economy.js and lives in state.towns[id].mood = {kind, until_ms}:
//   boom = busy and flush (a strike, a railroad): everything pays more, producers' shelves are full
//   bust = broke and quiet: prices are low on almost everything, the shelves are nearly bare
// Towns tagged "boomtown" are booming all the time, except while a bust mood is on them.
// Market shocks (state.towns[id].shock) are single-good price events and do not change a town's status.
let TOWNS = [];

export function init(data) {
  TOWNS = Array.isArray(data.towns) ? data.towns : Object.values(data.towns || {});
}

export function isBoomtown(townId) {
  const t = TOWNS.find((x) => x.id === townId);
  return Boolean(t && (t.tags || []).includes('boomtown'));
}

export function townStatus(state, townId, now) {
  const at = Number.isFinite(Number(now)) ? Number(now) : Number(state && state.lastTick_ms) || 0;
  const mood = state && state.towns && state.towns[townId] && state.towns[townId].mood;
  if (mood && Number(mood.until_ms) > at && (mood.kind === 'boom' || mood.kind === 'bust')) return mood.kind;
  return isBoomtown(townId) ? 'boom' : 'normal';
}
