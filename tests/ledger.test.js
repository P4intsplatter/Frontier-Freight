import assert from 'node:assert/strict';
import { build, recentTowns, holdings, ageClass, FRESH_MS, STALE_MS, LIVE_MS } from '../src/ledger.js';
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

// two-town view: columns are the chosen towns, in the chosen order; marks are still judged against every town
const pair = build(state, goods, names, 1000000, 'all', ['z', 'x']);
assert.deepEqual(pair.cols.map((c) => c.id), ['z', 'x']);
assert.deepEqual(pair.visited.map((c) => c.id), ['x', 'y', 'z'], 'the pickers can offer every visited town');
assert.equal(pair.rows[0].cells.x.bestBuy, false);
assert.equal(pair.rows[0].cells.y, undefined, 'only chosen towns get cells');
const pair2 = build(state, goods, names, 1000000, 'all', ['x', 'nowhere']);
assert.deepEqual(pair2.cols.map((c) => c.id), ['x'], 'unknown towns are ignored');
// y holds the best buy and best sell for good a but is not shown: x and z show no ring, which is the only hint
assert.ok(pair.rows[0].cells.z.bestBuy === false && pair.rows[0].cells.x.bestSell === false);

// last two visited = the two most recently seen towns
assert.deepEqual(recentTowns(state, 2), ['z', 'y'], 'tie on time goes to the later entry');
assert.deepEqual(recentTowns({ seen: { a: { at_ms: 5, g: {} }, b: { at_ms: 9, g: {} }, c: { at_ms: 7, g: {} } } }, 2), ['b', 'c']);
assert.deepEqual(recentTowns({ seen: { a: { at_ms: 5, g: {} } } }, 2), ['a'], 'one town visited');
assert.deepEqual(recentTowns({}, 2), []);

// holdings: carried goods across wagons with a quantity-weighted average price paid
const hs = { wagons: [
  { cargo: { a: 10, b: 4 }, cost: { a: 6 } },
  { cargo: { a: 30 }, cost: { a: 10 } },
  { cargo: { b: 2 } },                       // cargo from before purchases were tracked
  { cargo: { c: 0 } },
] };
const h = holdings(hs);
assert.equal(h.a.qty, 40);
assert.equal(h.a.avg, (10 * 6 + 30 * 10) / 40);
assert.equal(h.b.qty, 6);
assert.equal(h.b.avg, null, 'no record = unknown, not zero');
assert.equal(h.c, undefined, 'zero quantity is not held');
assert.deepEqual(holdings({}), {});

// "in my wagons" filter, combined with the category filter
const held = { ...state, wagons: [{ cargo: { b: 3 }, cost: { b: 12 } }] };
const only = build(held, goods, names, 1000000, 'all', null, { onlyHeld: true });
assert.deepEqual(only.rows.map((r) => r.good.id), ['b']);
assert.equal(only.rows[0].held.avg, 12);
assert.equal(only.heldCount, 1);
assert.equal(build(held, goods, names, 1000000, 'food', null, { onlyHeld: true }).rows.length, 0);
assert.equal(build(held, goods, names, 1000000, 'all').rows.find((r) => r.good.id === 'a').held, null, 'rows carry held only for goods you have');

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
