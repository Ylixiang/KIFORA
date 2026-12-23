'use strict';

$('top').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-lang]');
  if (!button) return;
  lang = button.dataset.lang;
  try {
    localStorage.setItem('kifora.agent.lang', lang);
  } catch {}
  ResearchDesk.render();
});
ResearchDesk.render();
ResearchDesk.sync();
