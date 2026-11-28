import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mulberry32 } from "../src/config.js";
import * as stateMod from "../src/state.js";
import * as travel from "../src/travel.js";
import * as eventsMod from "../src/events.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.resolve(__dirname, "../data");

const eventsData = JSON.parse(fs.readFileSync(path.join(dataDir, "events.json"), "utf8"));
const townsData = JSON.parse(fs.readFileSync(path.join(dataDir, "towns.json"), "utf8"));
const goodsData = JSON.parse(fs.readFileSync(path.join(dataDir, "goods.json"), "utf8"));
const economyData = JSON.parse(fs.readFileSync(path.join(dataDir, "economy.json"), "utf8"));
const wagonsPath = path.join(dataDir, "wagons.json");
const wagonsData = fs.existsSync(wagonsPath)
  ? JSON.parse(fs.readFileSync(wagonsPath, "utf8"))
  : [
      {
        id: "buckboard",
        name: "Buckboard",
        capacity: 600,
        speed_mph: 8,
        durability: 100,
        guard_slots: 1,
        cost: 0,
        unlock_level: 1,
        terrain_mult: { plains: 1.1, desert: 0.9, mountain: 0.6, forest: 0.8, river: 0.85 },
      },
    ];

const catalog = {
  events: eventsData,
  towns: townsData,
  goods: goodsData,
  economy: economyData,
  wagons: wagonsData,
};

stateMod.init(catalog);
travel.init(catalog);
eventsMod.init(catalog);

// 1. rollEvents schedules events within trip window matching destination terrain
{
  const mountainTown = townsData.find((t) => t.terrain === "mountain") || townsData[1];
  const originTown = townsData.find((t) => t.id !== mountainTown.id) || townsData[0];

  let foundEvent = null;
  for (let seed = 1; seed <= 50; seed++) {
    const s = stateMod.newGame(seed);
    s.wagons[0].location = originTown.id;
    const t0 = 1_700_000_000_000;
    const tripRes = travel.startTrip(s, s.wagons[0].uid, mountainTown.id, t0);
    assert.equal(tripRes.ok, true);

    const rolled = eventsMod.rollEvents(s, s.wagons[0].uid, t0, mulberry32(seed));
    assert.ok(Array.isArray(rolled));
    assert.deepEqual(s.wagons[0].trip.events, rolled);

    for (const ev of rolled) {
      assert.ok(ev.trigger_ms >= t0 && ev.trigger_ms <= tripRes.etaMs);
      const def = eventsData.find((d) => d.id === ev.id);
      assert.ok(def, `Unknown rolled event id ${ev.id}`);
      assert.ok(
        def.terrains.includes(mountainTown.terrain),
        `Event ${ev.id} not valid for terrain ${mountainTown.terrain}`
      );
      foundEvent = ev;
    }
  }
  assert.ok(foundEvent, "Expected at least one rolled event across 50 seeds");
}

// 2. applyEvent applies damage, outlaw_strength, and appends to state.log
{
  const s = stateMod.newGame(999);
  const startHp = s.wagons[0].hp;
  const damageOutlawDef = eventsData.find(
    (e) => e.type === "outlaw" && e.effects && e.effects.damage && e.effects.outlaw_strength
  ) || eventsData.find((e) => e.effects && e.effects.damage);

  assert.ok(damageOutlawDef, "Expected an event with damage in events.json");

  const res = eventsMod.applyEvent(s, s.wagons[0].uid, {
    id: damageOutlawDef.id,
    name: damageOutlawDef.name,
    effects: { ...damageOutlawDef.effects },
  });

  assert.equal(typeof res.log, "string");
  assert.ok(res.log.length > 0);
  assert.ok(s.log.includes(res.log));
  assert.equal(s.wagons[0].hp, Math.max(0, startHp - Math.round(damageOutlawDef.effects.damage)));
}
