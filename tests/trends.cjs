'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
require('../ui/trends.js');
const { parse, analyze } = globalThis.Trends;
const cfg = { id: 'sample', round: 'period', x: 'time', y: 'length', dx: 'max', dy: 'max' };
const frame = (data) => parse('sample,period,time,length\n' + data, 'en');
const read = (data, options = {}) => analyze(frame(data), { ...cfg, ...options }, 'en');

test('offline script binds to window', () => {
  const context = { window: {} };
  const source = fs.readFileSync(path.join(__dirname, '../ui/trends.js'), 'utf8');
  assert.doesNotMatch(source, /<\/script/i);
  vm.runInNewContext(source, context);
  assert.equal(typeof context.window.Trends.parse, 'function');
  assert.equal(typeof context.window.Trends.analyze, 'function');
});

test('UTF-8 BOM, escaped quotes, CRLF, quoted cells and embedded delimiters', () => {
  const parsed = parse(
    '\ufeff"object,name",size,value,note\r\n"test,""A""",250,1e2,"a\nb"\r\n\r\n002,+1,.2,"x,y"\r\n',
  );
  assert.deepEqual(parsed.headers, ['object,name', 'size', 'value', 'note']);
  assert.deepEqual(parsed.numeric, ['size', 'value']);
  assert.deepEqual(parsed.rows[0], { 'object,name': 'test,"A"', size: '250', value: '1e2', note: 'a\nb' });
  assert.equal(parsed.rows[1]['object,name'], '002');
});

test('TSV with percentages in points, no round, reserved column labels', () => {
  const parsed = parse('\n__proto__\tconstructor\tmean\r\n"01\tA"\t92%\t−.2\r\n02\t0.5％\t0');
  const r = analyze(parsed, { id: '__proto__', x: 'constructor', y: 'mean' }, 'en');
  assert.equal(r.total, 2);
  assert.deepEqual(r.groups[0], {
    label: 'All records',
    n: 2,
    nx: 2,
    ny: 2,
    paired: 2,
    rho: null,
    discordant: 1,
    comparable: 1,
    medianX: 46.25,
    medianY: -0.1,
    points: [
      { id: '01\tA', x: 92, y: -0.2 },
      { id: '02', x: 0.5, y: 0 },
    ],
  });
});

test('separate denominators, missing records and first-seen round order', () => {
  const r = read('a,Q2,0,1\nb,Q1,2,NA\nc,Q2,,3\na,Q1,1,.\nd,Q2,null,null\ne,Q2,-8,N/A\nf,Q2,5,-4');
  assert.equal(r.total, 7);
  assert.deepEqual(r.groups, [
    {
      label: 'Q2',
      n: 5,
      nx: 3,
      ny: 3,
      paired: 2,
      rho: null,
      discordant: 1,
      comparable: 1,
      medianX: 0,
      medianY: 1,
      points: [
        { id: 'a', x: 0, y: 1 },
        { id: 'f', x: 5, y: -4 },
      ],
    },
    {
      label: 'Q1',
      n: 2,
      nx: 2,
      ny: 0,
      paired: 0,
      rho: null,
      discordant: 0,
      comparable: 0,
      medianX: 1.5,
      medianY: null,
      points: [],
    },
  ]);
});

test('Spearman uses average tied ranks, skips ties for pair counts and honors direction', () => {
  const data = 'a,1,1,4\nb,1,2,3\nc,1,2,3\nd,1,4,1\ne,1,4,2';
  for (const dx of ['min', 'max'])
    for (const dy of ['min', 'max']) {
      const g = read(data, { dx, dy }).groups[0];
      assert.equal(g.comparable, 8);
      assert.equal(g.discordant, dx === dy ? 8 : 0);
      // centered ranks X = -2,-.5,-.5,1.5,1.5 ; Y = 2,.5,.5,-2,-1
      assert.ok(Math.abs(g.rho - ((dx === dy ? -1 : 1) * 9) / Math.sqrt(9 * 9.5)) < 1e-12);
    }
  const tied = read('a,1,2,1\nb,1,2,3\nc,1,2,4').groups[0];
  assert.equal(tied.rho, null);
  assert.equal(tied.comparable, 0);
  assert.equal(read('a,1,1,1\nb,1,2,2\nc,1,3,3').groups[0].rho, 1);
});

test('empty labels, malformed syntax, duplicates, non-numeric and mixed units reject safely', () => {
  const errors = [
    '',
    'a;b\n1;2',
    'a,b\n1',
    'a,b\n1,2,3',
    'a,,c\n1,2,3',
    'a, a\n1,2',
    'a,b\n"abc,2',
    'a,b\n"abc"x,2',
    'a,b\n1\u0000,2',
    'a,b\n',
  ];
  for (const s of errors) {
    assert.throws(
      () => parse(s, 'en'),
      (e) => !/[\u4e00-\u9fa5]/.test(e.message),
    );
    assert.throws(() => parse(s, 'zh'), /[\u4e00-\u9fa5]/);
  }
  assert.throws(() => read('a,1,1,2\na,1,3,3'), /repeats/);
  assert.throws(() => read('a,1,1,2\n a  ,1 ,3,3'), /repeats/);
  assert.throws(() => read('a,,1,5'), /lacks/);
  assert.throws(() => read(',1,1,5'), /lacks/);
  assert.throws(() => read('a,1,1,2', { y: 'time' }), /distinct/);
  assert.throws(() => read('a,1,1,2', { dx: 'positive' }), /direction/);
  for (const cell of ['1%', 'NaN', 'Infinity', '1e345', '0x10', '4abc', '20 kg']) {
    assert.throws(() => read('a,1,2,4\nb,1,' + cell + ',3'), /numeric/);
  }
});

test('limits for text size, row count, column count and group count', () => {
  assert.throws(() => parse('a'.repeat(2000001), 'en'), /2,000,000/);
  assert.throws(() => frame('a,1,1,1\n'.repeat(5001)), /5,000/);
  assert.throws(() => parse(Array.from({ length: 65 }, (_, i) => 'c' + i).join(',') + '\n1,2', 'en'), /64/);
  assert.throws(() => read(Array.from({ length: 101 }, (_, i) => 'a,' + i + ',1,1').join('\n')), /100/);
});
