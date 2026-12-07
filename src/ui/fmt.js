// Shared UI helpers. All art is referenced through ART (handoff D8): changing a format is a one-line edit.
export const ART = {
  map: 'art/map.jpg',
  wagon: 'art/marker_wagon.svg',
  town: { normal: 'art/town_normal.svg', boom: 'art/town_boom.svg', bust: 'art/town_bust.svg' },
  good: id => `art/goods_${id}.svg`,
  tab: id => `art/tab_${id}.svg`,
};

export const num = n => Math.round(n).toLocaleString('en-US');
export const money = n => '$' + num(n);
export const lbs = n => num(n) + ' lbs';
export const pretty = s => String(s).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// Duration from milliseconds: "3 h 20 m", "4 m 12 s", "9 s".
export function dur(ms) {
  const t = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h} h ${m} m` : m ? `${m} m ${s} s` : `${s} s`;
}

// Coarse age for text that must not change every second: "under a minute", "3 m", "2 h 5 m".
export function ago(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  return m < 1 ? 'under a minute ago' : m < 60 ? `${m} m ago` : `${Math.floor(m / 60)} h ${m % 60} m ago`;
}

// Whole units a town can actually sell: trade() sells floor(stock), so the screen must too.
export const units = n => Math.floor((Number(n) || 0) + 1e-9);
