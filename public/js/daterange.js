// A date range picker in the spirit of macOS and iOS: presets on the left, two months of
// calendar on the right, click the first day then the last. Works on calendar dates
// ('YYYY-MM-DD') so time zones never shift a day.
//
//   dateRangePicker(button, { value: { preset: '7d', from, to }, today: '2026-11-30',
//     maxDays: 92, presets: [{ key, label }], resolve: (key) => ({ from, to }), onChange })

const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (k, n) => { const d = fromKey(k); d.setUTCDate(d.getUTCDate() + n); return toKey(d); };
const daysBetween = (a, b) => Math.round((fromKey(b).getTime() - fromKey(a).getTime()) / 864e5);
const monthStart = (k) => `${k.slice(0, 7)}-01`;
const addMonths = (k, n) => { const d = fromKey(monthStart(k)); d.setUTCMonth(d.getUTCMonth() + n); return toKey(d); };
const fmt = (k, o) => fromKey(k).toLocaleDateString([], { timeZone: 'UTC', ...o });

/** "Mon, Nov 24 – Sun, Nov 30, 2026", shortened when the dates share a year or a day. */
export function rangeLabel(from, to) {
  if (!from || !to) return 'Choose dates';
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (from === to) return fmt(from, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return `${fmt(from, { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })} – ${fmt(to, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}`;
}
export const dayCount = (from, to) => daysBetween(from, to) + 1;

const firstDay = (() => {
  try { const w = new Intl.Locale(navigator.language).getWeekInfo?.() ?? new Intl.Locale(navigator.language).weekInfo; return (w?.firstDay ?? 7) % 7; } catch { return 0; }
})();

const ICON = {
  cal: '<svg class="ic" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="14" height="12" rx="2"/><path d="M3 8.5h14M7 2.8v3.4M13 2.8v3.4"/></svg>',
  chev: '<svg class="ic" width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5.5 8 4.5 4.5L14.5 8"/></svg>',
  prev: '<svg class="ic" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5"/></svg>',
  next: '<svg class="ic" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7.5 4.5 5.5 5.5-5.5 5.5"/></svg>',
};

export function dateRangePicker(button, opts) {
  const o = { maxDays: 92, ...opts };
  let value = { ...o.value };          // what is applied
  let draft = null;                     // { preset, from, to } while the popover is open
  let anchor = null, hover = null;      // first click, and the day under the pointer
  let view = monthStart(addMonths(o.today, -1)); // first of the two visible months
  let focusDay = null;

  button.type = 'button';
  button.classList.add('range-btn');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  const pop = document.createElement('div');
  pop.className = 'range-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Choose a date range');
  button.after(pop);

  const presetLabel = (k) => o.presets.find((p) => p.key === k)?.label;
  function paintButton() {
    const name = value.preset !== 'custom' ? presetLabel(value.preset) : `${dayCount(value.from, value.to)} ${dayCount(value.from, value.to) === 1 ? 'day' : 'days'}`;
    button.innerHTML = `${ICON.cal}<span class="range-text">${rangeLabel(value.from, value.to)}</span><span class="range-tag">${name}</span>${ICON.chev}`;
    button.setAttribute('aria-label', `Date range: ${rangeLabel(value.from, value.to)}, ${name}. Change`);
  }

  const inRange = (k, a, b) => a && b && k >= a && k <= b;
  const disabled = (k) => {
    if (k > o.today) return true;
    if (anchor && !draft.to) return Math.abs(daysBetween(anchor, k)) >= o.maxDays;
    return false;
  };

  function monthGrid(start) {
    const d0 = fromKey(start);
    const lead = (d0.getUTCDay() - firstDay + 7) % 7;
    const days = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 0)).getUTCDate();
    const wd = Array.from({ length: 7 }, (_, i) => fmt(toKey(new Date(Date.UTC(2023, 0, 1 + ((firstDay + i) % 7)))), { weekday: 'narrow' }));
    // Preview the range under the pointer while choosing the last day.
    const a = anchor && !draft.to && hover ? (hover < anchor ? hover : anchor) : draft.from;
    const b = anchor && !draft.to && hover ? (hover < anchor ? anchor : hover) : draft.to;
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<span class="rd-empty"></span>';
    for (let d = 1; d <= days; d++) {
      const k = `${start.slice(0, 8)}${pad(d)}`;
      const cls = ['rd'];
      if (k === o.today) cls.push('today');
      if (inRange(k, a, b)) cls.push('in');
      if (k === a) cls.push('start');
      if (k === b) cls.push('end');
      const off = disabled(k);
      cells += `<button type="button" class="${cls.join(' ')}" data-day="${k}" ${off ? 'disabled' : ''} tabindex="${k === focusDay ? 0 : -1}" aria-pressed="${k === a || k === b}" aria-label="${fmt(k, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${k === o.today ? ', today' : ''}"><span>${d}</span></button>`;
    }
    return `<div class="rd-month"><p class="rd-title">${fmt(start, { month: 'long', year: 'numeric' })}</p><div class="rd-grid" role="grid"><span class="rd-wd" aria-hidden="true">${wd.join('</span><span class="rd-wd" aria-hidden="true">')}</span>${cells}</div></div>`;
  }

  function paint() {
    const second = addMonths(view, 1);
    const canNext = second < monthStart(o.today);
    const picking = anchor && !draft.to;
    const n = draft.from && draft.to ? dayCount(draft.from, draft.to) : 0;
    pop.innerHTML = `<div class="rp-presets" role="radiogroup" aria-label="Quick ranges">${o.presets.map((p) => `<button type="button" role="radio" data-preset="${p.key}" aria-checked="${draft.preset === p.key}">${p.label}</button>`).join('')}
        <button type="button" role="radio" data-preset="custom" aria-checked="${draft.preset === 'custom'}">Custom range</button></div>
      <div class="rp-cal">
        <div class="rp-nav"><button type="button" class="icon-btn ghost" data-nav="-1" aria-label="Previous month">${ICON.prev}</button><button type="button" class="icon-btn ghost" data-nav="1" aria-label="Next month" ${canNext ? '' : 'disabled'}>${ICON.next}</button></div>
        <div class="rp-months">${monthGrid(view)}${monthGrid(second)}</div>
        <div class="rp-foot">
          <p class="rp-sum" aria-live="polite">${picking ? `<b>From ${fmt(anchor, { weekday: 'short', month: 'short', day: 'numeric' })}</b><span>Now pick the last day</span>` : n ? `<b>${rangeLabel(draft.from, draft.to)}</b><span>${n} ${n === 1 ? 'day' : 'days'}</span>` : 'Pick the first day'}</p>
          <button type="button" class="btn secondary" data-act="cancel">Cancel</button>
          <button type="button" class="btn primary" data-act="apply" ${picking || !n ? 'disabled' : ''}>Apply</button>
        </div>
        <p class="rp-hint">Up to ${o.maxDays} days. Days start at midnight in the report’s time zone.</p>
      </div>`;
  }

  function show(k) {
    // Make sure day k is visible in one of the two months.
    const m = monthStart(k);
    if (m < view) view = m;
    else if (m > addMonths(view, 1)) view = addMonths(m, -1);
  }

  function open() {
    draft = { ...value }; anchor = null; hover = null;
    focusDay = draft.to || o.today;
    view = monthStart(addMonths(draft.to || o.today, -1));
    paint();
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('range-open');
    requestAnimationFrame(() => pop.querySelector(`[data-day="${focusDay}"]`)?.focus());
  }
  function close(focus = true) {
    if (pop.hidden) return;
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('range-open');
    if (focus) button.focus();
  }
  function apply() {
    value = { ...draft };
    paintButton(); close();
    o.onChange?.(value);
  }

  function pick(k) {
    if (!anchor || draft.to) { anchor = k; draft = { preset: 'custom', from: k, to: null }; }
    else {
      const [a, b] = k < anchor ? [k, anchor] : [anchor, k];
      draft = { preset: 'custom', from: a, to: b }; anchor = null;
    }
    focusDay = k;
    paint();
    pop.querySelector(`[data-day="${k}"]`)?.focus();
  }

  button.addEventListener('click', () => (pop.hidden ? open() : close()));
  pop.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.dataset.day) pick(t.dataset.day);
    else if (t.dataset.preset) {
      if (t.dataset.preset === 'custom') { draft = { ...draft, preset: 'custom' }; anchor = null; paint(); return; }
      const r = o.resolve(t.dataset.preset);
      draft = { preset: t.dataset.preset, ...r }; anchor = null;
      show(r.to); show(r.from); focusDay = r.to;
      paint();
      pop.querySelector(`[data-preset="${t.dataset.preset}"]`)?.focus();
    } else if (t.dataset.nav) { view = addMonths(view, +t.dataset.nav); paint(); }
    else if (t.dataset.act === 'apply') apply();
    else if (t.dataset.act === 'cancel') close();
  });
  pop.addEventListener('pointerover', (e) => {
    const k = e.target.closest('[data-day]')?.dataset.day;
    if (!anchor || draft.to || !k || k === hover) return;
    hover = k;
    // Repaint the grids only, so the pointer target stays in place.
    const months = pop.querySelector('.rp-months');
    months.innerHTML = monthGrid(view) + monthGrid(addMonths(view, 1));
  });
  pop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const k = e.target.dataset?.day;
    if (!k) return;
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    let next = null;
    if (move) next = addDays(k, move);
    else if (e.key === 'PageUp') next = addMonths(k, -1).slice(0, 8) + k.slice(8);
    else if (e.key === 'PageDown') next = addMonths(k, 1).slice(0, 8) + k.slice(8);
    else if (e.key === 'Home') next = addDays(k, -((fromKey(k).getUTCDay() - firstDay + 7) % 7));
    else if (e.key === 'End') next = addDays(k, 6 - ((fromKey(k).getUTCDay() - firstDay + 7) % 7));
    if (!next) return;
    e.preventDefault();
    if (next > o.today) next = o.today;
    if (anchor && !draft.to) hover = next;
    focusDay = next; show(next); paint();
    pop.querySelector(`[data-day="${next}"]`)?.focus();
  });
  document.addEventListener('pointerdown', (e) => { const t = /** @type {Node} */ (e.target); if (!pop.hidden && !pop.contains(t) && !button.contains(t)) close(false); });

  paintButton();
  return {
    set(v) { value = { ...value, ...v }; paintButton(); },
    setToday(t) { o.today = t; },
    get value() { return value; },
  };
}
