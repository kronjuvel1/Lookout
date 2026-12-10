// Quick jump (Ctrl+K or ⌘K): a small dialog that lists every page and a few actions. Type to filter,
// arrow keys to move, Enter to go. It only navigates and toggles; it never changes anything on the IBM i.
import { $, esc } from './util.js';

/**
 * items(): [{ label, hint, run }] built fresh each time the palette opens.
 */
export function createPalette(items) {
  const dlg = $('#palette'), q = $('#pal-q'), list = $('#pal-list'), btn = $('#cmdk');
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  $('#cmdk-key').textContent = mac ? '⌘K' : 'Ctrl K';
  btn.title = `Jump to a page (${mac ? '⌘K' : 'Ctrl+K'})`;
  let all = [], shown = [], cur = 0;

  const draw = () => {
    const t = q.value.trim().toLowerCase();
    shown = t ? all.filter((i) => `${i.label} ${i.hint || ''}`.toLowerCase().includes(t)) : all;
    cur = Math.min(cur, Math.max(0, shown.length - 1));
    list.innerHTML = shown.length
      ? shown.map((i, k) => `<li role="option" id="pal-${k}" aria-selected="${k === cur}" data-k="${k}"><span>${esc(i.label)}</span>${i.hint ? `<small>${esc(i.hint)}</small>` : ''}</li>`).join('')
      : '<li class="none" role="option" aria-disabled="true">Nothing matches</li>';
    q.setAttribute('aria-activedescendant', shown.length ? `pal-${cur}` : '');
    list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  };
  const open = () => {
    all = items();
    q.value = ''; cur = 0; draw();
    dlg.showModal();
    q.focus();
  };
  const go = (k) => { const i = shown[k]; if (!i) return; dlg.close(); i.run(); };

  btn.addEventListener('click', open);
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); dlg.open ? dlg.close() : open(); }
  });
  q.addEventListener('input', () => { cur = 0; draw(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cur = (cur + 1) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cur = (cur - 1 + shown.length) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(cur); }
  });
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-k]'); if (li) go(+li.dataset.k); });
  list.addEventListener('pointermove', (e) => { const li = e.target.closest('[data-k]'); if (li && +li.dataset.k !== cur) { cur = +li.dataset.k; draw(); } });
  // A click on the backdrop closes it.
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => btn.focus({ preventScroll: true }));
}
