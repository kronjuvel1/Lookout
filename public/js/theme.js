// Appearance: Dark (the default), Light, or Automatic (follow the system). The choice is kept per browser.
// A tiny inline script in each page's <head> applies it before the first paint, so there
// is no flash of the wrong theme; this module wires up the menu.

const KEY = 'lookout:theme';
// Dark is the default; Automatic still follows the system when chosen.
const read = () => { try { return localStorage.getItem(KEY) || 'dark'; } catch { return 'dark'; } };
const write = (v) => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } };

export function applyTheme(v = read()) {
  if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v;
  else delete document.documentElement.dataset.theme;
  const dark = v === 'dark' || (v === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  // Match the browser chrome to the page's own background, whichever stylesheet set it.
  const bg = document.body ? getComputedStyle(document.body).backgroundColor : '';
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = bg || (dark ? '#000000' : '#f5f5f7');
  return v;
}

const ICONS = {
  auto: '<circle cx="10" cy="10" r="6.5"/><path d="M10 3.5a6.5 6.5 0 0 1 0 13Z" fill="currentColor" stroke="none"/>',
  light: '<circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7 6 6M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3"/>',
  dark: '<path d="M15.8 12.6A6.6 6.6 0 0 1 7.4 4.2a6.6 6.6 0 1 0 8.4 8.4Z"/>',
};
export const themeIcon = (v, size = 18) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[v] || ICONS.auto}</svg>`;
const CHECK = '<svg class="check" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15 6.8"/></svg>';
const LABELS = { auto: 'Automatic', light: 'Light', dark: 'Dark' };

/**
 * Turn a button into the appearance menu. The button gets the current icon; the menu
 * opens below it, with arrow-key navigation, Escape to close and focus returned.
 */
/** @param {HTMLElement} button @param {{ onChange?: (theme: string) => void }} [o] */
export function themeMenu(button, { onChange } = {}) {
  let current = read();
  const wrap = button.parentElement;
  wrap.classList.add('menu-wrap');
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Appearance');
  menu.innerHTML = `<p aria-hidden="true">Appearance</p>${Object.entries(LABELS).map(([k, l]) => `<button type="button" role="menuitemradio" data-theme="${k}">${themeIcon(k, 16)}<span>${l}</span>${CHECK}</button>`).join('')}`;
  wrap.append(menu);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');

  const sync = () => {
    button.innerHTML = themeIcon(current);
    button.setAttribute('aria-label', `Appearance: ${LABELS[current]}`);
    button.title = `Appearance: ${LABELS[current]}`;
    for (const b of menu.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.theme === current));
  };
  /** @returns {Element[]} */
  const items = () => [...menu.querySelectorAll('button')];
  const open = () => { menu.hidden = false; button.setAttribute('aria-expanded', 'true'); (items().find((b) => b.dataset.theme === current) || items()[0]).focus(); };
  const close = (focus = true) => { if (menu.hidden) return; menu.hidden = true; button.setAttribute('aria-expanded', 'false'); if (focus) button.focus(); };

  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]'); if (!b) return;
    current = b.dataset.theme; write(current); applyTheme(current); sync(); close(); onChange?.(current);
  });
  menu.addEventListener('keydown', (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close(false);
  });
  document.addEventListener('pointerdown', (e) => { if (!wrap.contains(/** @type {Node} */ (e.target))) close(false); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(current));
  sync();
  applyTheme(current);
}

/** The inline snippet each page puts in <head>, before any stylesheet paints. */
export const HEAD_SNIPPET = "try{var t=localStorage.getItem('lookout:theme')||'dark';if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}";
