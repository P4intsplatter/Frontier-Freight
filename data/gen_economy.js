#!/usr/bin/env node
/**
 * gen_economy.js
 * Generates economy.json from towns.json and goods.json using a tag -> good
 * production/consumption rule table and a population scale factor.
 *
 * Schema output: { "<town_id>": { "<good_id>": { prod, cons } } }
 * (units per game-day; omits goods where both prod and cons are 0)
 *
 * MARKET_SIZE scales every rate after rounding. It was set to 0.12 by the v1.4 balance pass
 * (see docs/PLAYTEST.md); the whole-number rules below describe the *relative* shape of the economy.
 *
 * Usage: node gen_economy.js [dataDir]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve data directory (defaults to ./data if present, otherwise script dir)
const defaultDir = fs.existsSync(path.join(__dirname, 'data', 'towns.json'))
  ? path.join(__dirname, 'data')
  : __dirname;
const dataDir = process.argv[2] ? path.resolve(process.argv[2]) : defaultDir;

const towns = JSON.parse(fs.readFileSync(path.join(dataDir, 'towns.json'), 'utf8'));
const goods = JSON.parse(fs.readFileSync(path.join(dataDir, 'goods.json'), 'utf8'));

/**
 * Tag -> Good base daily production & consumption rules (at reference pop = 2,500).
 * Valid tags: mining, farming, ranching, railhead, fort, lumber, river_port,
 *             coastal, trading_post, boomtown, capital
 */
const TAG_RULES = {
  mining: {
    iron_ore: { prod: 18, cons: 0 },
    lead_galena: { prod: 14, cons: 0 },
    copper_ingots: { prod: 10, cons: 0 },
    silver_bullion: { prod: 6, cons: 0 },
    gold_dust: { prod: 5, cons: 0 },
    picks_shovels: { prod: 0, cons: 12 },
    blacksmith_anvils: { prod: 0, cons: 4 },
    assay_scales: { prod: 0, cons: 3 },
    charcoal_sacks: { prod: 0, cons: 14 },
    bituminous_coal: { prod: 8, cons: 10 },
    pine_timber: { prod: 0, cons: 14 },
    hard_tack: { prod: 0, cons: 12 },
    salt_pork: { prod: 0, cons: 10 },
    dried_beans: { prod: 0, cons: 10 },
    gateway_whiskey: { prod: 0, cons: 9 },
    laudanum_vials: { prod: 0, cons: 4 }
  },
  farming: {
    cornmeal: { prod: 26, cons: 0 },
    dried_beans: { prod: 24, cons: 0 },
    hard_tack: { prod: 18, cons: 0 },
    canned_peaches: { prod: 10, cons: 0 },
    draft_oxen: { prod: 6, cons: 4 },
    barbed_wire: { prod: 0, cons: 8 },
    picks_shovels: { prod: 0, cons: 6 },
    wagon_spokes: { prod: 0, cons: 5 },
    canvas_bolt: { prod: 0, cons: 6 },
    denim_bolts: { prod: 0, cons: 7 },
    cedar_shingles: { prod: 0, cons: 6 }
  },
  ranching: {
    range_cattle: { prod: 22, cons: 0 },
    salt_pork: { prod: 16, cons: 0 },
    trail_mules: { prod: 8, cons: 3 },
    draft_oxen: { prod: 8, cons: 2 },
    breeding_horses: { prod: 7, cons: 2 },
    wool_blankets: { prod: 8, cons: 3 },
    barbed_wire: { prod: 0, cons: 14 },
    cornmeal: { prod: 0, cons: 12 },
    dried_beans: { prod: 0, cons: 10 },
    denim_bolts: { prod: 0, cons: 8 },
    lever_rifles: { prod: 0, cons: 4 },
    brass_ammunition: { prod: 0, cons: 7 }
  },
  lumber: {
    pine_timber: { prod: 28, cons: 0 },
    cedar_shingles: { prod: 18, cons: 0 },
    wagon_spokes: { prod: 12, cons: 0 },
    redwood_planks: { prod: 10, cons: 0 },
    charcoal_sacks: { prod: 16, cons: 0 },
    picks_shovels: { prod: 0, cons: 7 },
    blacksmith_anvils: { prod: 0, cons: 3 },
    salt_pork: { prod: 0, cons: 11 },
    hard_tack: { prod: 0, cons: 10 },
    coffee_beans: { prod: 0, cons: 6 }
  },
  railhead: {
    bituminous_coal: { prod: 14, cons: 22 },
    iron_ore: { prod: 0, cons: 16 },
    copper_ingots: { prod: 0, cons: 8 },
    lead_galena: { prod: 0, cons: 8 },
    blacksmith_anvils: { prod: 8, cons: 3 },
    barbed_wire: { prod: 10, cons: 4 },
    picks_shovels: { prod: 10, cons: 4 },
    brass_ammunition: { prod: 9, cons: 4 },
    kerosene_drums: { prod: 10, cons: 6 },
    pocket_watches: { prod: 4, cons: 5 },
    wagon_spokes: { prod: 0, cons: 8 },
    range_cattle: { prod: 0, cons: 16 },
    pine_timber: { prod: 0, cons: 12 }
  },
  fort: {
    brass_ammunition: { prod: 6, cons: 16 },
    cap_ball_revolvers: { prod: 0, cons: 7 },
    lever_rifles: { prod: 0, cons: 7 },
    hard_tack: { prod: 0, cons: 18 },
    salt_pork: { prod: 0, cons: 14 },
    cornmeal: { prod: 0, cons: 10 },
    lead_galena: { prod: 0, cons: 5 },
    dried_beans: { prod: 0, cons: 12 },
    coffee_beans: { prod: 0, cons: 10 },
    wool_blankets: { prod: 0, cons: 9 },
    canvas_bolt: { prod: 0, cons: 8 },
    trail_mules: { prod: 0, cons: 6 },
    breeding_horses: { prod: 0, cons: 6 },
    surgeon_kits: { prod: 0, cons: 4 },
    quinine_tincture: { prod: 0, cons: 6 }
  },
  river_port: {
    cornmeal: { prod: 8, cons: 10 },
    salt_pork: { prod: 8, cons: 8 },
    gateway_whiskey: { prod: 12, cons: 6 },
    canvas_bolt: { prod: 10, cons: 6 },
    kerosene_drums: { prod: 8, cons: 6 },
    pine_timber: { prod: 0, cons: 12 },
    cedar_shingles: { prod: 0, cons: 8 },
    bituminous_coal: { prod: 0, cons: 12 },
    quinine_tincture: { prod: 6, cons: 5 }
  },
  coastal: {
    coffee_beans: { prod: 16, cons: 4 },
    canned_peaches: { prod: 12, cons: 4 },
    silk_ribbons: { prod: 10, cons: 4 },
    havana_cigars: { prod: 11, cons: 5 },
    quinine_tincture: { prod: 10, cons: 3 },
    laudanum_vials: { prod: 8, cons: 3 },
    surgeon_kits: { prod: 6, cons: 2 },
    parlor_organs: { prod: 5, cons: 3 },
    pocket_watches: { prod: 6, cons: 3 },
    redwood_planks: { prod: 6, cons: 10 },
    silver_bullion: { prod: 0, cons: 6 },
    gold_dust: { prod: 0, cons: 5 }
  },
  trading_post: {
    wool_blankets: { prod: 6, cons: 7 },
    denim_bolts: { prod: 7, cons: 7 },
    canvas_bolt: { prod: 7, cons: 6 },
    gateway_whiskey: { prod: 6, cons: 8 },
    coffee_beans: { prod: 4, cons: 8 },
    brass_ammunition: { prod: 4, cons: 7 },
    cap_ball_revolvers: { prod: 4, cons: 5 },
    trail_mules: { prod: 5, cons: 5 },
    assay_scales: { prod: 3, cons: 2 }
  },
  boomtown: {
    gateway_whiskey: { prod: 4, cons: 18 },
    picks_shovels: { prod: 0, cons: 10 },
    havana_cigars: { prod: 0, cons: 10 },
    silk_ribbons: { prod: 0, cons: 7 },
    cap_ball_revolvers: { prod: 0, cons: 8 },
    brass_ammunition: { prod: 0, cons: 10 },
    canned_peaches: { prod: 0, cons: 11 },
    coffee_beans: { prod: 0, cons: 10 },
    laudanum_vials: { prod: 0, cons: 7 },
    kerosene_drums: { prod: 0, cons: 9 },
    cedar_shingles: { prod: 0, cons: 10 }
  },
  capital: {
    parlor_organs: { prod: 0, cons: 6 },
    pocket_watches: { prod: 0, cons: 7 },
    silk_ribbons: { prod: 0, cons: 9 },
    havana_cigars: { prod: 0, cons: 9 },
    surgeon_kits: { prod: 4, cons: 5 },
    assay_scales: { prod: 4, cons: 4 },
    lever_rifles: { prod: 6, cons: 5 },
    cap_ball_revolvers: { prod: 6, cons: 5 },
    silver_bullion: { prod: 0, cons: 5 },
    gold_dust: { prod: 0, cons: 4 },
    copper_ingots: { prod: 0, cons: 6 },
    redwood_planks: { prod: 0, cons: 8 },
    canned_peaches: { prod: 0, cons: 9 }
  }
};

// Baseline civic consumption per town (scaled sublinearly by population)
const BASE_CIVIC_CONS = {
  cornmeal: 4,
  dried_beans: 4,
  salt_pork: 3,
  kerosene_drums: 2,
  denim_bolts: 2
};

/**
 * Geography. Scales PRODUCTION only (consumption is unchanged), so a region short of a good has to import it,
 * which makes it dear there. Facts it encodes: short growing seasons up north (little cornmeal in the Dakotas,
 * Montana, Washington), thin farming in desert and mountain country, metal ore in the Rockies and Great Basin
 * far more than in the Midwest (Missouri lead excepted), timber where it is forested, redwood only on the
 * California coast, and coal east of the Rockies.
 */
const FARM_GOODS = new Set(['cornmeal', 'dried_beans', 'hard_tack', 'canned_peaches']);
const ORE_GOODS = new Set(['iron_ore', 'copper_ingots', 'silver_bullion', 'gold_dust']);
const TIMBER_GOODS = new Set(['pine_timber', 'cedar_shingles', 'charcoal_sacks', 'wagon_spokes']);
const HERD_GOODS = new Set(['range_cattle', 'trail_mules', 'draft_oxen', 'breeding_horses', 'wool_blankets']);

function geoMult(town, goodId) {
  const lat = Number(town.lat), lon = Number(town.lon), terrain = town.terrain;
  let m = 1;
  if (FARM_GOODS.has(goodId)) {
    if (lat > 41) m *= Math.max(0.25, 1 - 0.14 * (lat - 41));      // Dakotas about 0.5, Montana about 0.3
    if (lon < -119 && lat < 49) m = Math.max(m, 0.8);               // the mild Pacific coast
    if (terrain === 'desert') m *= 0.5;
    if (terrain === 'mountain') m *= 0.6;
  } else if (ORE_GOODS.has(goodId)) {
    if (lon > -95) m *= 0.3;                                         // Midwest
    else if (lon > -100) m *= 0.6;                                   // eastern plains
  } else if (goodId === 'lead_galena') {
    if (lon > -95) m *= 0.8;                                         // Missouri lead belt keeps most of its output
  } else if (TIMBER_GOODS.has(goodId)) {
    m *= { forest: 1.4, mountain: 1.1, river: 1, plains: 0.6, desert: 0.4 }[terrain] ?? 1;
  } else if (goodId === 'redwood_planks') {
    m *= lon < -119 && lat < 43 ? 1.5 : 0.2;
  } else if (HERD_GOODS.has(goodId)) {
    m *= { plains: 1.15, river: 1, mountain: 0.85, desert: 0.8, forest: 0.5 }[terrain] ?? 1;
  } else if (goodId === 'bituminous_coal') {
    m *= lon > -97 ? 1.3 : lon < -112 ? 0.7 : 1;
  }
  return m;
}

// Tier dampening so high-value Tier 3 goods remain scarce and high-margin
const TIER_MULT = {
  1: 1.0,
  2: 0.75,
  3: 0.5
};

/**
 * Sublinear population scaling centered at pop = 2,500.
 * Small outposts (~600) scale to ~0.49x; major hubs (~50,000) scale to ~4.47x.
 */
function popScale(pop) {
  const safePop = Math.max(250, Number(pop) || 1000);
  return Math.pow(safePop / 2500, 0.5);
}

const MARKET_SIZE = 0.12;
const goodMeta = new Map(goods.map((g) => [g.id, g]));
const economy = {};

for (const town of towns) {
  const scale = popScale(town.pop);
  const accum = {};

  for (const good of goods) {
    accum[good.id] = { prod: 0, cons: 0 };
  }

  // Apply baseline civic consumption
  for (const [goodId, baseCons] of Object.entries(BASE_CIVIC_CONS)) {
    if (accum[goodId]) {
      accum[goodId].cons += baseCons * scale;
    }
  }

  // Apply tag-based production & consumption rules
  for (const tag of town.tags || []) {
    const rules = TAG_RULES[tag];
    if (!rules) {
      console.warn(`Warning: Unknown tag "${tag}" on town "${town.id}"`);
      continue;
    }
    for (const [goodId, delta] of Object.entries(rules)) {
      if (!accum[goodId]) {
        console.warn(`Warning: Unknown good "${goodId}" in rule for tag "${tag}"`);
        continue;
      }
      accum[goodId].prod += (delta.prod || 0) * scale * geoMult(town, goodId);
      accum[goodId].cons += (delta.cons || 0) * scale;
    }
  }

  // Round to integer units/game-day and omit goods where both prod and cons are 0
  const townEcon = {};
  for (const [goodId, vals] of Object.entries(accum)) {
    const meta = goodMeta.get(goodId);
    const tierMult = TIER_MULT[meta?.tier] ?? 1.0;

    const prod = Math.round(vals.prod * tierMult);
    const cons = Math.round(vals.cons * tierMult);

    if (prod > 0 || cons > 0) {
      townEcon[goodId] = {
        prod: Math.round(prod * MARKET_SIZE * 100) / 100,
        cons: Math.round(cons * MARKET_SIZE * 100) / 100,
      };
    }
  }

  economy[town.id] = townEcon;
}

const outPath = path.join(dataDir, 'economy.json');
fs.writeFileSync(outPath, JSON.stringify(economy, null, 2) + '\n', 'utf8');
console.log(`Wrote ${outPath} for ${Object.keys(economy).length} towns.`);
