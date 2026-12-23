'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate } = require('../ui/bench.js');

function close(actual, expected) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) < 1e-12,
    [actual, expected].join(' != '),
  );
}

test('standalone browser export and scalar error convention', () => {
  const script = fs.readFileSync(path.join(__dirname, '../ui/bench.js'), 'utf8');
  assert.doesNotMatch(script, /<\/script/i);
  const ctx = { window: {} };
  vm.runInNewContext(script, ctx);
  const {
    models: [m],
  } = ctx.window.HistoricalBench.evaluate([0, 2, 4], { x: [1, 3, 2] }, { comparable: true, draws: 0 });
  assert.equal(m.rho, 0.5);
  close(m.mae, 4 / 3);
  close(m.rmse, Math.sqrt(2));
  assert.equal(m.bias, 0);
  close(m.r2, 0.25);
  assert.equal(m.ci, null);
});

test('common complete cases only, independent coverage, missing group and no imputation', () => {
  const obs = ['0%', '2%', '3%', null, '', '5%', '8%', '10%'];
  const pred = { x: [1, 2, 3, 4, 5, null, 7, 8], y: [3, 2, 1, 0, 1, 2, 'N/A', -8] };
  const b = evaluate(obs, pred, { groups: ['a', 'b', 'c', 'd', 'e', 'e', 'g', ''] });
  assert.deepEqual([b.total, b.observed, b.common, b.groups], [8, 6, 3, 3]);
  assert.deepEqual(
    b.models.map((m) => m.n),
    [5, 5],
  );
  assert.deepEqual(
    b.models.map((m) => m.coverage),
    [5 / 6, 5 / 6],
  );
  assert.deepEqual(
    b.models.map((m) => m.rho),
    [1, -1],
  );
  assert.ok(b.models.every((m) => [m.mae, m.rmse, m.bias, m.r2].every((v) => v === null)));
  assert.equal(b.pairs[0].delta, 2);
  assert.equal(b.clustered, true);
  const pct = evaluate(['4％', '0%'], { x: ['2%', '0%'] }, { comparable: true }).models[0];
  assert.equal(pct.mae, 1);
  assert.equal(pct.bias, -1);
});

test('tied ranks and paired resampling agree with expanded-cluster Spearman reference', () => {
  const obs = Object.freeze([1, 1, 2, 3, 4, 4, 6]);
  const pred = { a: [1, 1, 1, 3, 2, 5, 4], b: [3, 3, 3, 2, 2, 1, 1] };
  const opts = { groups: ['A', 'A', 'B', 'B', 'C', 'D', 'E'], comparable: true, seed: 42, draws: 1000 };
  const b = evaluate(obs, pred, opts);
  assert.deepEqual(b, evaluate(obs, pred, opts));
  assert.equal(b.groups, 5);
  const [a, c] = b.models;
  // Independently computed using scipy.stats.spearmanr on expanded draws.
  close(a.rho, 0.8492077756084468);
  close(c.rho, -0.9237604307034012);
  close(a.r2, 0.5);
  close(c.r2, -1.4);
  assert.deepEqual([a.valid, c.valid, b.pairs[0].valid], [988, 976, 976]);
  close(a.ci[0], -0.3042903097250923);
  close(c.ci[1], -0.408248290463863);
  close(b.pairs[0].ci[0], 0.408248290463863);
  close(b.pairs[0].ci[1], 2);
  const same = evaluate(obs, { a: pred.a, b: pred.a.map((v) => v * 3 + 100) }, opts);
  assert.deepEqual(same.pairs[0].ci, [0, 0]);
});

test('degenerate samples do not produce invented intervals or undefined numbers', () => {
  const empty = evaluate([null, NaN, Infinity], { a: [1, 2, 3] }, { comparable: true });
  assert.deepEqual([empty.common, empty.groups, empty.observed, empty.draws], [0, 0, 0, 0]);
  assert.equal(empty.models[0].coverage, null);
  assert.equal(empty.models[0].mae, null);
  const constant = evaluate([1, 1, 1, 1], { a: [1, 1, 1, 1], b: [2, 3, 4, 5] }, { comparable: true });
  assert.equal(constant.models[0].r2, null);
  assert.equal(constant.models[1].rho, null);
  assert.equal(constant.pairs[0].delta, null);
  assert.equal(constant.pairs[0].ci, null);
  const uninformative = evaluate([1, 1, 1, 1, 2], { a: [1, 1, 1, 1, 2] });
  assert.ok(uninformative.models[0].valid < 800);
  assert.equal(uninformative.models[0].ci, null);
  const one = evaluate([1, 2, 3], { a: [3, 2, 1] }, { groups: ['g', 'g', 'g'] });
  assert.equal(one.models[0].rho, -1);
  assert.equal(one.models[0].ci, null);
});

test('extreme magnitudes do not contaminate scale-free statistics', () => {
  const x = new Float64Array([-1e308, 0, 1e308]);
  const a = evaluate(x, { a: [0, 0, 0] }, { comparable: true, draws: 0 }).models[0];
  assert.ok(Number.isFinite(a.rmse));
  close(a.rmse / 1e308, Math.sqrt(2 / 3));
  close(a.r2, 0);
  const reversed = evaluate(x, { a: [1e308, 0, -1e308] }, { comparable: true, draws: 0 }).models[0];
  assert.equal(reversed.rho, -1);
  close(reversed.r2, -3);
  const tiny = [0, Number.MIN_VALUE, Number.MIN_VALUE];
  assert.equal(evaluate(tiny, { a: tiny }, { comparable: true, draws: 0 }).models[0].r2, 1);
});

test('invalid inputs rejected and resampling work bounded', () => {
  for (const [y, p, o] of [
    [[1], {}, {}],
    [[1], { x: [false] }, {}],
    [[1], { a: ['0xf'] }, {}],
    [[1], { x: [1, 2] }, {}],
    [[1], { a: [1] }, { groups: [] }],
    [[1], { a: ['1%'] }, { comparable: true }],
    [[1], { a: [1] }, { draws: 1.5 }],
    [[1], { a: [1] }, { seed: -1 }],
    [[1], { a: [1] }, { comparable: 'false' }],
    [[1], { a: [1] }, { groups: [{}] }],
    [new Array(5001), { a: new Array(5001) }, {}],
  ])
    assert.throws(() => evaluate(y, p, o));
  const capped = evaluate([1, 2, 3], { a: [1, 2, 3] }, { draws: 1e9 });
  assert.equal(capped.draws, 10000);
});
