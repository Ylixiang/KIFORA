/* Historical assessment. Reuse 4.2 parsing, rank statistics and matched score evaluation. */
(function (root) {
  'use strict';
  const by = (d, key) => d.metrics.find((m) => m.key === key);
  const set = (a) => [...new Set(a)];
  const num = Number.isFinite;
  const safeRound = (x) => Number.isSafeInteger(x) && x >= 1;
  function rounds(d) {
    return set(d.rows.map((r) => r.round)).sort((a, b) => a - b);
  }
  function slice(d, cutoff) {
    if (!safeRound(cutoff)) throw Error('invalid_cutoff');
    const rows = d.rows.filter((r) => r.round <= cutoff);
    if (!rows.length || rows.length > 5000 || rows.some((r) => !safeRound(r.round)))
      throw Error('invalid_cutoff');
    if (set(rows.map((r) => JSON.stringify([r.enzyme, r.batch]))).length !== 1)
      throw Error('mixed_batch');
    const roundNotes = Object.fromEntries(
      Object.entries(d.roundNotes || {}).filter(([k]) => +k <= cutoff),
    );
    return { ...d, rows, roundNotes, files: (d.files || []).filter((f) => f.round <= cutoff) };
  }
  function defaults(d) {
    return {
      target: d.metrics[0].key,
      proxy: d.metrics[1].key,
      cutoff: Math.max(...rounds(d)),
      goal: '',
      limit: null,
      scores: [],
      strategy: '',
    };
  }
  function parse(raw, lang) {
    // An explicitly empty outcome column is useful in an initial observation period.
    const a = root.Trends.parse(raw, lang);
    a.numeric = a.headers.filter(
      (k) =>
        a.numeric.includes(k) ||
        a.rows.every((row) => /^(?:|na|n\/a|null|[-–—.])$/i.test(row[k].trim())),
    );
    return a;
  }
  function fromTable(parsed, map, title, groupKey, lang = 'zh') {
    const t = (z, e) => (lang === 'en' ? e : z);
    const groups = root.MeasurementReview.partition(parsed, map, lang);
    const g = groups.find((g) => g.key === groupKey) || groups[0];
    if (!g || !map.x || !map.y) throw Error('invalid_field');
    const numeric = set([
      map.y,
      map.x,
      ...parsed.numeric.filter((k) => ![map.id, map.round, map.batch, map.enzyme].includes(k)),
    ]);
    if (numeric.length > 24)
      throw Error(t('请保留不超过 24 个数值列。', 'Keep at most 24 numeric columns.'));
    const parseRound = (s) => {
      const m = String(s).match(/^(?:R(?:ound)?\s*|第\s*)?(\d+)(?:\s*轮)?$/i);
      if (!m || !safeRound(+m[1]))
        throw Error(
          t(
            '请用 1、2 或 R1、R2 等正整数轮次。',
            'Use positive integer rounds such as 1, 2 or R1, R2.',
          ),
        );
      return +m[1];
    };
    const metrics = numeric.map((k, i) => ({
      key: 'm' + i,
      column: k,
      label: [k, k],
      unit: g.rows.some((row) => /[%％]$/.test(row[k])) ? '%' : '',
      dir: (k === map.y ? map.dy : k === map.x ? map.dx : 'max') === 'min' ? -1 : 1,
    }));
    const idx = new Map(parsed.rows.map((r, i) => [r, i + 1]));
    const rows = g.rows.map((row) => {
      const values = {};
      for (const m of metrics) {
        const x = String(row[m.column] || '')
          .trim()
          .replace(/^−/, '-')
          .replace(/[%％]$/, '');
        values[m.key] = /^(?:|na|n\/a|null|[-–—.])$/i.test(x) ? null : Number(x);
        if (values[m.key] !== null && !num(values[m.key])) throw Error('invalid_field');
      }
      return {
        id: row[map.id],
        round: map.round ? parseRound(row[map.round]) : 1,
        enzyme: g.enzyme,
        batch: g.batch,
        ref: '#' + idx.get(row),
        values,
      };
    });
    return {
      id: 'local',
      title: [title, title],
      goal: ['复核两个实测指标的关系', 'Review the relationship between two measures'],
      note: [
        '仅使用当前分组。请核对方向、单位和每个编号的独立性。',
        'One group only. Check direction, units and independence of IDs.',
      ],
      source: title,
      url: '',
      metrics,
      rows,
    };
  }
  function sensitivity(points, lang) {
    if (points.length < 4 || points.length > 60) return null;
    const rhos = points.map(
      (_, j) =>
        root.Trends.analyze(
          { headers: ['id', 'x', 'y'], rows: points.filter((p, i) => i !== j) },
          { id: 'id', x: 'x', y: 'y' },
          lang,
          true,
        ).groups[0].rho,
    );
    const valid = rhos.filter(num);
    return {
      low: valid.length ? Math.min(...valid) : null,
      high: valid.length ? Math.max(...valid) : null,
      valid: valid.length,
      n: points.length,
    };
  }
  function classify(g) {
    if (!g.ny) return 'missing';
    if (!g.nx || g.paired === 0) return 'unpaired';
    if (g.paired < 3) return 'few';
    if (g.rho === null) return 'constant';
    if (g.aligned < 0) return 'conflict';
    if (g.aligned === 0) return 'flat';
    if (g.loo && (g.loo.valid < g.loo.n || g.loo.low * g.loo.high <= 0)) return 'fragile';
    return 'aligned';
  }
  function assess(d, c, lang = 'zh') {
    const scope = slice(d, c.cutoff);
    const x = by(scope, c.proxy),
      y = by(scope, c.target);
    if (
      !x ||
      !y ||
      x === y ||
      ![x.dir, y.dir].every((v) => [1, -1].includes(v)) ||
      (c.limit !== null && !num(c.limit))
    )
      throw Error('invalid_field');
    const rows = scope.rows.map((r) => ({
      id: r.id,
      round: String(r.round),
      x: r.values[x.key],
      y: r.values[y.key],
    }));
    const groups = root.Trends.analyze(
      { headers: ['id', 'round', 'x', 'y'], rows },
      { id: 'id', round: 'round', x: 'x', y: 'y' },
      lang,
      true,
    ).groups.sort((a, b) => +a.label - +b.label);
    const history = [],
      scores = c.scores || [];
    if (
      scores.length > 8 ||
      new Set(scores).size !== scores.length ||
      scores.some((k) => k === y.key || !by(scope, k))
    )
      throw Error('invalid_field');
    for (const g of groups) {
      const { label, n, nx, ny, paired, rho, comparable, medianX, medianY } = g;
      const observations = scope.rows.filter((r) => r.round === +label);
      const target = observations.map((r) => r.values[y.key]);
      const passes =
        c.limit === null || !ny
          ? null
          : target.filter((v) => num(v) && y.dir * (v - c.limit) >= 0).length;
      const aligned = rho === null ? null : rho * x.dir * y.dir;
      const discordant = x.dir === y.dir ? g.discordant : comparable - g.discordant;
      const loo = sensitivity(g.points, lang);
      const round = +label;
      const out = {
        round,
        n,
        nx,
        ny,
        paired,
        rho,
        aligned,
        discordant,
        comparable,
        medianX,
        medianY,
        passes,
        loo,
      };
      out.condition = classify(out);
      const prior = history.filter((h) => num(h.aligned) && h.aligned !== 0);
      const back = prior[prior.length - 1];
      const valid = history.filter((h) => h.ny > 0 && h.nx > 0 && h.paired > 0);
      const last = valid[valid.length - 1];
      out.reversal = Boolean(back && num(aligned) && aligned * back.aligned < 0);
      out.divergence = Boolean(
        last &&
        g.paired === g.n &&
        last.paired === last.n &&
        (medianX - last.medianX) * x.dir > 0 &&
        (medianY - last.medianY) * y.dir < 0,
      );
      out.state = out.divergence ? 'divergence' : out.reversal ? 'reversal' : out.condition;
      if (out.state === 'aligned' && prior.some((h) => h.aligned < 0)) out.state = 'mixed';
      out.partial = paired < n;
      if (scores.length) {
        const fn = root.HistoricalBench || (typeof require === 'function' && require('./bench.js'));
        const result = fn.evaluate(
          target,
          Object.fromEntries(scores.map((k) => [k, observations.map((r) => r.values[k])])),
          { draws: 0, lang },
        );
        out.bench = {
          common: result.common,
          observed: result.observed,
          scores: result.models.map((m) => ({
            key: m.name,
            n: m.n,
            rho: m.rho,
            aligned: num(m.rho) ? m.rho * by(d, m.name).dir * y.dir : null,
          })),
        };
      }
      // Revision affects the reporting scope only. It never rewrites an outcome or assigns a biological score.
      out.role =
        out.state === 'missing'
          ? 'unmeasured'
          : ['constant', 'unpaired', 'few', 'flat'].includes(out.state)
            ? 'separate'
            : ['reversal', 'mixed', 'divergence'].includes(out.state)
              ? 'stratified'
              : out.state === 'conflict'
                ? 'direct'
                : out.state === 'fragile'
                  ? 'sensitive'
                  : 'provisional';
      out.previousRole = history.at(-1)?.role ?? null;
      history.push(out);
    }
    return {
      role: history.at(-1).role,
      method: 'KIFORA 5.2.0',
      history,
      active: history[history.length - 1].state,
      rows: rows.length,
    };
  }
  // Only explicit role declarations are recognized. No language model infers numerical objectives.
  function readGoal(d, question) {
    const field = question.split(/[，,。;\n；]/).map((s) => s.trim());
    const result = {};
    for (const value of field) {
      const match = value.match(
        /^(直接目标|设计目标|目标|outcome|target|代理指标|代理|proxy)\s*(?:是|为|=|:|：|\bis\b)\s*(.+)$/i,
      );
      if (!match) continue;
      const role = /代理|proxy/i.test(match[1]) ? 'proxy' : 'target';
      const word = match[2].trim().toLowerCase();
      const metrics = d.metrics.filter((m) =>
        [...m.label, m.column, ...(d.id === 'local' ? [] : [m.key])].some(
          (v) => v?.toLowerCase() === word,
        ),
      );
      if (metrics.length !== 1 || result[role]) return null;
      result[role] = metrics[0].key;
    }
    return result.target && result.proxy && result.target !== result.proxy ? result : null;
  }
  root.Evidence52 = Object.freeze({ by, readGoal, parse, rounds, slice, fromTable, defaults, assess });
})(typeof window === 'undefined' ? globalThis : window);
