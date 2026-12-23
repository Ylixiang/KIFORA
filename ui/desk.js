'use strict';
const $ = (id) => document.getElementById(id);
let lang = 'zh';
try {
  lang = localStorage.getItem('kifora.agent.lang') === 'en' ? 'en' : 'zh';
} catch {}
const t = (zh, en) => (lang === 'en' ? en : zh);
const online = location.protocol === 'http:' && location.hostname === '127.0.0.1';
const esc = (v) =>
  String(v ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fnum = (v, d = 3) => (v == null || !Number.isFinite(v) ? '—' : String(+v.toFixed(d)));
const md = (v) =>
  String(v ?? '')
    .replace(/[\\|*_<>`#\[\]()!]/g, '\\$&')
    .replace(/[\n\r]+/g, ' ');
const ico = (k) =>
  `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${
    {
      find: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM6 10h8m-4-4v8',
      search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z',
      scaffold: 'M3 3c0 11 18 7 18 18M21 3C21 14 3 10 3 21M4 6h16M8 10h8M8 14h8M4 18h16',
      models: 'M4 20V4m0 16h17M8 16v-4h3v4zm5 0V6h3v10zm5 0V9h3v7z',
      rounds: 'M4 3v17h17M8 15l4-5 3 2 6-7m0 0h-5m5 0v5',
      feedback: 'M3 12a9 9 0 0 1 15-6l2 2m0-5v5h-5M21 12a9 9 0 0 1-15 6l-2-2m0 5v-5h5m0-4 2 2 4-4',
      arrow: 'M3 12h17M14 5l7 7-7 7',
      back: 'M21 12H4M10 5l-7 7 7 7',
      go: 'M6 18 18 6M7 6h11v11',
      download: 'M12 3v12m-5-5 5 5 5-5M3 16v4h18v-4',
      upload: 'M12 16V4M6 10l6-6 6 6M3 16v4h18v-4',
      play: 'M6 4l14 8L6 20z',
      clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 6v6l4 2',
      book: 'M12 5Q7 2 2 4v15q5-2 10 1 5-3 10-1V4q-5-2-10 1v15',
    }[k] || ''
  }"/></svg>`;
const btn = (a, label, icon = '', cls = '', attrs = '') =>
  `<button type="button" class="btn ${cls}" data-a="${a}" ${attrs}>${icon ? ico(icon) : ''}${label}</button>`;
const choose = (id, label, pairs, sel, attrs = '') =>
  `<label>${esc(label)}<select id="${id}" aria-label="${esc(label || t('酶类', 'Enzyme class'))}" ${attrs}>${pairs.map((r) => `<option value="${esc(r[0])}" ${r[0] === sel ? 'selected' : ''}>${esc(r[1])}</option>`).join('')}</select></label>`;
const tile = (a, v) =>
  `<div class="tile"><span class="sub">${esc(a)}</span><b class="${String(v).length > 14 ? 'long' : ''}">${esc(v)}</b></div>`;
const pill = (v, c = '') => `<span class="pill ${c}">${esc(v)}</span>`;
const table = (cols, rows, html = false) =>
  `<div class="scroll"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td class="${!html && String(c).length > 32 ? 'flow' : ''}">${html ? c : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const fileButton = (id, label) =>
  `<input type="file" id="${id}" hidden accept=".tsv,.csv,text/csv,text/tab-separated-values">${btn('file', label, 'upload', '', 'data-target="' + id + '"')}`;
const download = (file, raw, typ = 'text/markdown') => {
  const a = document.createElement('a');
  a.download = file;
  a.href = URL.createObjectURL(new Blob([raw], { type: typ + ';charset=utf-8' }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
function csvOut(name, rows) {
  const safe = (x) => {
    let s = String(x ?? '');
    if (typeof x === 'string' && /^\s*[+=@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  download(name, '\uFEFF' + rows.map((r) => r.map(safe).join(',')).join('\r\n') + '\r\n', 'text/csv');
}
let toastTimer;
function notify(s) {
  clearTimeout(toastTimer);
  $('toast').hidden = false;
  $('toast').textContent = s;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4200);
}

let view = 'research';
let onlineReady = false;
function chrome() {
  document.documentElement.lang = t('zh-CN', 'en');
  document.title = t('KIFORA · 科研助手', 'KIFORA · Research agent');
  $('top').innerHTML = `<div class="wrap bar">
    <div class="brand"><svg viewBox="0 0 36 40" aria-hidden="true"><path fill="#12394b" d="M2 3h7v34H2zM11 20 24 3h9L20 20z"/><path fill="#00a382" d="m11 20 13 17h9L20 20z"/><circle cx="29" cy="20" r="3" fill="#08786a"/></svg>KIFORA <span class="ver">5.2</span></div>
    <div class="tools"><span id="signal" class="signal ${onlineReady ? '' : 'off'}"><i></i>${onlineReady ? t('本机服务', 'Local service') : t('等待连接', 'Connecting')}</span>
    <div class="lang">${['zh','en'].map((l) => `<button data-lang="${l}" lang="${l}" aria-pressed="${l === lang}">${l === 'zh' ? '中文' : 'English'}</button>`).join('')}</div></div></div>`;
  $('foot').textContent = 'KIFORA · Knowledge Integration and Feedback-guided Objective Revision Agent';
}
