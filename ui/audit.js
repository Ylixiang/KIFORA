/* Local, retrospective data review only. All input rows are supplied by the user. */
(function (root) {
  'use strict';
  const empty = (s) => /^(?:|na|n\/a|null|[-–—.])$/i.test(String(s ?? '').trim());
  function autoMap(parsed) {
    const first = (re) => parsed.headers.find((k) => re.test(k)) || '';
    const enzyme = first(
      /^(?:enzyme(?:[_ ]?(?:name|id))?|protein(?:[_ ]?name)?|project|scaffold|酶名(?:称)?|酶|蛋白名称|酶种类|酶编号|酶类型|酶名称|研究项目|项目|骨架)$/i,
    );
    const batch = first(
      /^(?:assay[_ ]?(?:condition|batch)|condition|批次|检测批次|条件|实验条件|batch(?:[_ ]?id)?|组别|实验批次)$/i,
    );
    const round = first(/^(?:round(?:[_ ]?id)?|轮|轮次|第几轮|实验轮次|cycle|generation|代数)$/i);
    const id =
      first(
        /^(?:id|编号|sample(?:[_ ]?id)?|样品|样本|name|对象|名称|variant(?:[_ ]?id)?|变体编号|样品编号|样本编号|样本ID)$/i,
      ) || parsed.headers.find((h) => ![enzyme, batch, round].includes(h));
    const metrics = parsed.numeric.filter((k) => ![id, enzyme, batch, round].includes(k));
    return { enzyme, batch, round, id, x: metrics[0] || '', y: metrics[1] || '', dx: 'max', dy: 'max' };
  }
  function partition(parsed, map, lang = 'zh') {
    const t = (z, e) => (lang === 'en' ? e : z);
    const keys = [map.enzyme, map.batch, map.round, map.id, map.x, map.y].filter(Boolean);
    if (
      !map.id ||
      !map.x ||
      !map.y ||
      new Set(keys).size !== keys.length ||
      keys.some((k) => !parsed.headers.includes(k))
    )
      throw Error(
        t(
          '请为分组、轮次、编号和两项指标选择互不重复的列。',
          'Choose distinct columns for groups, round, ID and both measures.',
        ),
      );
    if (![map.x, map.y].every((k) => parsed.numeric.includes(k)))
      throw Error(
        t(
          '请确认两项指标均含有效数值。同一列内不能混用百分号和普通数值。',
          'Both measures need numeric data. Do not mix percentages and unmarked values within a column.',
        ),
      );
    const groups = new Map(),
      required = [map.enzyme, map.batch, map.round, map.id].filter(Boolean);
    parsed.rows.forEach((row, i) => {
      const blank = required.find((k) => !row[k]?.trim());
      if (blank)
        throw Error(
          t(`第 ${i + 1} 条数据缺少“${blank}”。`, `Observation ${i + 1} has no value for “${blank}”.`),
        );
      const key = JSON.stringify([map.enzyme ? row[map.enzyme] : '', map.batch ? row[map.batch] : '']);
      if (!groups.has(key))
        groups.set(key, {
          key,
          enzyme: map.enzyme ? row[map.enzyme] : '',
          batch: map.batch ? row[map.batch] : '',
          rows: [],
        });
      groups.get(key).rows.push(row);
    });
    const result = [];
    for (const entry of groups.values()) {
      const s = { ...parsed, rows: entry.rows };
      try {
        const stats = root.Trends.analyze(s, map, lang, true);
        const issues = entry.rows.flatMap((row) => {
          const missing = [map.x, map.y].filter((k) => empty(row[k]));
          return missing.length
            ? [{ id: row[map.id], round: map.round ? row[map.round] : '', missing }]
            : [];
        });
        result.push({ ...entry, ...stats, issues });
      } catch (e) {
        throw Error(
          [[entry.enzyme, entry.batch].filter(Boolean).join(' / '), e.message].filter(Boolean).join(' · '),
        );
      }
    }
    return result;
  }
  function append(parsed, additional, map, lang = 'zh') {
    const t = (z, e) => (lang === 'en' ? e : z);
    const incoming = root.Trends.parse(additional, lang);
    const cols = parsed.headers;
    if (incoming.headers.length !== cols.length || !cols.every((k) => incoming.headers.includes(k)))
      throw Error(
        t('追加表需包含相同列名，列的顺序可以不同。', 'Use identical headers. Column order may differ.'),
      );
    const all = [...parsed.rows, ...incoming.rows];
    if (all.length > 5000)
      throw Error(t('合并后超过 5,000 条。', 'The combined table exceeds 5,000 rows.'));
    const line = (values) => values.map((v) => '"' + v.replaceAll('"', '""') + '"').join(',');
    const raw = [line(cols), ...all.map((row) => line(cols.map((k) => row[k])))].join('\n');
    const next = root.Trends.parse(raw, lang);
    const changed = parsed.numeric.find((k) => !next.numeric.includes(k));
    if (changed)
      throw Error(
        t(
          `追加后“${changed}”的数值或百分号格式不一致。原表已保留。`,
          `Inconsistent numeric or percentage format in “${changed}”. Original table retained.`,
        ),
      );
    const summary = partition(next, map, lang);
    return { parsed: next, raw, summary, count: incoming.rows.length };
  }
  root.MeasurementReview = Object.freeze({ autoMap, partition, append });
})(typeof window !== 'undefined' ? window : globalThis);
