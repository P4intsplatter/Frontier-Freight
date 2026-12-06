import assert from 'node:assert/strict';
import { build, recentTowns, holdings, ageClass, FRESH_MS, STALE_MS, LIVE_MS } from '../src/ledger.js';

const goods = [{ id: 'a', name: 'A', category: 'food' }, { id: 'b', name: 'B', category: 'ore' }, { id: 'c', name: 'C', category: 'food' }];
const names = (id) => id.toUpperCase();
// seen tuple = [buy, sell, stock, reserved]
const state = { seen: {
  x: { at_ms: 1000, st: 'normal', g: { a: [10, 6, 5, 0], b: [30, 20, 0, 0], c: [99, 52, 7, 0] } },
  y: { at_ms: 900000, st: 'boom', g: { a: [8, 9, 5, 0], b: [25, 22, 3, 0], c: [120, 60, 4, 0] } },
  z: { at_ms: 900000, st: 'bust', g: { a: [8, 7, 0, 0] } },
} };
const L = build(state, goods, names, 1000000, 'all');

assert.deepEqual(L.cols.map((c) => c.id), ['x', 'y', 'z'], 'columns keep the order towns were first visited');
assert.deepEqual(L.cols.map((c) => c.ageClass), ['stale', 'fresh', 'fresh']);
assert.equal(L.cols[1].st, 'boom');
const a = L.rows[0].cells, b = L.rows[1].cells, c = L.rows[2].cells;

// good buy: the lowest buy seen (towns with stock only) AND some seen sell price is higher than it
assert.equal(a.y.goodBuy, true, 'lowest buy of a is 8 at y, and a sells for 9 at y');
assert.equal(a.z.goodBuy, false, 'z has none to sell, so it cannot be the good place to buy');
assert.equal(a.x.goodBuy, false);
// good sell: the highest sell seen, with a cheaper buy somewhere
assert.equal(a.y.goodSell, true);
assert.equal(a.x.goodSell, false);

// THE BUG REPORT: a buy that nothing you have seen pays more for is not a good buy, however low it is.
// c: lowest buy is 99, the best sell anywhere is 60, so there is no profit and nothing is marked.
assert.ok(!c.x.goodBuy && !c.y.goodBuy && !c.x.goodSell && !c.y.goodSell, 'no profit seen: no marks at all');

// b: x has none in stock, y is the only buy (25) and the best sell is 22 < 25, so still nothing
assert.ok(!b.x.goodBuy && !b.y.goodBuy && !b.y.goodSell);

// a profit can exist with a single town selling it, so one buy candidate can be marked
const solo = build({ seen: { p: { at_ms: 0, g: { a: [5, 3, 4, 0] } }, q: { at_ms: 0, g: { a: [90, 40, 0, 0] } } } }, goods, names, 0);
assert.equal(solo.rows[0].cells.p.goodBuy, true, 'buy 5 here, sells for 40 where you have seen it');
assert.equal(solo.rows[0].cells.q.goodSell, true, 'sell 40 at q beats the 5 you can buy it for at p');
assert.equal(solo.rows[0].cells.q.goodBuy, false, 'q has none for sale');

// ties are all marked
const tie = build({ seen: { p: { at_ms: 0, g: { a: [5, 9, 3, 0] } }, q: { at_ms: 0, g: { a: [5, 9, 3, 0] } } } }, goods, names, 0);
assert.ok(tie.rows[0].cells.p.goodBuy && tie.rows[0].cells.q.goodBuy && tie.rows[0].cells.p.goodSell && tie.rows[0].cells.q.goodSell);
// a good a town has no entry for is null, not a mark
assert.equal(b.z, null);

// category filter and empty state
assert.deepEqual(build(state, goods, names, 0, 'ore').rows.map((r) => r.good.id), ['b']);
assert.equal(build({ seen: {} }, goods, names, 0).cols.length, 0);
assert.equal(build({}, goods, names, 0).cols.length, 0);

// two-town view: columns are the chosen towns, in the chosen order; marks are still judged against every town
const pair = build(state, goods, names, 1000000, 'all', ['z', 'x']);
assert.deepEqual(pair.cols.map((c) => c.id), ['z', 'x']);
assert.deepEqual(pair.visited.map((c) => c.id), ['x', 'y', 'z'], 'the pickers can offer every visited town');
assert.equal(pair.rows[0].cells.y, undefined, 'only chosen towns get cells');
assert.ok(pair.rows[0].cells.z.goodBuy === false && pair.rows[0].cells.x.goodSell === false);
assert.deepEqual(build(state, goods, names, 1000000, 'all', ['x', 'nowhere']).cols.map((c) => c.id), ['x'], 'unknown towns are ignored');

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
console.log('ledger.test.js OK');
