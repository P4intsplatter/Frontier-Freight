import assert from 'node:assert/strict';
import { build, ageClass, FRESH_MS, STALE_MS, LIVE_MS } from '../src/ledger.js';
import * as status from '../src/status.js';

const goods = [{ id: 'a', name: 'A', category: 'food' }, { id: 'b', name: 'B', category: 'ore' }];
const names = (id) => id.toUpperCase();
// [buy, sell, stock, flag]
const state = { seen: {
  x: { at_ms: 1000, st: 'normal', g: { a: [10, 6, 5, 0], b: [30, 20, 0, 0] } },
  y: { at_ms: 900000, st: 'boom', g: { a: [8, 9, 5, 1], b: [25, 22, 3, 0] } },
  z: { at_ms: 900000, st: 'bust', g: { a: [8, 7, 0, 2] } },
} };
const L = build(state, goods, names, 1000000, 'all');

assert.deepEqual(L.cols.map((c) => c.id), ['x', 'y', 'z'], 'columns keep the order towns were first visited');
assert.deepEqual(L.cols.map((c) => c.ageClass), ['stale', 'fresh', 'fresh']);
assert.equal(L.cols[1].st, 'boom');
const a = L.rows[0].cells, b = L.rows[1].cells;

// best buy: lowest price among towns with stock. z has 8 too but nothing for sale, so only y is marked.
assert.equal(a.y.bestBuy, true);
assert.equal(a.z.bestBuy, false, 'a town with no stock cannot be the best place to buy');
assert.equal(a.x.bestBuy, false);
// best sell: highest sell price seen
assert.equal(a.y.bestSell, true);
assert.equal(a.x.bestSell, false);
// ties are all marked
const tie = build({ seen: { p: { at_ms: 0, g: { a: [5, 9, 3, 0] } }, q: { at_ms: 0, g: { a: [5, 9, 3, 0] } } } }, goods, names, 0);
assert.ok(tie.rows[0].cells.p.bestBuy && tie.rows[0].cells.q.bestBuy && tie.rows[0].cells.p.bestSell && tie.rows[0].cells.q.bestSell);
// good b: x has none in stock, so y is the only buy candidate: no comparison, no mark
assert.equal(b.y.bestBuy, false, 'one candidate is not a comparison');
assert.equal(b.y.bestSell, true);
// a good a town has no entry for is null, not a mark
assert.equal(b.z, null);
// flags
assert.equal(a.y.flag, 'boom');
assert.equal(a.z.flag, 'bust');
assert.equal(a.x.flag, null);

// a single seen town never gets "best" marks
const one = build({ seen: { x: state.seen.x } }, goods, names, 2000);
assert.ok(one.rows.every((r) => !r.cells.x.bestBuy && !r.cells.x.bestSell));

// category filter and empty state
assert.deepEqual(build(state, goods, names, 0, 'ore').rows.map((r) => r.good.id), ['b']);
assert.equal(build({ seen: {} }, goods, names, 0).cols.length, 0);
assert.equal(build({}, goods, names, 0).cols.length, 0);

// age classes
assert.equal(ageClass(0), 'live'); assert.equal(ageClass(LIVE_MS), 'fresh');
assert.equal(ageClass(FRESH_MS), 'aging'); assert.equal(ageClass(STALE_MS), 'stale');

// status.goodFlag mirrors the town rules, per good
status.init({ towns: [{ id: 't', tags: [] }], goods: [{ id: 'ore1', category: 'ore' }, { id: 'f', category: 'food' }] });
const st = { lastTick_ms: 10, towns: { t: { shock: { ore1: { mult: 0.6, until_ms: 99 }, f: { mult: 1.6, until_ms: 99 } } } } };
assert.equal(status.goodFlag(st, 't', 'ore1', 10), 'boom');
assert.equal(status.goodFlag(st, 't', 'f', 10), 'bust');
assert.equal(status.goodFlag(st, 't', 'f', 100), null, 'expired shocks do not flag');
assert.equal(status.goodFlag(st, 't', 'other', 10), null);
console.log('ledger.test.js OK');
