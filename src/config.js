export const MILES_PER_PIXEL = 1.08;
export const GAME_MIN_PER_REAL_SEC = 8;
export const STARTING_CASH = 500;

// ---- DEV: travel-only speedup -------------------------------------------------
// Divides trip duration ONLY. Market regen, spoilage, repair and contract deadlines
// still run on the normal clock. Set DEFAULT_TRAVEL_SPEEDUP to 1 before a release.
// Override in the browser with ?travel=N (saved in localStorage so the installed PWA
// keeps it); ?travel=1 restores real pacing, ?travel=reset clears the override.
// Node (tests, tools/playtest.js) always uses 1 so balance runs stay true.
export const DEFAULT_TRAVEL_SPEEDUP = 30;
const TRAVEL_KEY = "ff_dev_travel";

function readTravelSpeedup() {
  if (typeof window === "undefined") return 1;
  try {
    const q = new URLSearchParams(window.location.search).get("travel");
    if (q === "reset") localStorage.removeItem(TRAVEL_KEY);
    else if (q !== null) localStorage.setItem(TRAVEL_KEY, q);
    const raw = localStorage.getItem(TRAVEL_KEY);
    const v = raw === null ? DEFAULT_TRAVEL_SPEEDUP : Number(raw);
    if (Number.isFinite(v) && v >= 1 && v <= 1000) return v;
  } catch (e) { /* storage blocked: fall through */ }
  return DEFAULT_TRAVEL_SPEEDUP;
}
export const TRAVEL_SPEEDUP = readTravelSpeedup();
if (typeof window !== "undefined" && TRAVEL_SPEEDUP !== 1) {
  console.info(`[dev] travel speedup x${TRAVEL_SPEEDUP} (?travel=1 for normal)`);
}
export const TERRAINS = ["plains", "desert", "mountain", "forest", "river"];
export const CAL = { dx: 0, dy: 0 };

export function toPixel(lat, lon) {
  return {
    x: (lon + 125) * 64 + CAL.dx,
    y: (49.5 - lat) * 64 + CAL.dy,
  };
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const GAME_VERSION = '1.13';

// Market size: multiplies every town's production, consumption and shelves (see economy.js TUNING.volume).
// At 1 the median shelf held about 3 units and selling 5 dropped the sell price 30%; at 5 shelves hold about 15.
// Do not "fix" thin markets by freezing prices during a visit: that removes all price impact and the playtest bot
// reaches millions within hours (measured: $4M at 4 h with a hold, $182k without at this size).
export const MARKET_VOLUME = 5;
