// Redraw part of a page in place. Every refresh describes its lists again as HTML; assigning that to
// innerHTML would throw the old elements away, and with them keyboard focus, selected text and anything
// being typed. patch() changes only what differs, so the row someone is on stays the same element.

// Set on rows after they are drawn (inspector.js, labelStacks), so a redraw must not take them off.
const KEEP_ATTR = new Set(['tabindex', 'role', 'data-l']);
const KEEP_CLASS = ['on'];

/** What identifies an element among its siblings, when it stands for a thing that can move in a list. */
const keyOf = (n) => {
  if (n?.nodeType !== 1) return '';
  const d = n.dataset || {};
  return n.id || d.row || d.insp || (d.inc ? `${d.inc}|${d.action}|${d.mins || ''}` : '');
};

function patchNode(old, next) {
  if (old.nodeType !== 1) { if (old.data !== next.data) old.data = next.data; return; }
  if (old.matches('.cmd-copy.done')) return; // showing its "Copied" tick for a moment
  const keep = KEEP_CLASS.filter((c) => old.classList.contains(c) && !next.classList.contains(c));
  if (keep.length) next.classList.add(...keep);
  for (const a of next.attributes) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
  for (const a of [...old.attributes]) if (!next.hasAttribute(a.name) && !KEEP_ATTR.has(a.name)) old.removeAttribute(a.name);
  patchChildren(old, next);
}

function patchChildren(el, next) {
  const keyed = new Map(), wanted = new Set(), kept = new Set();
  for (const c of el.children) { const k = keyOf(c); if (k) keyed.set(k, c); }
  for (const c of next.children) { const k = keyOf(c); if (k) wanted.add(k); }
  let at = el.firstChild;
  for (const n of [...next.childNodes]) {
    while (at && keyOf(at) && !wanted.has(keyOf(at))) at = at.nextSibling; // gone from the new list
    const k = keyOf(n);
    let same = k ? keyed.get(k) : at && !keyOf(at) ? at : null;
    if (same && same.nodeName !== n.nodeName) same = null;
    if (k) keyed.delete(k);
    if (!same) { el.insertBefore(n, at); kept.add(n); continue; }
    if (same === at) at = at.nextSibling; else el.insertBefore(same, at);
    kept.add(same);
    patchNode(same, n);
  }
  for (const c of [...el.childNodes]) if (!kept.has(c)) c.remove();
}

/**
 * Make el's content match the HTML, keeping the elements that are still there.
 * @param {HTMLElement} el @param {string} html
 */
export function patch(el, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  const was = /** @type {HTMLElement | null} */ (document.activeElement);
  const inside = was && was !== el && el.contains(was);
  patchChildren(el, t.content);
  if (!inside || document.activeElement === was) return;
  // Moving a row blurs it, so give focus back. If what had focus is gone (an alert that cleared),
  // stay in the same list instead of dropping to the top of the page.
  if (was.isConnected) { was.focus({ preventScroll: true }); return; }
  if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}
