// validate.js: checks data/*.json (schemas, ranges, cross-references) and that the art files exist.
// Run from the repo root:  node validate.js     Exit code 1 if any ERROR; warnings do not fail.
import fs from 'node:fs';
import { TERRAINS } from './src/config.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`./data/${n}.json`, import.meta.url), 'utf8'));
const exists = (p) => fs.existsSync(new URL(`./${p}`, import.meta.url));
const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const SNAKE = /^[a-z][a-z0-9_]*$/;
const TAGS = ['mining', 'farming', 'ranching', 'railhead', 'fort', 'lumber', 'river_port', 'coastal', 'trading_post', 'boomtown', 'capital'];
const EVENT_TYPES = ['weather', 'outlaw'];
const MAP = { lonMin: -125, lonMax: -93, latMin: 25.5, latMax: 49.5 };
const num = (x) => typeof x === 'number' && Number.isFinite(x);

function uniqueIds(list, what) {
  const seen = new Set();
  for (const x of list) {
    if (!x || typeof x.id !== 'string' || !SNAKE.test(x.id)) err(`${what}: bad id ${JSON.stringify(x && x.id)}`);
    else if (seen.has(x.id)) err(`${what}: duplicate id ${x.id}`);
    else seen.add(x.id);
  }
  return seen;
}

let towns, goods, wagons, economy, events, contracts, skills, flavor;
try {
  towns = load('towns'); goods = load('goods'); wagons = load('wagons'); economy = load('economy');
  events = load('events'); contracts = load('contracts'); skills = load('skills'); flavor = load('flavor');
} catch (e) {
  console.error(`Could not read data: ${e.message}`);
  process.exit(1);
}

// towns
const townIds = uniqueIds(towns, 'towns');
for (const t of towns) {
  const w = `towns.${t.id}`;
  if (typeof t.name !== 'string' || !t.name) err(`${w}: missing name`);
  if (!num(t.lat) || t.lat < MAP.latMin || t.lat > MAP.latMax) err(`${w}: lat ${t.lat} outside ${MAP.latMin}..${MAP.latMax}`);
  if (!num(t.lon) || t.lon < MAP.lonMin || t.lon > MAP.lonMax) err(`${w}: lon ${t.lon} outside ${MAP.lonMin}..${MAP.lonMax}`);
  if (typeof t.region !== 'string' || !t.region) err(`${w}: missing region`);
  if (!num(t.pop) || t.pop <= 0) err(`${w}: pop must be a positive number`);
  if (!TERRAINS.includes(t.terrain)) err(`${w}: terrain ${t.terrain} not in ${TERRAINS.join(', ')}`);
  if (!Array.isArray(t.tags) || t.tags.length < 2 || t.tags.length > 4) err(`${w}: needs 2-4 tags`);
  else for (const tag of t.tags) if (!TAGS.includes(tag)) err(`${w}: unknown tag ${tag}`);
}

// goods
const goodIds = uniqueIds(goods, 'goods');
for (const g of goods) {
  const w = `goods.${g.id}`;
  if (typeof g.name !== 'string' || !g.name) err(`${w}: missing name`);
  if (!num(g.base_price) || g.base_price <= 0) err(`${w}: base_price must be > 0`);
  if (!num(g.weight) || g.weight <= 0) err(`${w}: weight must be > 0`);
  if (!num(g.perish) || g.perish < 0 || g.perish > 1) err(`${w}: perish must be 0..1`);
  if (!Number.isInteger(g.tier) || g.tier < 1) err(`${w}: tier must be an integer >= 1`);
  if (!exists(`art/goods_${g.id}.svg`)) warn(`${w}: art/goods_${g.id}.svg is missing`);
}

// wagons
const wagonIds = uniqueIds(wagons, 'wagons');
for (const v of wagons) {
  const w = `wagons.${v.id}`;
  for (const k of ['capacity', 'speed_mph', 'durability', 'cost']) if (!num(v[k]) || v[k] <= 0) err(`${w}: ${k} must be > 0`);
  if (!Number.isInteger(v.guard_slots) || v.guard_slots < 0) err(`${w}: guard_slots must be an integer >= 0`);
  if (!Number.isInteger(v.unlock_level) || v.unlock_level < 1) err(`${w}: unlock_level must be an integer >= 1`);
  for (const terrain of TERRAINS) if (!num((v.terrain_mult || {})[terrain]) || v.terrain_mult[terrain] <= 0) err(`${w}: terrain_mult.${terrain} must be > 0`);
  for (const terrain of Object.keys(v.terrain_mult || {})) if (!TERRAINS.includes(terrain)) err(`${w}: terrain_mult has unknown terrain ${terrain}`);
  if (!exists(`art/wagon_${v.id}.svg`)) warn(`${w}: art/wagon_${v.id}.svg is missing`);
}
if (wagons.length && !wagons.some((v) => v.unlock_level === 1)) err('wagons: no wagon with unlock_level 1 for the starter');

// economy
const produced = new Set();
const consumed = new Set();
for (const id of Object.keys(economy)) if (!townIds.has(id)) err(`economy: unknown town ${id}`);
for (const id of townIds) {
  const row = economy[id];
  if (!row) { err(`economy: town ${id} has no entry`); continue; }
  let prod = 0, cons = 0;
  for (const [gid, e] of Object.entries(row)) {
    if (!goodIds.has(gid)) { err(`economy.${id}: unknown good ${gid}`); continue; }
    if (!e || !num(e.prod) || !num(e.cons) || e.prod < 0 || e.cons < 0) { err(`economy.${id}.${gid}: prod and cons must be numbers >= 0`); continue; }
    if (e.prod > 0) { prod++; produced.add(gid); }
    if (e.cons > 0) { cons++; consumed.add(gid); }
  }
  if (prod === 0) err(`economy.${id}: produces no goods`);
  if (cons === 0) err(`economy.${id}: consumes no goods`);
}
for (const gid of goodIds) {
  if (!produced.has(gid)) warn(`goods.${gid}: no town produces it`);
  if (!consumed.has(gid)) warn(`goods.${gid}: no town consumes it`);
}

// flavor
if (!flavor.towns || !flavor.events) err('flavor: needs "towns" and "events"');
for (const id of townIds) {
  const d = flavor.towns && flavor.towns[id] && flavor.towns[id].desc;
  if (typeof d !== 'string' || !d) err(`flavor.towns.${id}: missing desc`);
  else if (d.length > 140) err(`flavor.towns.${id}: desc is ${d.length} chars (max 140)`);
}
for (const id of Object.keys((flavor.towns) || {})) if (!townIds.has(id)) err(`flavor.towns: unknown town ${id}`);

// events
uniqueIds(events, 'events');
for (const e of events) {
  const w = `events.${e.id}`;
  if (!EVENT_TYPES.includes(e.type)) err(`${w}: type must be ${EVENT_TYPES.join(' or ')}`);
  if (typeof e.name !== 'string' || !e.name) err(`${w}: missing name`);
  if (!num(e.weight) || e.weight <= 0) err(`${w}: weight must be > 0`);
  if (!Array.isArray(e.terrains) || !e.terrains.length) err(`${w}: needs at least one terrain`);
  else for (const t of e.terrains) if (!TERRAINS.includes(t)) err(`${w}: unknown terrain ${t}`);
  if (!e.effects || typeof e.effects !== 'object') err(`${w}: missing effects`);
  else if (e.type === 'outlaw' && !(num(e.effects.outlaw_strength) && e.effects.outlaw_strength >= 1 && e.effects.outlaw_strength <= 10)) err(`${w}: outlaw_strength must be 1..10`);
  if (!e.message_id || !(flavor.events || {})[e.message_id]) err(`${w}: message_id ${e.message_id} has no text in flavor.events`);
}
for (const mid of Object.keys(flavor.events || {})) if (!events.some((e) => e.message_id === mid)) warn(`flavor.events.${mid}: no event uses it`);

// mishaps (trail losses): every good needs at least one scene, written without counts; the game adds the count
const mishaps = load('mishaps');
const KINDS = ['theft', 'escape', 'weather', 'accident', 'charity'];
for (const id of goodIds) {
  const m = (mishaps.goods || {})[id];
  if (!m) { err(`mishaps.goods.${id}: no entry`); continue; }
  if (!Array.isArray(m.noun) || m.noun.length !== 2 || !m.noun.every((x) => typeof x === 'string' && x)) err(`mishaps.goods.${id}: noun must be [singular, plural]`);
  if (!Array.isArray(m.scenarios) || !m.scenarios.length) { err(`mishaps.goods.${id}: needs at least one scenario`); continue; }
  m.scenarios.forEach((sc, i) => {
    const w = `mishaps.goods.${id}[${i}]`;
    if (!KINDS.includes(sc.kind)) err(`${w}: kind must be one of ${KINDS.join(', ')}`);
    if (typeof sc.text !== 'string' || sc.text.length < 20) err(`${w}: text is missing or too short`);
    else if (sc.text.length > 180) err(`${w}: text is ${sc.text.length} chars (max 180)`);
    else if (/[{}]/.test(sc.text)) err(`${w}: write the scene without placeholders; the game adds the count`);
  });
}
for (const id of Object.keys(mishaps.goods || {})) if (!goodIds.has(id)) err(`mishaps.goods: unknown good ${id}`);
if (!Array.isArray(mishaps.catastrophes) || mishaps.catastrophes.length < 3) err('mishaps.catastrophes: need at least 3 scenes for fortunes');
for (const terrain of TERRAINS) {
  for (const type of EVENT_TYPES) if (!events.some((e) => e.type === type && e.terrains.includes(terrain))) warn(`events: no ${type} event can happen on ${terrain}`);
}

// contracts
const tagsInUse = new Set(towns.flatMap((t) => t.tags || []));
uniqueIds(contracts, 'contracts');
for (const c of contracts) {
  const w = `contracts.${c.id}`;
  if (typeof c.title !== 'string' || !c.title) err(`${w}: missing title`);
  if (!goodIds.has(c.good_id)) err(`${w}: unknown good ${c.good_id}`);
  if (!Number.isInteger(c.qty) || c.qty <= 0) err(`${w}: qty must be a positive integer`);
  for (const k of ['from_tag', 'to_tag']) if (c[k] !== 'any' && !tagsInUse.has(c[k])) err(`${w}: ${k} ${c[k]} matches no town`);
  if (c.from_tag === c.to_tag && towns.filter((t) => t.tags.includes(c.from_tag)).length < 2) err(`${w}: from_tag and to_tag need two different towns`);
  if (!num(c.reward_mult) || c.reward_mult <= 0) err(`${w}: reward_mult must be > 0`);
  if (!num(c.deadline_game_days) || c.deadline_game_days <= 0) err(`${w}: deadline_game_days must be > 0`);
  if (!Number.isInteger(c.min_level) || c.min_level < 1) err(`${w}: min_level must be an integer >= 1`);
  const g = goods.find((x) => x.id === c.good_id);
  const v = wagons.reduce((m, x) => Math.max(m, x.capacity), 0);
  if (g && c.qty * g.weight > v) warn(`${w}: ${c.qty} x ${g.name} weighs ${c.qty * g.weight} lbs, more than any wagon carries (${v})`);
}

// skills
const skillIds = uniqueIds(skills, 'skills');
for (const id of ['trailcraft', 'marksmanship', 'bargaining', 'animal_handling']) if (!skillIds.has(id)) err(`skills: missing ${id}`);
for (const s of skills) {
  const w = `skills.${s.id}`;
  if (!Number.isInteger(s.max_level) || s.max_level < 5) err(`${w}: max_level must be an integer >= 5`);
  if (!Array.isArray(s.xp_curve) || s.xp_curve.length !== 2 || !(s.xp_curve[0] > 0) || !(s.xp_curve[1] > 1)) err(`${w}: xp_curve must be [base > 0, growth > 1]`);
  if (!s.effect || typeof s.effect.stat !== 'string' || !num(s.effect.per_level) || s.effect.per_level <= 0) err(`${w}: effect needs a stat and per_level > 0`);
}

// art that every build needs
const needed = ['art/map.jpg', 'art/icon_192.png', 'art/icon_512.png', 'art/ui_panel.png', 'art/marker_wagon.svg',
  'art/town_normal.svg', 'art/town_boom.svg', 'art/town_bust.svg',
  ...['map', 'market', 'wagons', 'contracts', 'skills'].map((t) => `art/tab_${t}.svg`)];
for (const p of needed) if (!exists(p)) err(`missing ${p}`);
if (exists('art/map.jpg')) {
  const kb = fs.statSync(new URL('./art/map.jpg', import.meta.url)).size / 1024;
  if (kb > 300) err(`art/map.jpg is ${Math.round(kb)} KB (limit 300)`);
}
for (const f of ['ambient', 'travel', 'gunshot', 'cash']) {
  if (!exists(`audio/${f}.ogg`)) err(`missing audio/${f}.ogg`);
  else if (fs.statSync(new URL(`./audio/${f}.ogg`, import.meta.url)).size > 200 * 1024) err(`audio/${f}.ogg is over 200 KB`);
}
for (const f of fs.readdirSync(new URL('./art/', import.meta.url))) {
  const kb = fs.statSync(new URL(`./art/${f}`, import.meta.url)).size / 1024;
  if (kb > 300 && f !== 'map.jpg') err(`art/${f} is ${Math.round(kb)} KB (limit 300)`);
}

for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.log(`ERROR: ${e}`);
console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
