const test = require('node:test'),
  assert = require('node:assert/strict');
require('../ui/trends.js');
require('../ui/audit.js');
require('../ui/feedback52.js');
const E = globalThis.Evidence52;
const replay = (d, cutoff, opts = {}) => E.assess(d, { ...E.defaults(d), cutoff, ...opts });
function local(raw) {
  const p = Trends.parse(raw);
  return E.fromTable(p, MeasurementReview.autoMap(p), 'local');
}
test('Do not infer goal success when proxies improve but observed outcome declines', () => {
  const d = local('round,id,x,y\n1,a,1,7\n1,b,2,8\n1,c,3,9\n2,d,3,1\n2,e,5,2\n2,f,8,3');
  const a = replay(d, 2, { limit: 6 });
  assert.equal(a.active, 'divergence');
  assert.deepEqual(
    a.history.map((h) => h.passes),
    [3, 0],
  );
});
test('Import grouping and percent scaling, explicit cutoff, no hidden target imputation', () => {
  const d = local('enzyme,batch,round,id,x,y\nX,A,R1,a,0,\nX,A,R2,b,0,9%\nY,A,R2,b,0,98%');
  assert.equal(d.rows.length, 2);
  assert.equal(d.rows[1].values.m0, 9);
  assert.equal(replay(d, 1, { limit: 0 }).history[0].passes, null);
  assert.equal(replay(d, 2, { limit: 10 }).history[1].passes, 0);
  assert.throws(() => replay(d, 0));
});
test('Paired legacy evaluation uses common held-out measurements, never fills missing scores', () => {
  const d = local('id,x,y,f1,f2\na,4,3,3,1\nb,3,2,2,2\nc,2,1,1,3\nd,1,4,0,');
  const b = replay(d, 1, { scores: ['m2', 'm3'] }).history[0].bench;
  assert.equal(b.common, 3);
  assert.deepEqual(
    b.scores.map((s) => s.rho),
    [1, -1],
  );
  assert.throws(() => replay(d, 1, { scores: ['m0'] }));
});
test('An ambiguous period and a duplicate ID fail closed', () => {
  assert.throws(() => local('round,id,x,y\n3,b,1,5\n3,b,3,4'));
  assert.throws(() => local('round,id,x,y\n2025-03-02,b,1,5'));
});

test('An entirely blank outcome column remains unmeasured', () => {
  const p = E.parse('id,round,x,y\n1,1,1,\n2,1,2,');
  const d = E.fromTable(p, MeasurementReview.autoMap(p), 'initial');
  assert.equal(replay(d, 1).active, 'missing');
});
