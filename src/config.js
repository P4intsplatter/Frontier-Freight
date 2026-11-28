export const MILES_PER_PIXEL = 1.08;
export const GAME_MIN_PER_REAL_SEC = 60;
export const STARTING_CASH = 500;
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