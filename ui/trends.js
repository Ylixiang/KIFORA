/* Descriptive statistics for historical observations. Runs locally, with no I/O. */
(function (root) {
  'use strict';
  const MAX_ROWS = 5000,
    MAX_COLS = 64,
    MAX_GROUPS = 100;
  const text = (lang, zh, en) => (lang === 'en' ? en : zh);
  function check(ok, lang, zh, en) {
    if (!ok) throw new Error(text(lang, zh, en));
  }

  // Return the first delimiter outside a quoted header. The parser below
  // checks that every logical record has the same number of fields.
  function separator(s) {
    let quoted = false;
    for (const c of s) {
      if (c === '"') quoted = !quoted;
      if (!quoted && (c === ',' || c === '\t')) return c;
      if (!quoted && (c === '\n' || c === '\r')) break;
    }
  }

  // Keep the text in rows, including leading zeros in identifiers.
  function records(s, lang) {
    const sep = separator(s);
    check(sep, lang, '请导入带表头的 CSV 或 TSV。', 'Provide a CSV or TSV file with a header.');
    const data = [];
    let line = [],
      token = '',
      quoted = false,
      closed = false;
    function finishField() {
      check(line.length < MAX_COLS, lang, '最多支持 64 列。', 'At most 64 columns are supported.');
      line.push(token.trim());
      token = '';
      closed = false;
    }
    function finishLine() {
      if (!line.length && !token.trim() && !closed) {
        token = '';
        return;
      }
      finishField();
      const n = data.length + 1;
      check(
        !data.length || line.length === data[0].length,
        lang,
        `第 ${n} 条记录的列数与表头不符。`,
        `Record ${n} has a different number of fields from the header.`,
      );
      check(
        n <= MAX_ROWS + 1,
        lang,
        '最多支持 5,000 条数据。',
        'At most 5,000 observations are supported.',
      );
      data.push(line);
      line = [];
    }
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c !== '"') token += c;
        else if (s[i + 1] === '"') {
          token += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else if (c === sep) finishField();
      else if (c === '\n' || c === '\r') {
        finishLine();
        if (c === '\r' && s[i + 1] === '\n') i++;
      } else if (c === '"' && !token && !closed) quoted = true;
      else {
        check(
          !closed && c !== '"',
          lang,
          '请检查字段中双引号的位置。',
          'Check the placement of quotation marks.',
        );
        token += c;
      }
    }
    check(!quoted, lang, '双引号未闭合。', 'A quoted field has no closing quote.');
    finishLine();
    check(data.length >= 2, lang, '请提供至少一条数据。', 'Provide at least one observation.');
    return data;
  }

  // All nonmissing cells of a measure must use the same notation. Percent
  // signs denote percentage points. Values with ambiguous grouping are rejected.
  function column(cells, group = false) {
    let percent;
    const values = [];
    for (const cell of cells) {
      const raw = String(cell ?? '')
        .trim()
        .replace(/^−/, '-')
        .replace(/％$/, '%');
      if (/^(?:|na|n\/a|null|[-–—.])$/i.test(raw)) {
        values.push(null);
        continue;
      }
      const pct = raw.endsWith('%');
      if (percent !== undefined && pct !== percent) return null;
      percent = pct;
      const v = pct ? raw.slice(0, -1).trimEnd() : raw;
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v) || !Number.isFinite(Number(v)))
        return null;
      values.push(Number(v));
    }
    return percent === undefined && !group ? null : values;
  }

  function parse(input, lang = 'zh') {
    check(
      typeof input === 'string' && input.length <= 2000000,
      lang,
      '请提供不超过 200 万字符的文本。',
      'Provide text of at most 2,000,000 characters.',
    );
    const body = input.replace(/^\uFEFF/, '').replace(/^(?:\r\n|\n|\r)+/, '');
    check(
      !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/.test(body),
      lang,
      '请检查文件编码并使用 UTF-8。',
      'Check the file encoding and use UTF-8.',
    );
    const [headers, ...data] = records(body, lang);
    check(
      headers.every(Boolean) && new Set(headers).size === headers.length,
      lang,
      '表头不能为空或重复。',
      'Column names must be nonempty and unique.',
    );
    const rows = data.map((fields) => Object.fromEntries(headers.map((name, i) => [name, fields[i]])));
    const numeric = headers.filter((_, i) => column(data.map((r) => r[i])) !== null);
    return { headers, rows, numeric };
  }

  function median(a) {
    if (!a.length) return null;
    a.sort((x, y) => x - y);
    const i = a.length >> 1;
    if (a.length % 2) return a[i];
    const sum = a[i - 1] + a[i];
    return Number.isFinite(sum) ? sum / 2 : a[i - 1] / 2 + a[i] / 2;
  }

  function centeredRanks(points, key) {
    const n = points.length,
      ranks = new Array(n);
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => points[a][key] - points[b][key]);
    for (let i = 0; i < n;) {
      let j = i + 1;
      while (j < n && points[order[i]][key] === points[order[j]][key]) j++;
      const centered = (i + j - n) / 2;
      for (; i < j; i++) ranks[order[i]] = centered;
    }
    return ranks;
  }

  function summarize({ label, ids, xs, ys, points }, sameDirection) {
    const paired = points.length;
    const rx = centeredRanks(points, 'x'),
      ry = centeredRanks(points, 'y');
    let xx = 0,
      yy = 0,
      xy = 0,
      comparable = 0,
      discordant = 0;
    for (let i = 0; i < paired; i++) {
      xx += rx[i] ** 2;
      yy += ry[i] ** 2;
      xy += rx[i] * ry[i];
      // Count unordered pairs once and exclude ties in either measure.
      for (let j = 0; j < i; j++) {
        if (rx[i] === rx[j] || ry[i] === ry[j]) continue;
        comparable++;
        if ((rx[i] > rx[j] === ry[i] > ry[j]) !== sameDirection) discordant++;
      }
    }
    const rho =
      paired < 3 || !xx || !yy
        ? null
        : Math.max(-1, Math.min(1, (sameDirection ? xy : -xy) / Math.sqrt(xx * yy))) || 0;
    return {
      label,
      n: ids.size,
      nx: xs.length,
      ny: ys.length,
      paired,
      rho,
      discordant,
      comparable,
      medianX: median(xs),
      medianY: median(ys),
      points,
    };
  }

  function analyze(parsed, mapping, lang = 'zh', validatedGroup = false) {
    const { headers, rows } = parsed || {};
    const { id, round = '', x, y, dx = 'max', dy = 'max' } = mapping || {};
    const keys = round ? [id, round, x, y] : [id, x, y];
    check(
      Array.isArray(headers) &&
        Array.isArray(rows) &&
        rows.length &&
        rows.length <= MAX_ROWS &&
        keys.every((k) => headers.includes(k)) &&
        new Set(keys).size === keys.length,
      lang,
      '请为编号、轮次和两项指标选择不同的有效列。',
      'Select distinct valid columns for ID, round and both measures.',
    );
    check(
      [dx, dy].every((d) => d === 'max' || d === 'min'),
      lang,
      '请指定每个指标的方向。',
      'Specify a direction for each measure.',
    );
    const X = column(
        rows.map((r) => r[x]),
        validatedGroup,
      ),
      Y = column(
        rows.map((r) => r[y]),
        validatedGroup,
      );
    check(
      X && Y,
      lang,
      '两项指标均需有数值，同一列中的百分号用法需一致。',
      'Each measure needs numeric values. Use percentage signs consistently within each column.',
    );
    const groups = new Map();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i],
        key = String(row[id] ?? '').trim();
      const label = round ? String(row[round] ?? '').trim() : text(lang, '全部记录', 'All records');
      check(
        key && label,
        lang,
        `第 ${i + 1} 条数据缺少编号或轮次。`,
        `Observation ${i + 1} lacks an ID or round.`,
      );
      if (!groups.has(label)) {
        check(groups.size < MAX_GROUPS, lang, '最多支持 100 个轮次。', 'At most 100 rounds are supported.');
        groups.set(label, { label, ids: new Set(), xs: [], ys: [], points: [] });
      }
      const g = groups.get(label);
      check(
        !g.ids.has(key),
        lang,
        `第 ${i + 1} 条数据的编号在同轮重复。`,
        `Observation ${i + 1} repeats an ID within the same round.`,
      );
      g.ids.add(key);
      if (X[i] !== null) g.xs.push(X[i]);
      if (Y[i] !== null) g.ys.push(Y[i]);
      if (X[i] !== null && Y[i] !== null) g.points.push({ id: key, x: X[i], y: Y[i] });
    }
    return { total: rows.length, groups: Array.from(groups.values(), (g) => summarize(g, dx === dy)) };
  }
  root.Trends = Object.freeze({ parse, analyze });
})(typeof window !== 'undefined' ? window : globalThis);
