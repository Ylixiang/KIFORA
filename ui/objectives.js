/* Objective review and project timeline. Numerical decisions are made by Feedback52, never by external text. */
function ObjectivePanel(s, draw, rpc, sync, _changeProject) {
  const E = window.Evidence52,
    copy = (x) => JSON.parse(JSON.stringify(x)),
    local = new Map();
  const current = () => {
    if (!local.has(s.project)) {
      local.set(s.project, {
        d: null,
        c: null,
        versions: [],
        reason: '',
        ask: '',
        context: null,
        item: null,
        base: null,
        section: '',
        raw: null,
      });
    }
    return local.get(s.project);
  };
  const L = (a) => (Array.isArray(a) ? a[lang === 'en' ? 1 : 0] : a || '');
  const lab = (m) => L(m.label);
  const fmt = (x) => (x == null ? '—' : (x > 0 ? '+' : '') + x.toFixed(3));
  const frac = (a, b) => a + ' / ' + b;
  const labelRound = (_dataset, n) => 'R' + n;
  const states = () => ({
    missing: t('目标尚未测量', 'Outcome unmeasured'),
    unpaired: t('没有配对记录', 'No matched observations'),
    few: t('配对不足', 'Too few pairs'),
    constant: t('指标没有变化', 'Constant measure'),
    flat: t('未见排序关系', 'No rank association'),
    conflict: t('排序方向相反', 'Opposing rankings'),
    fragile: t('对单条记录敏感', 'Sensitive to one observation'),
    aligned: t('排序呈正相关', 'Positive rank association'),
    mixed: t('历史记录不一致', 'Mixed evidence'),
    divergence: t('代理改善，目标下降', 'Proxy improved, outcome declined'),
    reversal: t('轮间相关方向改变', 'Correlation changed sign'),
    pending: t('待确认', 'Pending'),
    accepted: t('已采纳', 'Accepted'),
    rejected: t('未采纳', 'Declined'),
  });
  const roleLabel = () => ({
    unmeasured: t('暂不判断达标', 'Outcome pending'),
    separate: t('分项报告，暂停比较', 'Separate summaries'),
    direct: t('以直接测量评价', 'Direct outcome only'),
    stratified: t('分期评价，暂不合并', 'Period-specific assessment'),
    sensitive: t('保留不确定性', 'Sensitivity warning'),
    provisional: t('保留两项独立记录', 'Both measures retained'),
  });
  const button = (k, v, cls = 'btn compact', id = '', attrs = '') =>
    `<button type="button" class="${cls}" data-o="${k}" data-k="${esc(id)}" ${attrs}>${v}</button>`;
  const locked = () => (s.busy || !online ? 'disabled' : '');
  const textBox = (id, label, v, ph = '', max = 128) =>
    `<label class="oo-field">${esc(label)}<input id="oo${id}" maxlength="${max}" placeholder="${esc(ph)}" value="${esc(v)}"></label>`;
  const choice = (id, label, pairs, sel) =>
    choose('oo' + id, label, pairs, String(sel), 'class="oo-sel"');
  function goal(d, c) {
    if (c.goal) return c.goal;
    const a = lab(E.by(d, c.proxy)),
      b = lab(E.by(d, c.target));
    return t(`用${a}的排序判断${b}，证据是否充分？`, `Do rankings by ${a} reflect ${b}?`);
  }
  function advice(d, c, r) {
    const x = lab(E.by(d, c.proxy)),
      y = lab(E.by(d, c.target)),
      h = r.history.at(-1),
      first = r.history.findLast((g) => g !== h && g.aligned != null && g.aligned !== 0);
    const failure = t(
      `单独报告${y}的实测结果，${x}只作辅助描述。`,
      `Report measured ${y} separately. Keep ${x} as a descriptive measure.`,
    );
    const describe = t(
      `用${y}本身核对目标达成情况，保留${x}作为待验证的代理指标。`,
      `Use measured ${y} to assess the outcome. Treat ${x} as a provisional proxy.`,
    );
    const info = {
      missing: [
        t(`目前无法用${x}判断${y}。`, `There is no direct ${y} measurement for this comparison.`),
        t(
          `仅报告${x}的测量覆盖，${y}标记为未评估。`,
          `Report ${x} coverage and mark ${y} as unevaluated.`,
        ),
      ],
      unpaired: [
        t('没有同一编号下的两项测量。', 'No ID has both measurements.'),
        t('分别记录两项指标，暂缓代理判断。', 'Keep separate summaries. Defer proxy assessment.'),
      ],
      few: [
        t('不足 3 条配对记录，不计算秩相关。', 'Fewer than three observations have both measures.'),
        describe,
      ],
      constant: [
        t(
          '至少一个指标在配对记录中为常数，无法计算相关。',
          'At least one paired measure has no variation.',
        ),
        describe,
      ],
      flat: [t('两个指标的秩相关为零。', 'The rank correlation is zero.'), describe],
      conflict: [
        t(
          `按设定方向，${h.comparable} 对可比较样本中有 ${h.discordant} 对排序相反。`,
          `After direction adjustment, ${h.discordant} of ${h.comparable} comparable pairs disagree.`,
        ),
        failure,
      ],
      reversal: [
        t(
          `${first && labelRound(d, first.round)} 与 ${labelRound(d, h.round)} 的配对子集给出了相反的排序关系。样本构成不同，无法据此认定规律发生变化。`,
          `Rank correlations have opposite signs in the measured subsets of ${first && labelRound(d, first.round)} and ${labelRound(d, h.round)}. The subsets differ, so a change in the underlying relationship is unproven.`,
        ),
        failure,
      ],
      divergence: [
        t(
          '对比上一组有配对数据的记录，代理中位数改善，但目标中位数下降。两批样本可能不同。',
          'The proxy median improved while the outcome median declined relative to the preceding paired group. Sample composition may differ.',
        ),
        failure,
      ],
      mixed: [
        t('此前出现过相反方向的关系。', 'An earlier comparison showed opposing rankings.'),
        failure,
      ],
      fragile: [
        t(
          '删去单条观测可能改变方向或使相关无法计算。',
          'Omitting one observation can change the sign or make the correlation undefined.',
        ),
        describe,
      ],
      aligned: [
        t(
          `两项指标在本组的方向校正后呈正相关，ρ = ${fmt(h.aligned)}。相关大小和应用要求仍需分开判断。`,
          `Direction-adjusted ranks are positively associated in this group (ρ = ${fmt(h.aligned)}). This alone cannot establish suitability for the application.`,
        ),
        describe,
      ],
    };
    if (r.active === 'reversal')
      info.reversal[1] = t(
        `按期分别报告 ${y}。不要将 ${x} 的排序作为跨期通用依据。`,
        `Report ${y} for each period. Avoid treating ${x} ranks as a cross-period proxy.`,
      );
    if (r.active === 'constant')
      info.constant[1] = t(
        '保留原始读数，暂停这一期的排序判断。',
        'Preserve observed values. Withhold a rank assessment for this period.',
      );
    return info[r.active];
  }
  function brief(d, c, r) {
    const h = r.history.at(-1);
    return [
      labelRound(d, h.round),
      t('配对', 'paired') + ' ' + frac(h.paired, h.n),
      'ρ ' + fmt(h.rho),
      t('方向校正', 'aligned') + ' ' + fmt(h.aligned),
    ].join('  ·  ');
  }
  function summary(d, c, r) {
    const [why, next] = advice(d, c, r),
      h = r.history.at(-1);
    const prev = h.previousRole,
      role = r.role;
    return `<article class="oo-summary">
 <div class="row spread"><span class="oo-kicker">${ico('feedback')} ${t('目标复核', 'Objective review')}</span>${pill(t('已测数据', 'Observed data'), 'grey')}</div>
 <h2>${states()[r.active]}</h2><p>${esc(why)}</p>
 <div class="oo-proposal"><strong>${esc(roleLabel()[role])}</strong>${esc(next)}</div>
 ${prev && prev !== role ? `<small>${t('评价口径变更建议', 'Proposed change')}　${roleLabel()[prev]}　→　${roleLabel()[role]}</small>` : ''}
 ${h.partial ? `<small>${t(`本期仅 ${h.paired}/${h.n} 条记录同时有两项测量。未测值不计为零，不能外推到全部样本。`, `Only ${h.paired}/${h.n} records contain both measures. Missing data are excluded. Results may not generalize to all samples.`)}</small>` : ''}
 ${c.limit !== null ? `<p class="oo-limit">${esc(lab(E.by(d, c.target)))} ${E.by(d, c.target).dir > 0 ? '≥' : '≤'} ${esc(c.limit)} ${esc(E.by(d, c.target).unit)}　${h.passes === null ? t('未测', 'Unmeasured') : t('符合要求', 'Meeting criterion') + ' ' + frac(h.passes, h.ny)}</p>` : ''}</article>`;
  }

  function chart(d, c, r) {
    const row = (h) => `<div class="oo-chart-row">
   <div><b>${labelRound(d, h.round)}</b><small>${frac(h.paired, h.n)}</small></div>
   <div class="oo-track ${h.rho === null ? 'oo-blank' : ''}"><i style="left:${50 + Math.min(h.rho || 0, 0) * 50}%;width:${50 * Math.abs(h.rho || 0)}%;background:${h.rho < 0 ? '#b4613d' : '#087b6b'}"></i></div>
   <strong>${fmt(h.rho)}</strong><span>${states()[h.condition]}</span>
 </div>`;
    return `<article class="card col"><div class="row spread"><h3>${t('各期实测排序', 'Measured rankings')}</h3>${pill('Spearman ρ', 'grey')}</div>
 <div class="oo-chart"><div class="oo-chart-row oo-axis"><span>${t('配对 / 总数', 'Paired / all')}</span><span class="row spread"><span>−1</span><span>0</span><span>+1</span></span><span>${t('原始 ρ', 'Raw ρ')}</span><span>${t('按目标方向', 'After alignment')}</span></div>${r.history.map(row).join('')}</div>
 <small>${t('条形图使用原始数值。两个指标期望方向相反时，方向校正后的 ρ 符号翻转。', 'Bars use original values. A difference in preferred direction reverses the sign of the aligned ρ.')}</small>
 <details><summary>${t('配对覆盖与敏感性', 'Coverage and sensitivity')}</summary>
 ${table(
   [
     t('分期', 'Period'),
     t('目标实测', 'Outcome n'),
     t('代理实测', 'Proxy n'),
     t('目标中位数', 'Outcome median'),
     t('代理中位数', 'Proxy median'),
     t('校正 ρ', 'Aligned ρ'),
     t('反向对数', 'Disagreement'),
     t('留一范围', 'Leave-one-out'),
   ],
   r.history.map((g) => [
     labelRound(d, g.round),
     g.ny,
     g.nx,
     fnum(g.medianY),
     fnum(g.medianX),
     fmt(g.aligned),
     g.comparable ? frac(g.discordant, g.comparable) : '—',
     g.loo ? fmt(g.loo.low) + ' … ' + fmt(g.loo.high) + ' (' + frac(g.loo.valid, g.loo.n) + ')' : '—',
   ]),
 )}
 <small>${t('中位数使用各列非缺失值。相同编号轮内配对，并列对不计入反向对数的分母。4 至 60 条配对时逐条删去并重算原始 ρ，显示可计算范围和次数。该范围不是置信区间。', 'Medians use available observations. IDs are matched within periods. Ties are excluded from the disagreement denominator. For 4–60 observations the range and valid count describe raw ρ after omitting each row in turn. This is not a confidence interval.')}</small></details>
 </article>`;
  }
  function applyRoles(w, roles) {
    dirty(w);
    w.c.target = roles.target;
    w.c.proxy = roles.proxy;
    w.c.limit = null;
    w.c.scores = w.c.scores.filter((k) => k !== roles.target);
  }
  function form(w, d, c) {
    const rs = E.rounds(d),
      y = E.by(d, c.target),
      x = E.by(d, c.proxy);
    const metric = (m, k, name) => `<div class="oo-metric">${choice(
      k,
      name,
      d.metrics.map((z) => [z.key, lab(z)]),
      m.key,
    )}
 ${choice(
   k + 'Dir',
   t('方向', 'Direction'),
   [
     ['1', t('↑ 高', '↑ High')],
     ['-1', t('↓ 低', '↓ Low')],
   ],
   m.dir,
 )}</div>`;
    return `<aside class="card col oo-edit"><div class="row spread"><h3>${t('研究目标', 'Research objective')}</h3>${button('reset', t('还原', 'Reset'), 'link')}</div>
 <textarea rows="3" maxlength="700" id="ooGoal" aria-label="${t('目标说明', 'Goal text')}">${esc(goal(d, c))}</textarea>
 <details data-sec="goal" ${w.section === 'goal' ? 'open' : ''}><summary>${t('按文字匹配指标', 'Match explicit labels')}</summary><small>${t('请同时指定两列，例如', 'Specify both columns, e.g.')} ${esc(t('目标 = ' + lab(y) + '，代理 = ' + lab(x), 'target = ' + lab(y) + ', proxy = ' + lab(x)))}</small>${button('match', t('匹配目标与代理', 'Apply labels'), 'link')}</details>
 ${metric(y, 'Target', t('直接目标', 'Direct outcome'))}
 ${metric(x, 'Proxy', t('代理指标', 'Proxy measure'))}
 <small>${esc(lab(y))} · ${esc(y.unit || t('未标单位', 'Unit missing'))}<br>${esc(lab(x))} · ${esc(x.unit || t('未标单位', 'Unit missing'))}</small>
 <details ${c.limit !== null ? 'open' : ''}><summary>${t('达标要求与单位', 'Criterion and units')}</summary>
 ${textBox('Limit', t('目标实测值', 'Observed outcome') + (y.dir > 0 ? ' ≥' : ' ≤'), c.limit ?? '', t('可留空', 'Optional'))}
 ${textBox('TargetUnit', t('目标单位', 'Outcome unit'), y.unit, '', 30) + textBox('ProxyUnit', t('代理单位', 'Proxy unit'), x.unit, '', 30)}
 <small>${t('仅统计实测达标数，要求由用户指定。', 'Only observed outcomes are counted against user-defined criteria.')}</small>
 </details>
 <div class="oo-stack"><div class="row spread"><b>${t('数据截止', 'Data through')}</b></div>
 <div class="oo-switch">${rs.map((n) => button('round', labelRound(d, n), n === c.cutoff ? 'selected' : '', n)).join('')}</div>
 <small>${t('复核仅使用截止期内的测量。历史回放不纳入当前项目备注和外部文献。', 'Review uses measurements through this period. Replays exclude current notes and external evidence.')}</small></div>
 ${button('save', ico('book') + t(' 保存复核版本', ' Save review'), 'btn primary wide', '', locked())}
 ${button('export', ico('download') + t(' 导出本次报告', ' Export report'), 'btn')}
 </aside>`;
  }
  function detail(k, title, body, w) {
    return `<details data-sec="${k}" class="card oo-block" ${w.section === k ? 'open' : ''}><summary>${title}</summary><div class="col">${body}</div></details>`;
  }
  function policy(w, d, c, r) {
    const sets = d.metrics.filter((m) => m.key !== c.target);
    const checked = sets
      .map(
        (m) =>
          `<label class="oo-check"><input type="checkbox" data-score="${esc(m.key)}" ${c.scores.includes(m.key) ? 'checked' : ''}> ${esc(lab(m))} (${m.dir > 0 ? '↑' : '↓'})</label>`,
      )
      .join('');
    return detail(
      'policy',
      t('采集策略与历史评分', 'Acquisition history and archived scores'),
      textBox(
        'Strategy',
        t('已用策略或原始记录编号', 'Recorded strategy or reference'),
        c.strategy,
        t('可留空', 'Optional'),
        220,
      ) +
        `<p>${t('只对有实测结果的历史样本做复核。缺少原始评分和实验前记录时，无法核验当时的采集顺序或收益。', 'Review covers observed historical samples. The original acquisition order and benefit cannot be verified without archived scores and dated records.')}</p>` +
        (sets.length
          ? `<small>${t('确认哪些列是已有评分。最多选 8 列，在共同样本上比较。原始分数越大代表历史名次越靠前时，请设为 ↑。', 'Compare up to eight archived score columns on matched samples. Use ↑ when larger scores meant higher preference.')}</small>${checked}`
          : `<small>${t('未找到评分列。', 'No score columns available.')}</small>`) +
        (c.scores.length
          ? table(
              [
                t('分期', 'Period'),
                t('原评分', 'Score'),
                t('有效配对', 'Pairs'),
                t('共同样本', 'Common n'),
                t('原始 ρ', 'Raw ρ'),
                t('校正 ρ', 'Aligned ρ'),
              ],
              r.history.flatMap((g) =>
                g.bench.scores.map((m) => [
                  labelRound(d, g.round),
                  lab(E.by(d, m.key)),
                  m.n,
                  g.bench.common,
                  fmt(m.rho),
                  fmt(m.aligned),
                ]),
              ),
            )
          : ''),
      w,
    );
  }

  function refs() {
    const r = s.r?.project === s.project ? s.r : null;
    return r
      ? [
          ...(r.refs || []).map((a) => ({
            id: a.id,
            title: a.title || a.id,
            loc: a.doi || a.pmid || a.url || a.source,
          })),
          ...(r.findings || []).map((a) => ({ id: a.id, title: a.name, loc: a.locator })),
        ]
      : [];
  }
  function reference(w, d, c) {
    const allowed = !w.replay;
    const a = w.context;
    const tags = [
      ['context', t('背景', 'Background')],
      ['support', t('人工标注 · 支持', 'User tag · agrees')],
      ['conflict', t('人工标注 · 存疑', 'User tag · conflicting')],
    ];
    return detail(
      'evidence',
      t('资料与证据冲突', 'Sources and conflicts') + (a ? ' · 1' : ''),
      `<p>${esc(L(d.note))}</p>
 ${Object.entries(d.roundNotes || {})
   .filter(([n]) => +n <= c.cutoff)
   .map(([n, v]) => `<small><b>${labelRound(d, n)}</b>　${esc(L(v))}</small>`)
   .join('')}
 <small>${esc(d.source)} ${d.url?.startsWith('https://') ? `<a href="${esc(d.url)}" target="_blank" rel="noreferrer">${t('原始数据', 'Dataset')} ↗</a>` : ''}</small>
 ${
   !allowed
     ? `<small>${t('历史回放不读取当前文献、后续项目报告或备注。', 'Current citations, later reports and notes are excluded from replay.')}</small>`
     : `<div class="oo-assist"><b>${t('项目知识库', 'Project library')}</b><p>${t('外部来源用于解释。即使标为支持或冲突，也不会自动改变实测数值或相关方向。', 'Sources supply context. Human tags never change measurements or their rank correlation.')}</p>
 ${
   a
     ? `<p>${pill(a.id)} ${esc(a.title)} · ${esc(a.loc)}</p><small>${esc(a.stamp)} / ${esc(a.report)}</small>
 ${choice('Tag', t('证据关系', 'Evidence link'), tags, a.tag)}
 ${textBox('Evidence', t('判断依据', 'Rationale'), a.note, '', 460)}${button('detach', t('移除关联', 'Unlink'), 'link')}`
     : refs().length
       ? choice(
           'Reference',
           t('本项目当前报告的引用', 'Source from current report'),
           refs().map((z) => [z.id, z.id + ' · ' + z.title]),
           refs()[0].id,
         ) + button('attach', t('关联这条来源', 'Link this source'))
       : ''
 }
 ${button('library', t('打开知识库', 'Open library') + ' ↗', 'link')}
 </div>`
 }`,
      w,
    );
  }
  function historyPanel() {
    const w = current();
    const items = w.versions;
    return `<details class="card oo-block" data-sec="history" ${s.tab === 'memory' || w.section === 'history' ? 'open' : ''}><summary>${t('目标版本与决定', 'Objective versions and decisions')} · ${items.length}</summary><div class="col">${items.map((item) => button('open', `<b>${esc(item.title)} · ${states()[item.status]}</b><small>${esc(item.created)} · ${esc(item.id.slice(0, 10))}</small>`, 're-log', item.id)).join('') || `<small>${t('此项目尚未保存目标版本。', 'No saved objective review in this project.')}</small>`}</div></details>`;
  }
  function decision(w) {
    const i = w.item;
    if (!i)
      return w.base
        ? `<small>${t('上一个版本', 'Previous version')} · ${esc(w.base.id.slice(0, 10))} · ${esc(states()[w.base.status])} · ${esc(w.base.snapshot?.proposal?.[lang] || '')}</small>`
        : '';
    return `<article class="card col" id="ooDecision"><div class="row spread"><h3>${t('研究者决定', 'Researcher decision')}</h3>${pill(states()[i.status])}</div>
 <small>${esc(i.created)} · ${esc(i.id.slice(0, 12))} ${i.parent ? '← ' + esc(i.parent.slice(0, 12)) : ''}<br>SHA-256 · ${esc(i.digest)}</small>
 ${
   i.decision
     ? `<p>${esc(i.decision.reason)}</p><small>${esc(i.decision.created)}</small>`
     : `<p>${t('记录是否采纳上述评价建议。确认后保留原始版本，不会执行计算任务。', 'Record whether to adopt the proposed interpretation. A decision is final for this version and launches no compute jobs.')}</p>
 <textarea id="ooReason" maxlength="1600" rows="2" placeholder="${t('填写决定依据', 'Document your rationale')}">${esc(w.reason)}</textarea>
 <div class="row">${button('decide', t('采纳建议', 'Accept'), 'btn primary', 'accepted', locked())}${button('decide', t('不采纳', 'Decline'), 'btn', 'rejected', locked())}</div>`
 }</article>`;
  }
  function explain() {
    const w = current();
    if (!w.d) return '';
    const { d, c } = w,
      r = E.assess(d, c, lang);
    const h = r.history.at(-1);
    return `<article class="card col"><div class="row spread"><h3>${esc(goal(d, c))}</h3>${pill(t('目标复核', 'Objective review'))}</div>
 <div class="oo-inset"><strong>${esc(lab(E.by(d, c.proxy)))}　→　${esc(lab(E.by(d, c.target)))}</strong><span>${esc(brief(d, c, r))}</span></div>
 <h3>${states()[r.active]} · ${roleLabel()[r.role]}</h3>
 ${advice(d, c, r)
   .map((v) => `<p>${esc(v)}</p>`)
   .join('')}
 ${h.partial ? `<p>${t('已测记录仅覆盖部分样本，未测样本不能视作未达标。', 'Observation coverage is incomplete. Missing outcomes are not failures.')}</p>` : ''}
 ${w.context ? `<p>${esc(w.context.title)} · ${esc(w.context.note)}</p>` : ''}
 <small>${esc(L(d.note))}</small>${button('goto', t('返回目标与原表', 'Inspect measurements'), 'btn')}
 </article>`;
  }
  function focused() {
    const w = current();
    return (
      !!w.d &&
      (w.replay ||
        [
          '解释当前代理指标与设计目标的关系',
          'Explain how the proxy agrees with the current objective',
        ].includes(s.question) ||
        !s.r)
    );
  }
  function questionLink() {
    const w = current();
    if (!w.d)
      return button('goto', t('导入数据以复核目标', 'Import data for objective review') + ' ↗', 'link');
    const r = E.assess(w.d, w.c, lang);
    return `<div class="oo-inset">${button('goto', esc(states()[r.active]) + ' ↗', 'link')}<small>${esc(brief(w.d, w.c, r))}</small>
 ${button('explain', t('解释目标建议', 'Explain assessment'), 'link')}</div>`;
  }
  function route(q) {
    const w = current();
    const roles = w.d ? E.readGoal(w.d, q) : null;
    if (roles) {
      applyRoles(w, roles);
      w.c.goal = q;
    }

    if (!roles && /(?:目标|target|proxy|代理|outcome)\s*[=：:]/i.test(q))
      throw Error(
        t(
          '未匹配两个明确字段。请核对目标和代理列名。',
          'Check the two explicit outcome and proxy labels.',
        ),
      );
    if (
      !roles &&
      !/目标复核|复核目标|设计目标|调整目标|代理指标|采集策略|采集函数|切换目标|objective|proxy|acquisition policy/i.test(
        q,
      )
    )
      return false;
    if (w.d) {
      const match = q.match(
        /(?:截至|只用|仅到|只看|截止|through|until|up to)\s*(?:第\s*|R(?:ound)?\s*)?(\d+)/i,
      );
      if (!match && /(?:截至|仅到|截止|through|until|up to)/i.test(q))
        throw Error(
          t('请明确给出单个截止期，例如“截至 R2”。', 'Specify one explicit cutoff, e.g. “through R2”.'),
        );
      if (match) {
        if (!E.rounds(w.d).includes(+match[1]))
          throw Error(t('该期没有导入记录。', 'This period was not imported.'));
        setPeriod(w, +match[1]);
      }
      w.ask = q;
    }
    s.tab = 'objectives';
    draw();
    return true;
  }

  // Only import the measurement table and its column and group selections.
  // Never reuse stored summaries or previous processing history.
  function readMeasurementProject(raw) {
    const invalid = () => {
      throw Error(t('无法读取测量项目，请检查 JSON 格式及列名。', 'Invalid measurement project. Check the JSON format and column names.'));
    };
    let p;
    try {
      p = JSON.parse(raw);
    } catch {
      invalid();
    }
    if (
      p?.format !== 'KIFORA.measured-rounds.v1' ||
      typeof p.raw !== 'string' ||
      typeof p.name !== 'string' || !p.name.trim() || p.name.length > 96 ||
      typeof p.group !== 'string' ||
      typeof p.example !== 'boolean'
    ) invalid();
    const map = {};
    for (const key of ['id', 'enzyme', 'batch', 'round', 'x', 'y', 'dx', 'dy']) {
      if (typeof p.map?.[key] !== 'string') invalid();
      map[key] = p.map[key];
    }
    if (![map.dx, map.dy].every((v) => ['min', 'max'].includes(v))) invalid();
    return { raw: p.raw, name: p.name, group: p.group, map, example: p.example };
  }

  function importBox(w) {
    const src = w.raw;
    return `<details class="card oo-block" data-sec="import" ${w.section === 'import' || !w.d ? 'open' : ''}><summary>${t('导入实测数据', 'Import measurements')}</summary>
 <div class="col"><p>${t('导入含编号、轮次及至少两个测量指标的 CSV、TSV 或 KIFORA 测量项目 JSON。一次复核一个酶和批次。', 'Import CSV, TSV or KIFORA measurement project JSON with IDs, rounds and at least two measures. Review one enzyme and batch at a time.')}</p>
 <div class="row"><input type="file" id="ooFile" accept=".csv,.tsv,.json" hidden>${button('file', ico('upload') + t(' 选择文件', ' Choose file'))}${button('template', t('下载空模板', 'Get template'), 'link')}</div>
 ${
   src
     ? `<strong>${esc(src.title)} · ${src.parsed.rows.length}</strong><div class="oo-pair">${['enzyme', 'batch', 'round', 'id', 'x', 'y'].map((k, i) => choice('Map' + k, [t('酶', 'Enzyme'), t('批次', 'Batch'), t('轮次', 'Period'), t('编号', 'ID'), t('代理', 'Proxy'), t('目标', 'Outcome')][i], [...(i < 3 ? [['', '—']] : []), ...(i > 3 ? src.parsed.numeric : src.parsed.headers).map((h) => [h, h])], src.map[k])).join('')}</div>
 ${button('group', t('核对分组', 'Check groups'))}
 ${
   src.groups
     ? choice(
         'Group',
         t('酶与批次', 'Enzyme and batch'),
         src.groups.map((g, i) => [
           String(i),
           [g.enzyme, g.batch, g.total].filter(Boolean).join(' / '),
         ]),
         String(src.index || 0),
       ) + button('use', t('使用当前分组', 'Review this group'), 'btn primary')
     : ''
 }`
     : ''
 }
 ${w.d?.map ? `<input type="file" hidden id="ooAppend" accept=".csv,.tsv">${button('append', t('追加同格式测量表', 'Append a matching table'))}` : ''}
 </div></details>`;
  }
  function page() {
    const w = current(),
      d = w.d,
      c = w.c;
    if (!d)
      return (
        `<div class="oo-main"><article class="card col"><h3>${t('导入本项目的实测记录', 'Bring your project measurements')}</h3><p>${t('选择直接目标和待核对的代理指标，系统只使用本项目的记录。已有复核可从目标版本中打开。', 'Select an outcome and a proxy. Only this project’s data are used. Open previous reviews under objective versions.')}</p></article><div class="col">${importBox(w)}${historyPanel()}</div></div>`
      );
    const r = E.assess(d, c, lang),
      scope = E.slice(d, c.cutoff);
    const x = E.by(d, c.proxy),
      y = E.by(d, c.target);
    return (
      `<div class="oo-main"> <div class="col">${form(w, d, c)}${importBox(w)}${historyPanel()}</div>
 <div class="col oo-body">
 <div class="row spread"><h3>${esc(L(d.title))}</h3>
 <div class="row">${pill(w.item ? states()[w.item.status] : t('未保存', 'Draft'), 'grey')}${pill(t('已纳入 ', 'Included ') + r.rows + t(' 条', ' records'))}${button('ask', t('科研助手', 'Assistant') + ' ↗', 'link')}</div></div>
 ${w.ask ? `<div class="oo-inset">${esc(w.ask)}<small>${esc(brief(d, c, r))}</small></div>` : ''}
 ${summary(d, c, r)}${decision(w)}${chart(d, c, r)}
 ${detail(
   'changes',
   t('逐期目标复核记录', 'Assessment timeline'),
   table(
     [
       t('分期', 'Period'),
       t('实测判断', 'Finding'),
       t('建议评价口径', 'Proposed assessment'),
       t('目标达标', 'Meeting criterion'),
     ],
     r.history.map((g) => [
       labelRound(d, g.round),
       states()[g.state],
       roleLabel()[g.role],
       g.passes == null ? '—' : frac(g.passes, g.ny),
     ]),
   ) +
     `<small>${t('这里按数据截止期重算判断。只有单独保存并由研究者确认的版本才是已采纳记录。', 'These are recomputed assessments by cutoff. Only separately confirmed versions represent accepted decisions.')}</small>`,
   w,
 )}
 ${reference(w, scope, c)}${policy(w, d, c, r)}
 ${detail(
   'data',
   t('测量记录与来源', 'Observations and provenance') + ' · ' + scope.rows.length,
   `<div class="oo-rows">${table(
     [t('分期', 'Period'), 'ID', lab(y), lab(x), t('出处', 'Source')],
     scope.rows
       .slice(0, 200)
       .map((a) => [
         labelRound(d, a.round),
         a.id,
         a.values[y.key] ?? '—',
         a.values[x.key] ?? '—',
         a.ref,
       ]),
   )}</div>
 ${scope.rows.length > 200 ? `<small>${t('预览前 200 条，下载可查看全部记录。', 'Preview limited to 200 rows. Download all records below.')}</small>` : ''}
 ${button('csv', t('导出截止期内记录', 'Export scoped measurements'))}${scope.files.map((f) => `<small>${esc(f.name)}<br>${esc(f.sha256)}</small>`).join('')}`,
   w,
 )}
 </div></div>`
    );
  }
  function dirty(w) {
    if (w.item) w.base = w.item;
    w.item = null;
    w.reason = '';
    w.ask = '';
  }
  function setPeriod(w, n) {
    dirty(w);
    w.c.cutoff = n;
    w.context = null;
    w.replay = n < Math.max(...E.rounds(w.d)) || !!w.short;
    if (w.base?.cutoff > n) w.base = null;
  }
  function setData(w, d, c = E.defaults(d)) {
    E.assess(d, c, lang);
    Object.assign(w, {
      d,
      c,
      section: '',
      context: null,
      item: null,
      reason: '',
      ask: '',
      raw: null,
      base: null,
      replay: false,
      short: false,
    });
  }
  function snapshot(w) {
    const c = copy(w.c),
      d = E.slice(w.d, c.cutoff);
    const r = E.assess(d, c, lang);
    const original = lang,
      proposal = {};
    try {
      for (lang of ['zh', 'en']) proposal[lang] = advice(d, c, r)[1];
    } finally {
      lang = original;
    }
    return {
      role: r.role,
      title: (L(d.title) + ' · ' + labelRound(d, c.cutoff) + ' · ' + states()[r.active]).slice(0, 290),
      cutoff: c.cutoff,
      case: d,
      config: c,
      report: r,
      proposal,
      context: w.replay ? null : w.context,
      replay: !!w.replay,
    };
  }
  function exportMd(w) {
    const v = snapshot(w),
      d = v.case,
      c = w.c,
      r = v.report,
      x = E.by(d, c.proxy),
      y = E.by(d, c.target);
    const safe = (x) => md(x ?? '');
    const out = [
      '# KIFORA 5.2 · ' + safe(v.title),
      safe(goal(d, c)),
      safe(d.source),
      safe(d.url),
      safe(L(d.note)),
      roleLabel()[r.role],
      t('直接目标', 'Direct outcome') +
        ' · ' +
        safe(lab(y)) +
        ' ' +
        safe(y.unit) +
        (y.dir > 0 ? ' ↑' : ' ↓') +
        (c.limit != null ? ' ' + c.limit : ''),
      t('代理', 'Proxy') + ' · ' + safe(lab(x)) + ' ' + safe(x.unit) + (x.dir > 0 ? ' ↑' : ' ↓'),
      '## ' + states()[r.active],
      ...advice(d, c, r).map(safe),
      t(
        '原始 ρ 按实测值计算。方向校正后，正值表示两项指标的可取方向趋同。',
        'Raw ρ uses observed values. Positive aligned ρ indicates agreement of preferred directions.',
      ),
      '| ' +
        [
          t('期', 'Period'),
          t('样本', 'N'),
          t('目标', 'Outcome'),
          t('代理', 'Proxy'),
          t('配对', 'Pairs'),
          'ρ',
          t('校正 ρ', 'Aligned ρ'),
          t('反向对', 'Discordant'),
          t('达标', 'Met'),
          t('判断', 'State'),
        ].join(' | ') +
        ' |\n|' +
        Array(10).fill('---').join('|') +
        '|\n' +
        r.history
          .map(
            (g) =>
              '| ' +
              [
                labelRound(d, g.round),
                g.n,
                g.ny,
                g.nx,
                g.paired,
                fmt(g.rho),
                fmt(g.aligned),
                frac(g.discordant, g.comparable),
                g.passes ?? '—',
                states()[g.state],
              ].join(' | ') +
              ' |',
          )
          .join('\n'),
      ...Object.entries(d.roundNotes).map(([k, a]) => labelRound(d, k) + ' · ' + safe(L(a))),
      safe(c.strategy),
      ...r.history.flatMap((g) =>
        (g.bench?.scores || []).map((b) =>
          [
            labelRound(d, g.round),
            safe(lab(E.by(d, b.key))),
            t('共同样本', 'Common n'),
            g.bench.common,
            'ρ',
            fmt(b.rho),
            t('校正', 'Aligned'),
            fmt(b.aligned),
          ].join(' · '),
        ),
      ),
      ...(v.context
        ? [t('人工关联', 'User link') + ' · ' + Object.values(v.context).map(safe).join(' · ')]
        : []),
      ...(w.item
        ? [
            safe(w.item.created) + ' · ' + safe(w.item.id) + ' · ' + states()[w.item.status],
            safe(w.item.decision?.reason),
            'SHA-256 · ' + safe(w.item.digest),
          ]
        : [t('本次建议尚未保存。', 'Unsaved assessment.')]),
      ...d.files.map((f) => safe(f.name) + ' · ' + f.sha256),
    ];
    download(
      'KIFORA_52_' + d.id + '_' + c.cutoff + '_' + lang + '.md',
      out.filter(Boolean).join('\n\n'),
    );
  }

  async function poll(p) {
    if (!online) return;
    const x = await rpc({ op: 'o_list', project: p });
    if (s.project === p) current().versions = x.items;
  }
  function fail(e) {
    const msg =
      {
        invalid_field: t('核对列名、指标方向和数值。', 'Check columns, directions and values.'),
        mixed_batch: t('仅限同一酶和批次。', 'Choose one enzyme and batch.'),
        invalid_cutoff: t('请核对截止期与数据量。', 'Check cutoff and data size.'),
      }[e.message] || e.message;
    notify(msg);
  }
  function dataFrom(src) {
    const d = E.fromTable(src.parsed, src.map, src.title, src.groups[src.index || 0]?.key, lang);
    d.map = copy(src.map);
    d.notation = Object.fromEntries(
      d.metrics.map((m) => [
        m.key,
        d.rows.some((r) => r.values[m.key] !== null) ? m.unit === '%' : null,
      ]),
    );
    if (src.example) d.note = ['模拟数据，仅用于演示。', 'Synthetic data. Demonstration only.'];
    return d;
  }
  function group(src) {
    src.groups = MeasurementReview.partition(src.parsed, src.map, lang);
    src.index = Math.max(
      0,
      src.groups.findIndex((g) => g.key === src.group),
    );
  }
  function install(src) {
    const d = dataFrom(src);
    setData(current(), d);
    s.tab = 'objectives';
    draw();
    scrollTo(0, 0);
  }
  function append(w, parsed, name) {
    const d = w.d,
      src = { parsed, map: d.map, title: name };
    group(src);
    if (src.groups.length !== 1)
      throw Error(t('追加文件仅能包含当前分组。', 'Append just the current group.'));
    const extra = dataFrom(src);
    if (
      d.metrics.length !== extra.metrics.length ||
      d.metrics.some(
        (m) =>
          !extra.metrics.some(
            (z) =>
              z.column === m.column &&
              (d.notation[m.key] === null ||
                extra.notation[z.key] === null ||
                d.notation[m.key] === extra.notation[z.key]),
          ),
      )
    )
      throw Error(
        t('追加前请核对表头、单位及百分号。', 'Check header and percent notation before appending.'),
      );
    const next = copy(d);
    for (const m of next.metrics) {
      const other = extra.metrics.find((z) => z.column === m.column);
      if (next.notation[m.key] === null) {
        next.notation[m.key] = extra.notation[other.key];
        if (!m.unit) m.unit = other.unit;
      }
    }
    for (const r of extra.rows) {
      const values = Object.fromEntries(
        d.metrics.map((m) => [m.key, r.values[extra.metrics.find((z) => z.column === m.column).key]]),
      );
      next.rows.push({ ...r, values, ref: name + ' ' + r.ref });
    }
    const c = { ...w.c, cutoff: Math.max(...E.rounds(next)) };
    E.assess(next, c, lang);
    dirty(w);
    Object.assign(w, { d: next, c, section: '', replay: false, short: false, context: null });
  }
  document.addEventListener(
    'toggle',
    (e) => {
      const k = e.target.dataset?.sec;
      if (k && e.target.open && e.target.isConnected) current().section = k;
    },
    true,
  );
  document.addEventListener('input', (e) => {
    const id = e.target.id;
    if (!id?.startsWith('oo')) return;
    const w = current(),
      v = e.target.value;
    if (id === 'ooReason') w.reason = v;
    if (['ooGoal', 'ooStrategy', 'ooEvidence', 'ooTargetUnit', 'ooProxyUnit', 'ooLimit'].includes(id)) {
      dirty(w);
      if (id === 'ooGoal') w.c.goal = v;
      if (id === 'ooStrategy') w.c.strategy = v;
      if (id === 'ooEvidence') w.context.note = v;
      if (id === 'ooTargetUnit') E.by(w.d, w.c.target).unit = v;
      if (id === 'ooProxyUnit') E.by(w.d, w.c.proxy).unit = v;
      if (id === 'ooLimit') w.c.limit = v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
    }
  });
  document.addEventListener(
    'change',
    async (e) => {
      const el = e.target,
        id = el.id,
        v = el.value;
      if (!id?.startsWith('oo') && !el.dataset.score) return;
      e.stopImmediatePropagation();
      const w = current(),
        c = w.c;
      try {
        if (el.files && el.files[0]) {
          const f = el.files[0];
          if (f.size > 12000000) throw Error(t('文件超过 12 MB。', 'Maximum file size is 12 MB.'));
          const raw = await f.text();
          if (w !== current()) return;
          if (id === 'ooAppend') append(w, E.parse(raw, lang), f.name);
          else {
            const p = /\.json$/i.test(f.name) ? readMeasurementProject(raw) : null;
            const parsed = E.parse(p ? p.raw : raw, lang);
            const src = {
              parsed,
              map: p ? p.map : MeasurementReview.autoMap(parsed),
              group: p?.group,
              title: p?.name || f.name,
              example: p?.example || false,
            };
            if (p) {
              group(src);
              if (src.groups[src.index]?.key !== p.group)
                throw Error(t('未找到项目指定的分组。', 'The saved group is missing from this table.'));
            }
            w.raw = src;
            w.section = 'import';
          }
        } else if (id.startsWith('ooMap')) {
          w.raw.map[id.slice(5)] = v;
          w.raw.groups = null;
        } else if (id === 'ooGroup') {
          w.raw.index = +v;
          return;
        } else if (el.dataset.score) {
          const key = el.dataset.score;
          if (el.checked && c.scores.length >= 8) throw Error(t('最多 8 列', 'Maximum of 8 columns'));
          dirty(w);
          c.scores = el.checked ? [...c.scores, key] : c.scores.filter((z) => z !== key);
        } else if (id === 'ooReference' || id === 'ooReason') return;
        else if (id === 'ooTag') {
          dirty(w);
          w.context.tag = v;
        } else if (['ooTarget', 'ooProxy'].includes(id)) {
          dirty(w);
          const k = id === 'ooTarget' ? 'target' : 'proxy',
            other = k === 'target' ? 'proxy' : 'target';
          if (c[other] === v) c[other] = c[k];
          c[k] = v;
          c.limit = null;
          c.scores = c.scores.filter((k) => k !== c.target);
        } else if (id === 'ooTargetDir' || id === 'ooProxyDir') {
          dirty(w);
          E.by(w.d, id === 'ooTargetDir' ? c.target : c.proxy).dir = +v;
        } else if (id === 'ooLimit' && v.trim() && !Number.isFinite(+v)) {
          throw Error(t('达标要求应为数值。', 'Criterion must be numeric.'));
        } else if (
          ['ooGoal', 'ooStrategy', 'ooEvidence', 'ooTargetUnit', 'ooProxyUnit', 'ooLimit'].includes(id)
        ) {
          // Avoid swallowing a button click on blur. The value is already in the draft.
          setTimeout(() => {
            if (
              w === current() &&
              !s.busy &&
              s.tab === 'objectives' &&
              !document.activeElement?.id?.startsWith('oo')
            )
              draw();
          }, 180);
          return;
        }
        draw();
      } catch (err) {
        draw();
        fail(err);
      }
    },
    true,
  );
  async function stored(k, p, w) {
    const data = await rpc({ ...p, op: k, project: s.project });
    if (current() !== w) return;
    const item = data.item;
    if (k === 'o_get') {
      const a = item.snapshot;
      E.assess(a.case, a.config, lang);
      setData(w, copy(a.case), copy(a.config));
      Object.assign(w, { context: copy(a.context || null), replay: !!a.replay, short: !!a.replay });
    }
    w.item = item;
    w.reason = '';
    w.section = '';
    s.tab = 'objectives';
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-o]');
    if (!b || s.busy) return;
    const a = b.dataset.o,
      k = b.dataset.k,
      w = current();
    try {
      if (a === 'file' || a === 'append') {
        $(a === 'file' ? 'ooFile' : 'ooAppend').click();
        return;
      }
      if (a === 'template') {
        csvOut('KIFORA52.csv', [['enzyme', 'batch', 'round', 'id', 'proxy', 'outcome']]);
        return;
      }
      if (a === 'match') {
        const roles = E.readGoal(w.d, $('ooGoal').value);
        if (!roles)
          throw Error(
            t(
              '无法唯一匹配这两个字段，请选择下面的指标。',
              'Could not match both labels. Use the selectors below.',
            ),
          );
        applyRoles(w, roles);
        draw();
        return;
      }
      if (a === 'group') {
        group(w.raw);
        draw();
        return;
      }
      if (a === 'use') {
        install(w.raw);
        return;
      }
      if (a === 'goto' || a === 'explain') {
        s.tab = 'objectives';
        if (a === 'explain') w.ask = t('为什么提出这项建议？', 'What supports this assessment?');
        draw();
        return;
      }
      if (a === 'ask' || a === 'library') {
        s.tab = a === 'ask' ? 'research' : 'knowledge';
        if (a === 'ask') {
          s.question = t(
            '解释当前代理指标与设计目标的关系',
            'Explain how the proxy agrees with the current objective',
          );
          s.net = false;
        }
        draw();
        scrollTo(0, 0);
        return;
      }
      if (a === 'round') setPeriod(w, +k);
      if (a === 'reset') setData(w, copy(w.d));
      if (a === 'export') {
        exportMd(w);
        return;
      }
      if (a === 'csv') {
        const d = E.slice(w.d, w.c.cutoff);
        csvOut('KIFORA_52_' + d.id + '.csv', [
          [
            'enzyme',
            'batch',
            'round',
            'id',
            ...d.metrics.map((m) => lab(m) + (m.unit ? ' (' + m.unit + ')' : '')),
            'source',
          ],
          ...d.rows.map((r) => [
            r.enzyme,
            r.batch,
            r.round,
            r.id,
            ...d.metrics.map((m) => r.values[m.key] ?? ''),
            r.ref,
          ]),
        ]);
        return;
      }
      if (a === 'attach') {
        const ref = refs().find((z) => z.id === $('ooReference').value);
        if (!ref || w.replay) return;
        dirty(w);
        w.context = { ...ref, report: s.r.id, stamp: s.r.created, tag: 'context', note: '' };
        w.section = 'evidence';
      }
      if (a === 'detach') {
        dirty(w);
        w.context = null;
        w.section = 'evidence';
      }
      if (['save', 'open', 'decide'].includes(a)) {
        if (a === 'decide' && !w.reason.trim())
          throw Error(t('请先填写依据。', 'Please provide your rationale.'));
        s.busy = true;
        const page = $('app');
        page.inert = true;
        try {
          if (a === 'save')
            await stored(
              'o_save',
              { snapshot: snapshot(w), parent: (w.item || w.base)?.id || null },
              w,
            );
          if (a === 'open') await stored('o_get', { id: k }, w);
          if (a === 'decide')
            await stored('o_decide', { id: w.item.id, status: k, reason: w.reason.trim() }, w);
        } finally {
          s.busy = false;
          page.inert = false;
        }
        await sync();
        draw();
        $('ooDecision')?.scrollIntoView({ block: 'center' });
        return;
      }
      draw();
    } catch (err) {
      fail(err);
    }
  });
  window.addEventListener('hashchange', () => {
    const hash = location.hash.slice(1);
    if (['objectives', 'research', 'memory', 'knowledge', 'graph'].includes(hash)) {
      s.tab = hash;
      draw();
      sync();
    }
  });
  return { page, poll, historyPanel, questionLink, route, explain, focused };
}
