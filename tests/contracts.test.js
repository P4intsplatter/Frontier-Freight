import assert from 'node:assert/strict';
import fs from 'node:fs';
import { GAME_MIN_PER_REAL_SEC, mulberry32 } from '../src/config.js';
import * as contracts from '../src/contracts.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`../data/${n}.json`, import.meta.url), 'utf8'));
const data = {};
for (const n of ['towns', 'goods', 'wagons', 'contracts']) data[n] = load(n);
contracts.init(data);

const list = (x, k) => (Array.isArray(x) ? x : Array.isArray(x[k]) ? x[k] : Object.values(x));
const towns = list(data.towns, 'towns');
const goods = list(data.goods, 'goods');
const templates = list(data.contracts, 'contracts');

const mkState = () => ({
  version: 1, seed: 1, level: 1, xp: 0, skills: {},
  wagons: [{ uid: 'w1', type_id: 'buckboard', hp: 100, guards: 0, cargo: {}, cash: 500, location: 'omaha', trip: null }],
  towns: {}, contracts: { active: [], available: [] }, lastTick_ms: 0, log: [],
});

const NOW = 1_000_000;

// refresh fills available with resolved towns and correct prices
{
  const s = mkState();
  contracts.refresh(s, NOW, mulberry32(42));
  const av = s.contracts.available;
  assert.ok(av.length > 0 && av.length <= 6, 'fills available');
  assert.equal(new Set(av.map((c) => c.id)).size, av.length, 'unique ids');
  for (const c of av) {
    const tpl = templates.find((t) => t.id === c.tplId);
    const from = towns.find((t) => t.id === c.fromId);
    const to = towns.find((t) => t.id === c.toId);
    assert.ok(from && to && from.id !== to.id, 'towns resolved and distinct');
    if (tpl.from_tag && tpl.from_tag !== 'any') assert.ok(from.tags.includes(tpl.from_tag), 'from_tag matches');
    if (tpl.to_tag && tpl.to_tag !== 'any') assert.ok(to.tags.includes(tpl.to_tag), 'to_tag matches');
    const g = goods.find((x) => x.id === c.goodId);
    assert.equal(c.reward, Math.max(1, Math.round(g.base_price * c.qty * (tpl.reward_mult || 1))), 'price formula');
  }
  // refreshing again does not duplicate templates or overfill
  contracts.refresh(s, NOW, mulberry32(7));
  const tpls = s.contracts.available.map((c) => c.tplId);
  assert.equal(new Set(tpls).size, tpls.length, 'no duplicate templates');
}

// refresh is deterministic for the same rng seed
{
  const a = mkState(), b = mkState();
  contracts.refresh(a, NOW, mulberry32(5));
  contracts.refresh(b, NOW, mulberry32(5));
  assert.deepEqual(a.contracts, b.contracts);
}

// accept: sets deadline in real ms from game-days, enforces level
{
  const s = mkState();
  contracts.refresh(s, NOW, mulberry32(3));
  const c = s.contracts.available.find((x) => x.minLevel <= 1 && x.deadlineDays != null);
  if (c) {
    const days = c.deadlineDays;
    const r = contracts.accept(s, c.id, NOW);
    assert.equal(r.ok, true);
    const act = s.contracts.active.find((x) => x.id === c.id);
    assert.ok(act && !s.contracts.available.some((x) => x.id === c.id), 'moved to active');
    assert.equal(act.deadlineMs, NOW + (days * 1440 * 1000) / GAME_MIN_PER_REAL_SEC);
  }
  assert.equal(contracts.accept(s, 'nope', NOW).ok, false);

  const hi = mkState();
  hi.contracts.available.push({ id: 'hi', tplId: 'x', title: 'Hi', goodId: goods[0].id, qty: 1, fromId: towns[0].id, toId: towns[1].id, reward: 10, deadlineDays: 5, minLevel: 99 });
  const r = contracts.accept(hi, 'hi', NOW);
  assert.equal(r.ok, false);
  assert.equal(contracts.view(hi, NOW).available[0].locked, true);
}

// deliver: success, wrong place, missing cargo, expiry
{
  const s = mkState();
  const gid = goods[0].id;
  s.contracts.active.push({ id: 'a1', tplId: 't', title: 'Run', goodId: gid, qty: 3, fromId: 'omaha', toId: towns.find((t) => t.id !== 'omaha').id, reward: 120, deadlineDays: 5, minLevel: 1, deadlineMs: NOW + 100000 });
  const toId = s.contracts.active[0].toId;

  let r = contracts.deliver(s, 'w1', 'a1', NOW);
  assert.equal(r.ok, false, 'wrong town');

  s.wagons[0].location = toId;
  r = contracts.deliver(s, 'w1', 'a1', NOW);
  assert.equal(r.ok, false, 'no cargo');
  assert.equal(contracts.view(s, NOW).active[0].canDeliver, false);

  s.wagons[0].cargo = { [gid]: 5 };
  assert.equal(contracts.view(s, NOW).active[0].canDeliver, true);
  const cash = s.wagons[0].cash;
  r = contracts.deliver(s, 'w1', 'a1', NOW);
  assert.deepEqual([r.ok, r.reward], [true, 120]);
  assert.equal(s.wagons[0].cash, cash + 120);
  assert.equal(s.wagons[0].cargo[gid], 2);
  assert.equal(s.contracts.active.length, 0);

  // expiry
  s.contracts.active.push({ id: 'a2', tplId: 't2', title: 'Late', goodId: gid, qty: 1, fromId: 'omaha', toId, reward: 50, deadlineDays: 1, minLevel: 1, deadlineMs: NOW });
  r = contracts.deliver(s, 'w1', 'a2', NOW + 1);
  assert.equal(r.ok, false);
  assert.equal(s.contracts.active.length, 0, 'expired removed');
}

// refresh drops expired active contracts
{
  const s = mkState();
  s.contracts.active.push({ id: 'e', tplId: 'e', title: 'E', goodId: goods[0].id, qty: 1, fromId: 'a', toId: 'b', reward: 1, minLevel: 1, deadlineMs: NOW - 1 });
  contracts.refresh(s, NOW, mulberry32(1));
  assert.equal(s.contracts.active.length, 0);
}

// view shape
{
  const s = mkState();
  contracts.refresh(s, NOW, mulberry32(9));
  const v = contracts.view(s, NOW);
  assert.ok(Array.isArray(v.available) && Array.isArray(v.active));
  for (const c of v.available) {
    for (const k of ['id', 'title', 'goodId', 'qty', 'fromName', 'toName', 'reward', 'deadlineMs', 'minLevel', 'locked', 'canDeliver']) {
      assert.ok(k in c, `V has ${k}`);
    }
    assert.equal(typeof c.fromName, 'string');
    assert.equal(c.deadlineMs, null);
  }
}

console.log('contracts.test.js OK');
