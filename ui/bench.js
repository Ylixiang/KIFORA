/* Paired retrospective evaluation of supplied scalar observations and scores.
 * CIs describe sampling of observed groups, conditional on the supplied scores. */
const HistoricalBench = (() => {
  'use strict';
  const finite = Number.isFinite;
  const array = (v) => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView));

  // Mirror the table reader's notation. A blank is never an observed zero.
  function read(values, check) {
    let percent;
    const numbers = Array.from(values, (v) => {
      if (v == null || (typeof v === 'number' && !finite(v))) return null;
      check(typeof v === 'string' || typeof v === 'number', '数值列格式有误。', 'Invalid numeric field.');
      const text = String(v).trim().replace(/^−/, '-').replace(/％$/, '%');
      if (/^(?:|na|n\/a|nan|null|[-–—.])$/i.test(text)) return null;
      const pct = text.endsWith('%');
      check(
        percent === undefined || pct === percent,
        '同列百分号用法需一致。',
        'Use consistent percent notation within each column.',
      );
      percent = pct;
      const raw = pct ? text.slice(0, -1).trimEnd() : text;
      check(
        /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) && finite(Number(raw)),
        '请检查数值格式。',
        'Invalid or out-of-range value.',
      );
      return Number(raw);
    });
    return { numbers, percent };
  }

  // Pre-sort each column once. The multiplicity of a row in a bootstrap
  // sample changes both the rank and the tie size. Recompute both every draw.
  function ranker(values) {
    const n = values.length;
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
    const ends = [];
    for (let i = 1; i <= n; i++) {
      if (i === n || values[order[i]] !== values[order[i - 1]]) ends.push(i);
    }
    const ranks = new Float64Array(n);
    return (weights, count) => {
      let start = 0,
        prior = 0,
        norm = 0;
      for (const end of ends) {
        let size = 0;
        for (let i = start; i < end; i++) size += weights[order[i]];
        const mid = prior + (size - count) / 2;
        for (; start < end; start++) ranks[order[start]] = mid;
        norm += size * mid * mid;
        prior += size;
      }
      return { ranks, norm };
    };
  }
  function correlation(a, b, weights) {
    if (!a.norm || !b.norm) return null;
    let dot = 0;
    for (let i = 0; i < weights.length; i++) dot += a.ranks[i] * b.ranks[i] * weights[i];
    return Math.max(-1, Math.min(1, dot / Math.sqrt(a.norm * b.norm)));
  }

  // Stable scaled residuals avoid overflowing squared sums. Null denotes an
  // undefined metric (empty sample, constant y for R², or unrepresentable result).
  function errors(y, p, comparable) {
    const n = y.length;
    if (!comparable || !n) return { mae: null, rmse: null, bias: null, r2: null };
    const residual = p.map((value, i) => value - y[i]);
    const overflow = residual.some((d) => !finite(d));
    const maxAbs = (values) => Math.max(...values.map(Math.abs)) || 1;
    const scale = overflow ? Math.max(maxAbs(y), maxAbs(p)) : maxAbs(residual);
    const yscale = maxAbs(y);
    let absolute = 0,
      squared = 0,
      signed = 0,
      mean = 0,
      sst = 0;
    for (let i = 0; i < n; i++) {
      const d = overflow ? p[i] / scale - y[i] / scale : residual[i] / scale;
      absolute += Math.abs(d);
      squared += d * d;
      signed += d;
      const delta = (y[i] - y[0]) / yscale;
      const centered = finite(delta) ? delta : y[i] / yscale - y[0] / yscale;
      const dif = centered - mean;
      mean += dif / (i + 1);
      sst += dif * (centered - mean);
    }
    const safe = (value) => (finite(value) ? value : null);
    return {
      mae: safe((absolute / n) * scale),
      rmse: safe(Math.sqrt(squared / n) * scale),
      bias: safe((signed / n) * scale),
      r2: !(sst > 0)
        ? null
        : squared === 0
          ? 1
          : safe(1 - (Math.sqrt(squared / sst) * (scale / yscale)) ** 2),
    };
  }

  // Deterministic Mulberry32 stream. Each draw uses the same resampled
  // clusters for every model, including each pairwise difference.
  function rng(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let v = Math.imul(seed ^ (seed >>> 15), seed | 1);
      v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
      return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
    };
  }

  function interval(row, draws) {
    const sample = new Float64Array(draws);
    row.valid = 0;
    row.ci = null;
    return {
      add(value) {
        if (value !== null) sample[row.valid++] = value;
      },
      finish() {
        if (row.valid < Math.max(100, 0.8 * draws)) return;
        sample.subarray(0, row.valid).sort();
        function quantile(p) {
          const index = p * (row.valid - 1),
            lo = Math.floor(index);
          return sample[lo] + (index - lo) * (sample[Math.ceil(index)] - sample[lo]);
        }
        row.ci = [quantile(0.025), quantile(0.975)];
      },
    };
  }

  function evaluate(observed, predictions, options = {}) {
    const { groups, draws: request = 1000, seed = 42, comparable = false, lang = 'zh' } = options;
    function check(ok, zh, en) {
      if (!ok) throw new Error(lang === 'en' ? en : zh);
    }
    check(
      array(observed) && observed.length <= 5000,
      '实测列最多支持 5,000 行。',
      'Supply up to 5,000 observations.',
    );
    const total = observed.length,
      clustered = groups != null;
    check(
      predictions && typeof predictions === 'object' && !array(predictions),
      '请提供预测列。',
      'Provide a map of model scores.',
    );
    const names = Object.keys(predictions);
    check(
      names.length > 0 && names.length <= 16 && names.every((k) => k.trim()),
      '请选择 1 至 16 个有名称的模型。',
      'Select 1 to 16 named models.',
    );
    check(
      Number.isSafeInteger(request) &&
        request >= 0 &&
        Number.isInteger(seed) &&
        seed >= 0 &&
        seed <= 0xffffffff &&
        typeof comparable === 'boolean',
      '重采样设置有误。',
      'Invalid bootstrap options.',
    );
    check(
      !clustered || (array(groups) && groups.length === total),
      '分组列与实测列长度不符。',
      'Group and observation lengths differ.',
    );
    const obs = read(observed, check);
    const scores = names.map((name) => {
      const raw = predictions[name];
      check(
        array(raw) && raw.length === total,
        '预测列与实测列长度不符。',
        'Score and observation lengths differ.',
      );
      const column = read(raw, check);
      check(
        !comparable ||
          obs.percent === undefined ||
          column.percent === undefined ||
          column.percent === obs.percent,
        '比较绝对误差时请统一实测与预测的百分号用法。',
        'For absolute errors, match percent notation across observations and predictions.',
      );
      return column.numbers;
    });
    const measured = obs.numbers.filter(finite).length;
    const keys = new Map(),
      cluster = [],
      included = [];
    for (let i = 0; i < total; i++) {
      if (!finite(obs.numbers[i]) || !scores.every((s) => finite(s[i]))) continue;
      const id = clustered ? groups[i] : i;
      if (id == null || (typeof id === 'number' && !finite(id))) continue;
      check(typeof id === 'number' || typeof id === 'string', '请检查分组标签。', 'Invalid group label.');
      const key = String(id).trim();
      if (!key) continue;
      if (!keys.has(key)) keys.set(key, keys.size);
      cluster.push(keys.get(key));
      included.push(i);
    }
    const common = included.length,
      units = keys.size;
    const draws =
      units < 3 ? 0 : Math.min(request, 10000, Math.floor(20000000 / (common * (names.length + 1))));
    const subset = (column) => included.map((i) => column[i]);
    const y = subset(obs.numbers),
      cols = scores.map(subset);
    const sortY = ranker(y),
      sortX = cols.map(ranker);
    const weights = new Uint32Array(common).fill(1);
    function correlations(count) {
      const ref = sortY(weights, count);
      return sortX.map((sort) => correlation(ref, sort(weights, count), weights));
    }
    const rho = correlations(common);
    const models = names.map((name, j) => {
      const n = scores[j].reduce((k, v, i) => k + Number(finite(v) && finite(obs.numbers[i])), 0);
      return {
        name,
        n,
        coverage: measured ? n / measured : null,
        rho: rho[j],
        ...errors(y, cols[j], comparable),
      };
    });
    const pairs = [],
      indices = [];
    const diff = (a, b) => (a === null || b === null ? null : a - b);
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        pairs.push({ a: names[i], b: names[j], delta: diff(rho[i], rho[j]) });
        indices.push([i, j]);
      }
    }
    const modelIntervals = models.map((row) => interval(row, draws));
    const pairIntervals = pairs.map((row) => interval(row, draws));
    const counts = new Uint32Array(units),
      random = rng(seed);
    for (let b = 0; b < draws; b++) {
      counts.fill(0);
      for (let k = 0; k < units; k++) counts[Math.floor(random() * units)]++;
      let count = 0;
      for (let i = 0; i < common; i++) {
        weights[i] = counts[cluster[i]];
        count += weights[i];
      }
      const values = correlations(count);
      modelIntervals.forEach((s, i) => s.add(values[i]));
      indices.forEach(([i, j], k) => pairIntervals[k].add(diff(values[i], values[j])));
    }
    for (const stream of [...modelIntervals, ...pairIntervals]) stream.finish();
    return {
      total,
      observed: measured,
      common,
      groups: units,
      clustered,
      comparable,
      draws,
      seed,
      models,
      pairs,
    };
  }
  return Object.freeze({ evaluate });
})();
if (typeof window !== 'undefined') window.HistoricalBench = HistoricalBench;
if (typeof module !== 'undefined' && module.exports) module.exports = HistoricalBench;
