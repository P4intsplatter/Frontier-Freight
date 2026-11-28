// DEV ONLY: stand-in for the engine until it exists. Keep out of the production service-worker cache.
// It defines the `api` the UI needs. Methods are pre-bound to state, so the UI never passes `state`.
//
// api = {
//   data:{towns,goods,wagons}, toPixel(lat,lon), town(id), townName(id), blurb(id), townStatus(id),
//   activeWagon(), cycleWagon(), wagonName(w),
//   getPrice(townId,goodId,side), trade(uid,townId,goodId,qty), cargoWeight(uid), capacityFor(uid),
//   quoteTrip(uid,toId,now) -> {distanceMiles, etaMs(absolute)}, startTrip(uid,toId,now), progress(uid,now)
// }
const GAME_MIN_PER_REAL_SEC = 30;

const towns = [
  ['dallas', 'Dallas', 32.78, -96.80, 'southern_plains', 10000, 'plains', 'Cotton, cattle and two railroads meet here.'],
  ['san_antonio', 'San Antonio', 29.42, -98.49, 'southern_plains', 12000, 'plains', 'Old Spanish missions and a busy army depot.'],
  ['santa_fe', 'Santa Fe', 35.69, -105.94, 'southwest', 5000, 'mountain', 'End of the old trail, high in the Sangre de Cristos.'],
  ['denver', 'Denver', 39.74, -104.99, 'mountain', 4800, 'plains', 'A supply town for every mining camp in the Rockies.'],
  ['deadwood', 'Deadwood', 44.38, -103.73, 'northern_plains', 2500, 'mountain', 'Gold, gamblers and trouble in the Black Hills.'],
  ['virginia_city_nv', 'Virginia City, NV', 39.31, -119.65, 'mountain', 11000, 'mountain', 'Comstock silver pays for everything here.'],
  ['sacramento', 'Sacramento', 38.58, -121.49, 'pacific', 16000, 'river', 'River port and rail terminus for the Pacific coast.'],
  ['abilene', 'Abilene', 38.92, -97.21, 'midwest', 700, 'plains', 'Quiet now that the cattle drives moved on.'],
].map(([id, name, lat, lon, region, pop, terrain, desc]) => ({ id, name, lat, lon, region, pop, terrain, tags: [], desc }));

const goods = [
  ['flour_sacks', 'Flour Sacks', 'food', 4, 50], ['dried_beef', 'Dried Beef', 'food', 11, 20],
  ['coffee_beans', 'Roasted Coffee', 'food', 9, 30], ['copper_ore', 'Copper Ore', 'ore', 5, 100],
  ['silver_bars', 'Silver Bars', 'ore', 90, 60], ['pine_boards', 'Pine Boards', 'lumber', 3, 40],
  ['wool_bolts', 'Wool Bolts', 'textile', 14, 30], ['barbed_wire', 'Barbed Wire Spools', 'tool', 12, 80],
  ['cap_ball_revolvers', 'Service Revolvers', 'weapon', 22, 6], ['gateway_whiskey', 'Frontier Whiskey', 'luxury', 18, 25],
  ['coal', 'Coal', 'fuel', 2, 100], ['quinine', 'Quinine', 'medicine', 30, 2],
].map(([id, name, category, base_price, weight]) => ({ id, name, category, base_price, weight }));

const wagons = [
  { id: 'buckboard', name: 'Buckboard Wagon', capacity: 800, speed_mph: 5.5 },
  { id: 'farm_wagon', name: 'Farm Wagon', capacity: 1800, speed_mph: 4.2 },
];

const hash = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
const toPixel = (lat, lon) => ({ x: (lon + 125) * 64, y: (49.5 - lat) * 64 });

function miles(a, b) { // haversine (handoff gap 7)
  const r = d => d * Math.PI / 180, R = 3958.8;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function createMock(seed) {
  const S = {
    version: 1, seed, cash: 600, level: 2, xp: 0, skills: {},
    wagons: [
      { uid: 'w1', type_id: 'buckboard', hp: 80, guards: 0, cargo: {}, location: 'dallas', trip: null },
      { uid: 'w2', type_id: 'farm_wagon', hp: 120, guards: 0, cargo: {}, location: 'denver', trip: null },
    ],
    towns: {}, contracts: { active: [], available: [] }, lastTick_ms: 0, log: [],
  };
  for (const t of towns) {
    S.towns[t.id] = { stock: {}, shock: {} };
    for (const g of goods) S.towns[t.id].stock[g.id] = 20 + (hash(t.id + g.id) % 80);
  }
  let activeUid = 'w1';
  const T = id => towns.find(t => t.id === id), G = id => goods.find(g => g.id === id);
  const W = uid => S.wagons.find(w => w.uid === uid), type = w => wagons.find(x => x.id === w.type_id);
  const weight = uid => Object.entries(W(uid).cargo).reduce((s, [g, q]) => s + G(g).weight * q, 0);
  const trip = (uid, toId, now) => {
    const w = W(uid), d = miles(T(w.location), T(toId));
    return { distanceMiles: d, etaMs: now + (d / type(w).speed_mph) * 60 / GAME_MIN_PER_REAL_SEC * 1000 };
  };
  const pix = id => { const t = T(id); return toPixel(t.lat, t.lon); };

  const api = {
    data: { towns, goods, wagons }, toPixel,
    town: T, townName: id => T(id).name, blurb: id => T(id).desc, townStatus: () => 'normal',
    activeWagon: () => W(activeUid) || null,
    cycleWagon() { const i = S.wagons.findIndex(w => w.uid === activeUid); activeUid = S.wagons[(i + 1) % S.wagons.length].uid; },
    wagonName: w => type(w).name,
    getPrice(townId, goodId, side) {
      const stock = S.towns[townId].stock[goodId] || 0, g = G(goodId);
      const f = Math.min(1.6, Math.max(0.6, 1 + (60 - stock) / 200)) * (1 + ((hash(townId + goodId) % 21) - 10) / 100);
      return Math.max(1, Math.round(g.base_price * f * (side === 'buy' ? 1.08 : 0.92)));
    },
    trade(uid, townId, goodId, qty) {
      const w = W(uid), st = S.towns[townId].stock, g = G(goodId);
      if (!w || w.trip || w.location !== townId) return { ok: false, error: 'The wagon must be in this town to trade.' };
      if (qty > 0) {
        const cost = api.getPrice(townId, goodId, 'buy') * qty;
        if ((st[goodId] || 0) < qty) return { ok: false, error: `Only ${st[goodId] || 0} ${g.name} for sale.` };
        if (cost > S.cash) return { ok: false, error: 'Not enough cash.' };
        if (weight(uid) + g.weight * qty > type(w).capacity) return { ok: false, error: 'The wagon cannot carry that much.' };
        S.cash -= cost; st[goodId] -= qty; w.cargo[goodId] = (w.cargo[goodId] || 0) + qty;
        return { ok: true, cost };
      }
      const n = -qty, cost = api.getPrice(townId, goodId, 'sell') * n;
      if ((w.cargo[goodId] || 0) < n) return { ok: false, error: `No ${g.name} on this wagon.` };
      S.cash += cost; st[goodId] = (st[goodId] || 0) + n; w.cargo[goodId] -= n;
      if (!w.cargo[goodId]) delete w.cargo[goodId];
      return { ok: true, cost };
    },
    cargoWeight: weight, capacityFor: uid => type(W(uid)).capacity,
    quoteTrip: (uid, toId, now) => trip(uid, toId, now),
    startTrip(uid, toId, now) {
      const w = W(uid);
      if (!w || w.trip || w.location === toId) return { ok: false, error: 'This wagon cannot start that trip.' };
      const q = trip(uid, toId, now);
      w.trip = { from: w.location, to: toId, depart_ms: now, eta_ms: q.etaMs, events: [] };
      w.location = null;
      return { ok: true, etaMs: q.etaMs };
    },
    progress(uid, now) {
      const w = W(uid);
      if (!w.trip) { const p = pix(w.location); return { fraction: 0, x: p.x, y: p.y, arrived: false }; }
      const t = w.trip, f = Math.min(1, Math.max(0, (now - t.depart_ms) / (t.eta_ms - t.depart_ms)));
      const a = pix(t.from), b = pix(t.to);
      return { fraction: f, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, arrived: f >= 1 };
    },
  };

  // --- dev stand-ins for the Wagons, Contracts and Combat tabs ---
  const wagonTypes = [
    { id: 'buckboard', name: 'Buckboard Wagon', capacity: 800, speed_mph: 5.5, guard_slots: 0, cost: 180, unlock_level: 1 },
    { id: 'farm_wagon', name: 'Farm Wagon', capacity: 1800, speed_mph: 4.2, guard_slots: 1, cost: 450, unlock_level: 3 },
    { id: 'freight_wagon', name: 'Freight Wagon', capacity: 3600, speed_mph: 3.8, guard_slots: 2, cost: 1150, unlock_level: 7 },
  ];
  api.data.wagons = wagonTypes;
  wagons.push(...wagonTypes.filter(t => !wagons.some(w => w.id === t.id)));
  api.setActiveWagon = uid => { if (W(uid)) activeUid = uid; };
  api.buyWagon = typeId => {
    const t = wagonTypes.find(x => x.id === typeId);
    if (!t) return { ok: false, error: 'Unknown wagon.' };
    if (S.level < t.unlock_level) return { ok: false, error: `Unlocks at level ${t.unlock_level}.` };
    if (S.cash < t.cost) return { ok: false, error: 'Not enough cash.' };
    S.cash -= t.cost;
    S.wagons.push({ uid: 'w' + (S.wagons.length + 1), type_id: t.id, hp: 100, guards: 0, cargo: {}, location: 'dallas', trip: null });
    return { ok: true };
  };
  const cts = { available: [
    { id: 'c1', title: 'Garrison Rations', goodId: 'flour_sacks', qty: 12, fromName: 'Dallas', toName: 'Denver', reward: 140, deadlineMs: null, minLevel: 1, locked: false, canDeliver: false },
    { id: 'c2', title: 'Comstock Timber', goodId: 'pine_boards', qty: 30, fromName: 'Sacramento', toName: 'Virginia City, NV', reward: 260, deadlineMs: null, minLevel: 5, locked: true, canDeliver: false },
  ], active: [] };
  api.contracts = () => cts;
  api.acceptContract = id => { const i = cts.available.findIndex(c => c.id === id); if (i < 0) return { ok: false, error: 'Gone.' }; const [c] = cts.available.splice(i, 1); c.canDeliver = true; cts.active.push(c); return { ok: true }; };
  api.deliverContract = id => { const i = cts.active.findIndex(c => c.id === id); if (i < 0) return { ok: false, error: 'Not active.' }; const [c] = cts.active.splice(i, 1); S.cash += c.reward; return { ok: true, reward: c.reward }; };
  let fight = null;
  api.startFight = () => { fight = { outlawHp: 60, outlawMax: 60, playerHp: 40, playerMax: 40, ammo: 6, cover: false, status: 'active', rounds: 0, log: ['Outlaws block the trail.'] }; };
  api.combat = () => fight;
  api.combatAction = a => {
    if (!fight || fight.status !== 'active') return fight;
    fight.rounds++;
    if (a === 'shoot' && fight.ammo > 0) { fight.ammo--; fight.outlawHp -= 15; fight.log.push('You fire. Hit.'); }
    else if (a === 'reload') { fight.ammo = 6; fight.log.push('You reload.'); }
    else if (a === 'take_cover') { fight.cover = true; fight.log.push('You duck behind the wagon.'); }
    else if (a === 'flee') { fight.status = 'fled'; return fight; }
    if (fight.outlawHp <= 0) { fight.status = 'won'; return fight; }
    fight.playerHp -= fight.cover ? 3 : 8; fight.log.push('They shoot back.');
    if (fight.playerHp <= 0) fight.status = 'lost';
    return fight;
  };
  api.combatResolve = () => { const won = fight.status === 'won'; fight = null; return { won, lootCash: won ? 90 : 0, cargoLost: won ? {} : { flour_sacks: 3 }, damage: won ? 5 : 30 }; };

  // Stand-in for the engine tick: lands wagons whose ETA has passed.
  function tick(now) {
    for (const w of S.wagons) if (w.trip && now >= w.trip.eta_ms) { w.location = w.trip.to; w.trip = null; }
    S.lastTick_ms = now;
  }
  return { state: S, api, tick };
}
