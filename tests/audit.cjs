const { test } = require('node:test'),
  assert = require('node:assert/strict');
require('../ui/trends.js');
require('../ui/audit.js');
const { parse } = Trends,
  { partition, append, autoMap } = MeasurementReview;
const base = parse(
  'enzyme,batch,round,id,q,r\nA,B1,R1,001,3,7%\nA,B1,R1,1,1,3%\nA,B1,R1,02,2,5%\nA,B2,R1,001,2,\nB,B1,R1,001,,9%',
);
const map = autoMap(base);
test('Group-local IDs, leading zeros and isolated missing data', () => {
  const groups = partition(base, map);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].groups[0].rho, 1);
  assert.equal(groups[1].groups[0].ny, 0);
  assert.equal(groups[2].groups[0].nx, 0);
  assert.equal(groups[2].groups[0].medianX, null);
  assert.equal(groups[1].issues[0].id, '001');
  assert.equal(groups[0].rows[1].id, '1');
});
test('Reordered BOM TSV, new round, no mutation on input', () => {
  const upd = append(base, '\uFEFFr\tid\tq\tround\tbatch\tenzyme\n\t0003\t12\tR2\tB1\tA', map);
  assert.equal(upd.count, 1);
  assert.equal(base.rows.length, 5);
  const g = upd.summary[0].groups[1];
  assert.equal(g.label, 'R2');
  assert.equal(g.n, 1);
  assert.equal(g.ny, 0);
  assert.equal(g.medianY, null);
  assert.equal(g.rho, null);
});
test('Duplicate, inconsistent percent format, missing header and missing batch reject cleanly', () => {
  const before = JSON.stringify(base);
  for (const text of ['A,B1,R1,001,3,7%', 'A,B1,R2,001,3,0.07', 'A,,R2,001,3,7%'])
    assert.throws(() => append(base, 'enzyme,batch,round,id,q,r\n' + text, map));
  assert.throws(() => append(base, 'id,round,q,r\nZ,R2,2,3%', map));
  assert.equal(JSON.stringify(base), before);
});
test('Groups keep their own chronological appearance', () => {
  const upd = append(
    base,
    'enzyme,batch,round,id,q,r\nB,B1,R7,001,2,4%\nA,B1,R3,001,6,9%\nB,B1,R4,001,4,8%',
    map,
  );
  assert.deepEqual(
    upd.summary[2].groups.map((g) => g.label),
    ['R1', 'R7', 'R4'],
  );
  assert.deepEqual(
    upd.summary[0].groups.map((g) => g.label),
    ['R1', 'R3'],
  );
});
test('Chinese headers and mapping', () => {
  const parsed = parse('酶名称,实验批次,轮次,样本编号,数值A,数值B\nA,甲,R1,01,3,7');
  const m = autoMap(parsed);
  assert.equal(m.enzyme, '酶名称');
  assert.equal(m.batch, '实验批次');
  assert.equal(m.id, '样本编号');
  assert.throws(() => partition(parsed, { ...m, enzyme: m.batch }));
});
