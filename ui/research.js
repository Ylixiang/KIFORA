/* Local research desk. Public search requires explicit project input. */
const ResearchDesk = (() => {
  const apiNames = {
    library: 'KIFORA',
    pubmed: 'PubMed',
    europepmc: 'Europe PMC',
    crossref: 'Crossref',
    pmc: 'PMC',
    pmc_body: 'PMC · XML',
    openalex: 'OpenAlex',
    ec: 'ExPASy ENZYME',
    ec_local: 'EC · local',
    uniprot: 'UniProtKB',
    brenda: 'BRENDA',
  };
  const available = ['pubmed', 'europepmc', 'crossref', 'pmc', 'openalex', 'ec', 'uniprot', 'brenda'];
  const labels = () => ({
    research: t('科研对话', 'Research'),
    objectives: t('自适应目标', 'Objectives'),
    knowledge: t('知识库', 'Library'),
    graph: t('证据图谱', 'Evidence graph'),
    memory: t('项目记忆', 'Memory'),
  });
  const stage = (k) =>
    ({
      plan: t('理解问题', 'Plan'),
      local: t('检索本地证据', 'Local search'),
      providers: t('查询公开数据库', 'Public search'),
      verify: t('交叉核对标识符', 'Check identifiers'),
      read: t('读取许可正文', 'Read licensed text'),
      review: t('审查证据', 'Review evidence'),
      archive: t('保存报告', 'Save report'),
      queue: t('排队中', 'Queued'),
      index: t('索引本地文档', 'Index file'),
    })[k] || k;
  const purpose = (k) =>
    ({
      association: t('性状关系', 'Association'),
      controls: t('对照与重复', 'Controls'),
      kinetics: t('数据覆盖', 'Coverage'),
      memory: t('项目决策', 'Decisions'),
      activity: t('活性汇总', 'Activity'),
      annotation: t('酶学注释', 'Annotation'),
      literature: t('文献核对', 'Literature'),
      review: t('证据复核', 'Review'),
    })[k] || k;
  const stateName = (k) =>
    ({
      live: t('实时', 'Live'),
      cached: t('缓存', 'Cache'),
      empty: t('无结果', 'No results'),
      failed: t('不可用', 'Unavailable'),
      stale: t('旧缓存', 'Stale cache'),
      skipped: t('未执行', 'Skipped'),
      local: t('本地', 'Local'),
      archive: t('历史记录', 'Saved'),
    })[k] || k;
  const err = (k) =>
    ({
      claim_format: t(
        '证据核对表需填写完整，value 列只填数值。',
        'Complete all evidence fields and use decimal values.',
      ),
      rate_limit: t('达到访问限额', 'Rate limited'),
      credentials: t('缺少账号配置', 'Credentials needed'),
      timeout: t('查询超时', 'Timeout'),
      no_pmcid: t('缺少 PMCID', 'No PMCID'),
      public_terms_only: t(
        '请移除公开检索词中的项目标识、私密信息或网址。',
        'Remove project identifiers, private information or URLs from public fields.',
      ),
      public_terms_required: t(
        '请填写与所选来源匹配的公开检索词或酶名。',
        'Enter public terms or an enzyme matching the sources.',
      ),
      empty_field: t('请填写所需字段。', 'Fill in the required field.'),
      file_type: t('无法读取文件格式或编码。', 'Check format and encoding.'),
      no_text: t('没有可提取的文本。扫描件请先转为文本。', 'No text found. Scanned pages require OCR.'),
      file_size: t('单文件限 12 MB。', 'Maximum 12 MB per file.'),
      chunk_limit: t('文本超过 900 段，请拆分。', 'Split documents over 900 passages.'),
      busy: t('正在处理其他请求，请稍后重试。', 'Busy. Try again shortly.'),
      brenda_ec_required: t('需要完整 EC 编号', 'Full EC number required'),
      unavailable: t('未收到有效响应', 'No valid response'),
      missing_report: t('当前项目没有这条记录。', 'Report unavailable for this project.'),
      already_decided: t('此版本已有决定，请刷新。', 'Decision already recorded. Reload this version.'),
      invalid_snapshot: t('版本内容不完整。', 'Invalid snapshot.'),
      snapshot_too_large: t(
        '复核版本超过 2 MiB。请缩小数据范围。',
        'Snapshot exceeds 2 MiB. Reduce the scope.',
      ),
      missing_version: t('本项目没有该版本。', 'Version unavailable in this project.'),
      invalid_field: t('请核对输入字段。', 'Check input fields.'),
      request_failed: t('请求未完成。请检查文件和本机服务。', 'Check files and local service.'),
    })[k] || k;
  const s = {
    tab: Object.keys(labels()).includes(location.hash.slice(1)) ? location.hash.slice(1) : 'research',
    project: 'default',
    question: '',
    terms: '',
    ec: '',
    net: false,
    sources: new Set(available),
    force: false,
    info: null,
    r: null,
    saved: true,
    step: '',
    warning: '',
    draft: '',
    focus: 'project',
    busy: false,
    model: true,
    libraryFilter: '',
    planOpen: false,
  };
  const T = (v) => v?.[lang] ?? v?.zh ?? '';
  const small = (a, v) => `<span class="re-label">${esc(a)}<b>${esc(v)}</b></span>`;
  const click = (act, text, css = '', value = '', attrs = '') =>
    `<button type="button" class="${css}" data-rx="${act}" data-key="${esc(value)}" ${attrs}>${text}</button>`;
  const ds = () => (s.busy || !online ? 'disabled' : '');
  const value = (id, label, v, ph = '', mx = 140) =>
    `<label class="re-field">${esc(label)}<input id="${id}" maxlength="${mx}" value="${esc(v)}" placeholder="${esc(ph)}" ${s.busy ? 'disabled' : ''}></label>`;
  const check = (id, title, checked, attr = '') =>
    `<label class="re-toggle"><input class="check" type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${s.busy ? 'disabled' : ''} ${attr}> ${esc(title)}</label>`;
  const stamp = (v) =>
    v
      ? new Date(v).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          year: 'numeric',
        })
      : '';
  const link = (url, txt) =>
    /^https:\/\/[a-z0-9.-]+\//i.test(url || '')
      ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(txt)} ↗</a>`
      : esc(txt);
  const objectives = ObjectivePanel(s, draw, rpc, sync, changeProject);
  function nav() {
    const projects = [...new Set(['default', s.project, ...(s.info?.projects || [])])];
    return `<div class="re-head"><div class="re-mark"><div class="re-symbol">${ico('book')}</div><div><span class="re-cap">KIFORA &nbsp; / &nbsp; RESEARCH</span><h2>${t('研究与证据', 'Research & evidence')}</h2></div></div>
 <div class="row">${choose(
   'rxProject',
   t('项目', 'Project'),
   projects.map((k) => [k, k]),
   s.project,
   s.busy ? 'disabled' : '',
 )}${click('new', t('＋ 新项目', '+ Project'), 'btn compact', '', ds())}</div></div>
 <div class="re-tabs">${Object.entries(labels())
   .map(([k, v]) => click('tab', v, s.tab === k ? 'focus' : '', k, `aria-pressed="${k === s.tab}"`))
   .join('')}</div>
 ${!online ? `<div class="note warn">${t('请启动本地 KIFORA 服务并打开终端显示的网址，以便检索资料和保存记录。', 'Start the local KIFORA service and open the URL in the terminal to search and save records.')}</div>` : ''}
 ${s.warning ? `<div role="alert" class="note error">${esc(s.warning)}</div>` : ''}`;
  }
  function controls() {
    const library = s.tab === 'knowledge';
    return `<aside class="card col re-controls">
 <div class="row spread"><h3>${library ? t('检索知识库', 'Search knowledge') : t('研究问题', 'Research question')}</h3>${pill(library ? t('知识库', 'Library') : t('智能体', 'Agent'))}</div>
 ${library ? '' : objectives.questionLink()}
 <textarea id="rxQuestion" maxlength="1200" aria-label="${t('本地问题', 'Local question')}" rows="4" ${s.busy ? 'disabled' : ''} placeholder="${t('输入问题，或检索本项目的附件…', 'Ask a question or search this project…')}">${esc(s.question)}</textarea>
 <div class="re-divider">${check('rxNet', t('联网检索公开资料', 'Search public sources'), s.net)}</div>
 ${
   s.net
     ? `${click('suggest', t('根据问题拟定检索词', 'Suggest terms from question'), 'link', '', ds())}${value('rxTerms', t('公开文献检索词或 DOI', 'Public terms or DOI'), s.terms, 'e.g. enzyme kinetics', 280)}
 ${value('rxEC', t('公开酶名或 EC 编号', 'Public enzyme name or EC'), s.ec, 'e.g. 3.2.1.23')}
 <details id="rxProviders" ${s.planOpen || library ? 'open' : ''}><summary>${t('选择数据库', 'Choose sources')} · ${s.sources.size}</summary><div class="re-options">${available.map((k) => check('rxSrc_' + k, apiNames[k], s.sources.has(k))).join('')}</div>
 ${check('rxFresh', t('重新查询，跳过 24 小时缓存', 'Refresh past the 24-hour cache'), s.force)}
 <div class="sub">${t('PMC 按检索到的 PMCID 核验。BRENDA 需账号和 EC 编号。', 'PMC uses retrieved PMCIDs. BRENDA needs credentials and an EC number.')}</div></details>`
     : ''
 }
 ${!library ? check('rxModel', t('本地模型辅助理解问题', 'Local intent classification'), s.model) : ''}
 <p class="sub">${s.net ? t('检索时会向所选服务发送上方公开字段和文献标识符。请先核对检索词，勿填写保密信息。', 'Search sends the public fields above and record identifiers to selected services. Check the terms for confidential information before submitting.') : t('仅检索本机项目记录，不发出外部请求。', 'Local project only. No external requests.')}</p>
 ${click('go', `${ico(s.busy ? 'clock' : 'search')} ${s.busy ? t('处理中…', 'Working…') : library ? t('检索并归档', 'Search & save') : t('开始复核', 'Run review')}`, 'btn primary wide', '', ds())}
 <div id="rxProgress" role="status" class="sub good">${s.busy ? stage(s.step) : ''}</div>
 ${uploadPanel()}
 </aside>`;
  }
  function uploadPanel() {
    return `<div class="re-divider"><h4>${t('本地资料', 'Local documents')} · ${s.info?.files?.length || 0}</h4>
 <input id="rxFile" type="file" hidden accept=".txt,.md,.csv,.tsv,.pdf,.docx,.xlsx">${click('upload', ico('upload') + t('导入本地文件', 'Index a file'), 'btn compact', '', ds())}
 <div class="pad"><button class="link" data-rx="template">${t('下载数值核对表模板', 'Get evidence ledger template')}</button></div><div class="sub pad">PDF · DOCX · XLSX · CSV · TSV · TXT · MD<br>${t('每份最多 12 MB，最多 900 段，仅索引文本。', '12 MB and 900 passages per file. Text only.')}</div></div>`;
  }

  function refsLine(ids = []) {
    return ids
      .map((k) => click('node', esc(k.length > 24 ? k.slice(0, 8) : k), 're-ref', k))
      .join(' ');
  }
  function statusBlock(r) {
    const good = new Set(
      r.calls.filter((c) => c.state === 'live').map((c) => c.source.replace('pmc_body', 'pmc')),
    );
    const failed = r.calls.filter((c) => c.error);
    return `<details class="re-block" id="rxStatus" ${s.tab === 'knowledge' ? 'open' : ''}><summary>${t('检索记录', 'Retrieval log')} · ${good.size} ${t('个实时来源', 'live providers')}${failed.length ? '　' + t('需关注', 'Check') + ' ' + failed.length : ''}</summary>
 <p class="sub">${t('状态按本次报告生成时的响应记录。未返回更新标记不代表无更正或撤稿。', 'States reflect the time of this report. A missing update flag does not rule out corrections or retractions.')}</p>
 ${
   r.calls.length
     ? table(
         [
           t('来源', 'Provider'),
           t('状态', 'State'),
           t('记录', 'Records'),
           t('检索词或标识符', 'Term or ID'),
           t('时间', 'Retrieved'),
         ],
         r.calls.map((c) => [
           apiNames[c.source] || c.source,
           stateName(c.state) + (c.error ? ' · ' + err(c.error) : ''),
           c.count,
           c.term,
           stamp(c.at),
         ]),
       )
     : t('未查询外部接口。', 'No external queries.')
 }
 <div class="row pad">${r.log.map((k) => pill(stage(k.action), 'grey')).join('')}</div>
 <p class="sub">${t('问题分类', 'Intent')} · ${esc(r.planner === 'rules' ? t('本地规则', 'Local rules') : r.planner)} ${r.initial && r.initial !== r.intent ? esc(purpose(r.initial) + ' → ' + purpose(r.intent) + t('（按明确比较项复核）', ' (explicit comparison checked)')) : ''}　${t('附件检索', 'File search')} · ${esc(r.engine === 'none' ? t('无附件', 'No files') : r.engine)}</p></details>`;
  }
  function refCard(z) {
    const item = `<div class="row spread"><div class="row">${pill(z.id, 'grey')}${pill({ enzyme: t('酶学注释', 'Annotation'), article: t('论文', 'Paper'), review: t('综述', 'Review'), preprint: t('预印本', 'Preprint'), notice: t('出版通知', 'Notice') }[z.kind] || z.kind)}<span class="sub">${esc(z.year || z.release || '')} ${z.archived ? stamp(z.archived) : ''}</span></div>${click('node', t('查看溯源', 'Trace'), 'link', z.id)}</div>`;
    return `<article class="re-paper" id="ref-${esc(z.id)}">${item}
 <h4>${link(z.url, z.title)}</h4><p class="sub">${esc([z.journal, z.doi && 'DOI ' + z.doi, z.pmid && 'PMID ' + z.pmid, z.pmcid].filter(Boolean).join(' · '))}</p>
 ${z.status ? `<div class="note warn">${esc(z.status)}</div>` : ''}
 ${z.kind === 'enzyme' ? `<p>${esc(z.text)}</p><span class="sub">${esc(z.evidence || '')}</span>` : ''}
 ${z.excerpt ? `<blockquote>${esc(z.excerpt)}<div class="sub">${esc([z.author, z.section || t('摘要摘录', 'Abstract excerpt'), z.license].filter(Boolean).join(' · '))}</div></blockquote>` : ''}
 ${z.paragraphs ? `<p class="sub">${t('正文已核对', 'Body checked')} · ${z.paragraphs} ${t('段', 'paragraphs')}　${esc((z.mentioned || []).join(' · '))}</p>` : ''}
 <div class="re-sources">${z.via.map((a) => link(a.url, apiNames[a.source] || a.source)).join(' ')}</div></article>`;
  }
  function sources(r) {
    const filtered = r.refs.filter((z) =>
      JSON.stringify([z.title, z.doi, z.text, z.year, z.pmid, z.pmcid, z.via.map((x) => x.source)])
        .toLowerCase()
        .includes(s.libraryFilter.trim().toLowerCase()),
    );
    return `<div class="card col"><div class="row spread"><h3>${t('文献与酶学证据', 'Literature and annotations')} · ${r.refs.length}</h3>
 <input id="rxFilter" placeholder="${t('筛选标题、DOI 或来源', 'Filter title, DOI or source')}" value="${esc(s.libraryFilter)}"></div>
 <div id="rxCards">${filtered.map(refCard).join('') || `<div class="sub">${t('暂无匹配来源。', 'No matching records.')}</div>`}</div></div>`;
  }
  function right() {
    if (s.tab === 'research' && objectives.focused()) return objectives.explain();
    const r = s.r;
    if (!r)
      return `<article class="card col"><h3>${t('从可核验的问题开始', 'Start with a verifiable question')}</h3><p>${t('填写研究问题。可以选择导入项目文件，或单独填写公开检索词与酶名。', 'Ask a question. Add project documents or enter separate public search terms and enzyme names.')}</p></article>`;
    const library = s.tab === 'knowledge';
    const lead = r.answers[0];
    return `<div class="col" id="rxResult"><article class="card col">
 <div class="row spread"><div class="row">${pill(s.saved ? t('已存报告', 'Saved report') : t('本次复核', 'New report'))}${pill(purpose(r.intent), 'grey')} <span class="sub">${stamp(r.created)}</span></div>
 ${click('export', ico('download') + t('导出报告', 'Export report'), 'btn compact')}</div>
 <h3 class="re-question">${esc(r.question)}</h3>
 <div class="re-facts">${small(t('待核对项', 'Checks'), r.facts.length)}${small(t('文献去重后', 'Publications'), r.refs.filter((z) => z.kind !== 'enzyme').length)}${small(t('酶学记录', 'Annotations'), r.refs.filter((z) => z.kind === 'enzyme').length)}${small(t('本地片段', 'Passages'), r.findings.length)}</div>
 ${lead && !library ? `<div class="note ${lead.level === 'conflict' ? 'warn' : ''}">${esc(T(lead))} ${refsLine(lead.refs)}</div>` : ''}
 ${r.matches?.length ? `<div class="sub">${t('按内容匹配', 'Related by text')} · ${esc(r.retrieval)}　${refsLine(r.matches.map((x) => x.id))}</div>` : ''}
 ${statusBlock(r)}
 ${
   !library && r.answers.length > 1
     ? `<details class="re-block" open><summary>${t('证据解读与限制', 'Evidence and limitations')}</summary>${r.answers
         .slice(1)
         .map((z) => `<p class="re-claim ${esc(z.level)}">${esc(T(z))} ${refsLine(z.refs)}</p>`)
         .join('')}</details>`
     : ''
 }
 ${r.facts.length ? `<details class="re-block"><summary>${t('核对项目和来源位置', 'Evidence checks and source locations')} · ${r.facts.length}</summary>${r.facts.map((f) => `<p class="re-claim ${esc(f.level)}">${esc(T(f))} ${refsLine([f.id])}<br><span class="sub">${f.sources.map(esc).join(' · ')}</span></p>`).join('')}</details>` : ''}
 ${r.findings.map((f) => `<section class="re-paper"><h4>${esc(f.name)} · ${esc(f.locator)} ${refsLine([f.id])}</h4><p>${esc(f.text)}</p></section>`).join('')}
 </article>${sources(r)}</div>`;
  }

  function graph() {
    if (objectives.focused()) return objectives.explain();
    const r = s.r;
    if (!r) return right();
    const nodes = new Map();
    nodes.set('project', {
      id: 'project',
      title: r.project,
      text: r.question,
      kind: t('研究问题', 'Research question'),
    });
    for (const f of r.facts)
      nodes.set(f.id, { ...f, title: f.id, text: T(f), kind: t('项目证据', 'Evidence') });
    for (const f of r.files)
      nodes.set(f.id, {
        ...f,
        title: f.name,
        text: 'SHA-256 · ' + f.sha256,
        kind: t('原始文件', 'Source file'),
      });
    for (const f of r.refs)
      nodes.set(f.id, {
        ...f,
        title: f.title,
        text: f.excerpt || f.text,
        kind: t('公开来源', 'Public source'),
      });
    for (const f of r.findings)
      nodes.set(f.id, { ...f, title: f.name + ' · ' + f.locator, kind: t('本地片段', 'Passage') });
    for (const f of r.memory)
      nodes.set(f.id, { ...f, title: stamp(f.created), text: f.body, kind: t('研究决策', 'Decision') });
    const relations = {
      related: t('文本相关', 'text match'),
      reviews: t('复核', 'reviews'),
      from: t('来自', 'from'),
      context: t('背景', 'context'),
      indexed: t('收录于', 'indexed by'),
      note: t('记录', 'notes'),
      passage: t('提及', 'mentions'),
    };
    for (const [a, rel, b] of r.edges)
      if (!nodes.has(b))
        nodes.set(b, {
          id: b,
          title: apiNames[b] || b,
          text: t(
            '数据库索引，不能计为独立实验证据。',
            'A source index is not independent experimental evidence.',
          ),
          kind: t('数据库', 'Database'),
        });
    const focus = nodes.get(s.focus) || nodes.get('project'),
      key = focus.id;
    const edges = r.edges.filter(([a, , b]) => a === key || b === key);
    const option = (n) =>
      `<option value="${esc(n.id)}" ${key === n.id ? 'selected' : ''}>${esc((n.id.length < 20 ? n.id + ' · ' : '') + n.title.slice(0, 68))}</option>`;
    return `<article class="card col"><div class="row spread"><h3>${t('双向溯源', 'Trace evidence')} · ${nodes.size} ${t('节点', 'nodes')} / ${r.edges.length} ${t('关联', 'links')}</h3>${click('tab', t('返回报告', 'Back to report'), 'btn compact', 'research')}</div>
 <select id="rxNode" class="wide" aria-label="${t('选择证据', 'Select evidence')}">${[...nodes.values()].map(option).join('')}</select>
 <div class="re-graph"><section class="re-focus"><span class="re-cap">${esc(focus.kind)}</span><h3>${focus.url ? link(focus.url, focus.title) : esc(focus.title)}</h3><p>${esc(focus.text || '')}</p>
 ${(focus.sources || []).map((k) => `<p class="sub mono">${esc(k)}</p>`).join('')}</section>
 <div class="re-neighbors">${edges
   .map(([a, rel, b]) => {
     const x = nodes.get(a === key ? b : a);
     return click(
       'node',
       `<span class="sub">${a === key ? '→' : '←'} ${relations[rel]} · ${esc(x.kind)}</span><b>${esc(x.title)}</b>${x.zh ? `<span>${esc(T(x))}</span>` : ''}`,
       're-neighbor',
       x.id,
     );
   })
   .join('')}</div></div></article>`;
  }
  function memory() {
    const x = s.info || { notes: [], history: [], files: [] };
    return `<div class="re-grid"><div class="card col"><h3>${t('记录决策与依据', 'Decision log')}</h3>
 <textarea id="rxDraft" placeholder="${t('记录本次发现、局限或项目判断…', 'Record a finding, caveat or decision…')}" maxlength="2500" rows="5">${esc(s.draft)}</textarea>
 <span class="sub">${t('关联报告', 'Linked report')} · ${esc(!s.r || !x.history.some((h) => h.id === s.r.id) ? t('仅项目', 'Project only') : stamp(s.r.created))}</span>
 ${click('note', t('保存记录', 'Save decision'), 'btn primary', '', ds())}
 ${x.notes.map((n) => `<div class="re-paper"><span class="sub">${stamp(n.created)} ${n.report ? click('open', t('查看报告', 'Report'), 'link', n.report) : ''}</span><p>${esc(n.body)}</p></div>`).join('')}
 </div><div class="col"><article class="card col"><div class="row spread"><h3>${t('可复核的项目历史', 'Project history')}</h3>${click('backup', t('导出项目记录', 'Export records'), 'btn compact', '', s.info ? ds() : 'disabled')}</div>
 <div class="sub">${t('同一台电脑上的不同端口共享记录。每次复核保留独立快照，已保存报告不会随原表自动修改。', 'History persists across local ports. Each review saves an independent snapshot. Saved reports stay unchanged when sources change.')}</div>
 ${x.history.map((h) => click('open', `<b>${esc(h.question)}</b><span class="sub">${stamp(h.created)}　${h.mode === 'agent' ? t('智能体', 'Agent') : t('知识库', 'Library')}</span>`, 're-log', h.id)).join('') || t('本机暂无此项目记录。', 'No local history yet.')}
 </article><article class="card col">${uploadPanel()}${x.files.map((f) => `<div class="re-paper"><h4>${esc(f.name)}</h4><div class="sub mono">${esc(f.sha)}<br>${f.parts} ${t('段', 'passages')} · ${stamp(f.created)}</div></div>`).join('')}</article></div></div>`;
  }
  function page() {
    return `<div class="re-page col">${nav()}${s.tab === 'objectives' ? objectives.page() : s.tab === 'memory' ? objectives.historyPanel() + memory() : s.tab === 'graph' ? graph() : `<div class="re-grid">${controls()}${right()}</div>`}</div>`;
  }
  function draw() {
    if (view !== 'research') return;
    try {
      history.replaceState(null, '', '#' + s.tab);
    } catch {}
    chrome();
    $('app').innerHTML = page();
  }
  function ask(q) {
    view = 'research';
    s.tab = 'research';
    s.question = q;
    s.net = false;
    draw();
    sync();
  }
  async function rpc(data) {
    const r = await fetch('/api/research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-KIFORA-Research': '5.1' },
      body: JSON.stringify({ project: s.project, ...data }),
    });
    const reply = await r.json();
    if (!r.ok || reply.error) throw Error(err(reply.error || 'request_failed'));
    return reply;
  }
  async function sync() {
    if (!online) return;
    const p = s.project;
    try {
      const x = await rpc({ op: 'overview' });
      if (s.project !== p) return;
      s.info = x;
      if (!s.busy) await objectives.poll(p);
      if (s.project !== p) return;
      onlineReady = true;
      if (view === 'research' && !s.busy && !document.activeElement?.id?.match(/^(rx|oo)/)) draw();
    } catch (e) {
      if (s.project === p) {
        s.warning = e.message;
        draw();
      }
    }
  }
  async function execute(data) {
    s.busy = true;
    s.step = 'queue';
    s.warning = '';
    draw();
    try {
      const job = await rpc(data);
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 560));
        const j = await rpc({ op: 'status', ticket: job.ticket });
        if (j.done) return j.result;
        s.step = j.step;
        if ($('rxProgress')) $('rxProgress').textContent = stage(j.step) + '…';
      }
    } finally {
      s.busy = false;
      s.step = '';
    }
  }
  function selectReport(r, saved) {
    s.r = r;
    s.saved = saved;
    s.focus = 'project';
    s.libraryFilter = '';
  }
  function exportReport() {
    const r = s.r;
    const safe = (v) => md(String(v ?? '')).replace(/^([-+>])/, '\\$1');
    const items = [
      `# KIFORA · ${safe(r.project)}`,
      safe(r.question),
      r.created + ' · ' + r.id,
      r.planner + ' · ' + purpose(r.intent),
      '## ' + t('证据解读', 'Findings'),
      ...r.answers.map((x) => safe(T(x)) + ' ' + x.refs.map((k) => '[' + safe(k) + ']').join(' ')),
      '## ' + t('项目依据', 'Project evidence'),
      ...r.facts.map(
        (f) => '**' + safe(f.id) + '** ' + safe(T(f)) + '\n\n' + f.sources.map(safe).join(' · '),
      ),
      ...r.findings.map((x) => safe(x.id + ' · ' + x.name + ' · ' + x.locator) + '\n\n' + safe(x.text)),
      '## ' + t('来源', 'References'),
      ...r.refs.map(
        (z) =>
          '**' +
          z.id +
          '** ' +
          safe(z.title) +
          ' · ' +
          safe(z.year) +
          ' · ' +
          z.via
            .map((a) => `[${apiNames[a.source]}](${encodeURI(a.url).replaceAll(')', '%29')})`)
            .join(' / ') +
          ' ' +
          safe(z.status || '') +
          ' ' +
          safe(z.license || ''),
      ),
      '## ' + t('查询记录', 'Retrieval log'),
      ...r.calls.map((c) =>
        [apiNames[c.source], safe(c.term), stateName(c.state), c.count, c.at, err(c.error)].join(' · '),
      ),
      ...r.files.map((f) => safe(f.name) + ' · ' + f.sha256),
    ];
    download('KIFORA_' + r.id.slice(0, 8) + '_' + lang + '.md', items.join('\n\n'));
  }

  async function changeProject(p) {
    if (!p || s.busy || p === s.project) return;
    if (
      s.draft &&
      !confirm(
        t('切换项目将丢弃未保存的备注，是否继续？', 'Discard the unsaved note and switch projects?'),
      )
    ) {
      draw();
      return;
    }
    Object.assign(s, {
      project: p,
      question: '',
      terms: '',
      ec: '',
      r: null,
      sources: new Set(available),
      force: false,
      planOpen: false,
      info: null,
      saved: true,
      draft: '',
      warning: '',
      net: false,
      focus: 'project',
      libraryFilter: '',
    });
    draw();
    await sync();
    if (s.info?.history?.length && s.project === p) {
      const report = await rpc({ op: 'get', id: s.info.history[0].id });
      if (report.project !== s.project || s.busy) return;
      selectReport(report, true);
      draw();
    }
  }
  document.addEventListener('input', (e) => {
    const k = {
      rxQuestion: 'question',
      rxTerms: 'terms',
      rxEC: 'ec',
      rxDraft: 'draft',
      rxFilter: 'libraryFilter',
    }[e.target.id];
    if (k) s[k] = e.target.value;
    if (k === 'libraryFilter' && $('rxCards')) {
      const fragment = document.createElement('template');
      fragment.innerHTML = sources(s.r);
      $('rxCards').innerHTML = fragment.content.querySelector('#rxCards').innerHTML;
    }
  });
  document.addEventListener(
    'change',
    async (e) => {
      const el = e.target,
        id = el.id;
      if (!id.startsWith('rx')) return;
      e.stopImmediatePropagation();
      try {
        if (id === 'rxProject') await changeProject(el.value);
        if (id === 'rxNet') {
          s.net = el.checked;
          draw();
        }
        if (id === 'rxModel') s.model = el.checked;
        if (id === 'rxFresh') s.force = el.checked;
        if (id === 'rxNode') {
          s.focus = el.value;
          draw();
        }
        if (id.startsWith('rxSrc_')) {
          const k = id.slice(6);
          if (el.checked) s.sources.add(k);
          else s.sources.delete(k);
          s.planOpen = true;
          draw();
        }
        if (id === 'rxFile' && el.files[0]) {
          const f = el.files[0];
          if (f.size > 12000000) throw Error(err('file_size'));
          const p = s.project;
          const raw = await new Promise((ok, no) => {
            const reader = new FileReader();
            reader.onload = () => ok(reader.result.split(',')[1]);
            reader.onerror = no;
            reader.readAsDataURL(f);
          });
          if (s.project !== p) return;
          const result = await execute({ op: 'upload', name: f.name, blob: raw });
          await sync();
          draw();
          notify(
            result.existing
              ? t('文件已索引。', 'Already indexed.')
              : t('已建立本地索引', 'Indexed locally') +
                  ' · ' +
                  result.parts +
                  ' · ' +
                  (result.semantic ? 'MiniLM' : t('词项', 'Keywords')),
          );
        }
      } catch (e) {
        s.warning = e.message;
        draw();
      }
    },
    true,
  );
  document.addEventListener(
    'toggle',
    (e) => {
      if (e.target.id === 'rxProviders') s.planOpen = e.target.open;
    },
    true,
  );
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-rx]');
    if (!b) return;
    const action = b.dataset.rx,
      k = b.dataset.key;
    try {
      switch (action) {
        case 'suggest': {
          const q = $('rxQuestion').value.trim();
          const project = s.project;
          const res = await rpc({ op: 'suggest', question: q });
          if (project !== s.project || !s.net || q !== s.question.trim()) return;
          if (!res.terms)
            throw Error(
              t(
                '未匹配公开酶名，请直接填写公开检索词。',
                'No public enzyme name matched. Enter search terms manually.',
              ),
            );
          s.terms = res.terms;
          s.ec = res.enzyme;
          draw();
          notify(
            t('已拟定，可编辑。尚未联网。', 'Editable terms prepared locally. No external query yet.'),
          );
          break;
        }
        case 'go': {
          if (s.busy) return;
          if (s.tab === 'research' && objectives.route($('rxQuestion').value)) break;
          if (s.net && s.sources.size === 0)
            throw Error(
              t('请选择至少一个来源，或关闭联网。', 'Select a provider or turn off public search.'),
            );
          const mode = s.tab === 'research' ? 'agent' : 'library';
          const q = $('rxQuestion').value.trim();
          const data = {
            op: 'run',
            mode,
            question: q,
            terms: s.net ? s.terms : '',
            enzyme: s.net ? s.ec : '',
            force: s.force,
            planner: s.model,
            sources: s.net ? [...s.sources] : [],
          };
          const result = await execute(data);
          selectReport(result, false);
          await sync();
          draw();
          if (innerWidth < 850) $('rxResult')?.scrollIntoView();
          break;
        }
        case 'tab':
          s.tab = k;
          draw();
          break;
        case 'node':
          s.tab = 'graph';
          s.focus = k;
          draw();
          scrollTo(0, 0);
          break;
        case 'export':
          exportReport();
          break;
        case 'template':
          csvOut('KIFORA_claims.csv', [['claim', 'condition', 'unit', 'source', 'value']]);
          break;
        case 'upload':
          $('rxFile').click();
          break;
        case 'new': {
          const name = prompt(
            t(
              '输入本地项目名，首次复核、导入或记录后保存。',
              'Local project name. Saved on first review, import or note.',
            ),
          )?.trim().replace(/\s+/g, ' ');
          if (name && name.length > 64)
            throw Error(t('项目名最多 64 个字符', 'Use up to 64 characters.'));
          if (name) await changeProject(name);
          break;
        }
        case 'open':
          const report = await rpc({ op: 'get', id: k });
          if (report.project !== s.project || s.busy) return;
          selectReport(report, true);
          s.tab = 'research';
          s.question = s.r.question;
          s.terms = s.r.terms || '';
          s.ec = s.r.enzyme || '';
          s.net = false;
          s.sources = new Set(
            s.r.calls
              .map((c) => (c.source === 'pmc_body' ? 'pmc' : c.source))
              .filter((k) => available.includes(k)),
          );
          if (!s.sources.size) s.sources = new Set(available);
          draw();
          break;
        case 'note': {
          if (!s.draft.trim()) throw Error(err('empty_field'));
          const project = s.project, draft = s.draft;
          const rid = s.info?.history?.some((h) => h.id === s.r?.id) ? s.r.id : '';
          await rpc({ op: 'note', id: rid, body: s.draft });
          if (s.project !== project) return;
          if (s.draft === draft) s.draft = '';
          await sync();
          draw();
          break;
        }
        case 'backup':
          download(
            'KIFORA_research_history.json',
            JSON.stringify(
              {
                project: s.project,
                recent: s.info.history,
                notes: s.info.notes,
                fileMetadata: s.info.files,
                currentReport: s.r,
              },
              null,
              2,
            ),
            'application/json',
          );
          break;
      }
    } catch (e) {
      s.warning = e.message;
      draw();
      notify(e.message);
    }
  });
  return { view: page, render: draw, sync, ask, objectives };
})();
