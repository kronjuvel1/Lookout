// Small shared helpers: DOM, formatting and icons.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const n0f = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const n1f = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const n2f = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// A figure Lookout for i has no reading for is shown as a dash, never as 0.
export const NO_DATA = '\u2013';
export const n0 = (v) => (v == null ? NO_DATA : n0f.format(v));
export const n1 = (v) => (v == null ? NO_DATA : n1f.format(v));
export const pct = (v) => (v == null ? NO_DATA : `${n1f.format(v)}%`);
export const pct2 = (ratio) => `${n2f.format((ratio ?? 0) * 100)}%`;
export const mb = (v) => (v >= 1024 ? `${n1f.format(v / 1024)} GB` : `${n0f.format(v)} MB`);
export const gb = (v) => (v >= 1024 ? `${n1f.format(v / 1024)} TB` : `${n0f.format(v)} GB`);
export const ms = (v) => (v >= 1000 ? `${n2f.format(v / 1000)} s` : `${n0f.format(v)} ms`);
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
export const hm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dayTime = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export const span = (msv) => {
  const s = Math.max(0, Math.round(msv / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d) return `${d} d ${h % 24} h`;
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
};
export const ago = (t) => (Date.now() - t < 5000 ? 'just now' : `${span(Date.now() - t)} ago`);
export const cpuTime = (msv) => {
  const s = Math.floor(msv / 1000);
  if (s < 60) return `${n1f.format(msv / 1000)} s`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min ${String(s % 60).padStart(2, '0')} s`;
};

// Alert limits live in thresholds.js; re-exported here for the pages that already import them from util.js.
export { THRESHOLDS } from './thresholds.js';
/** 'ok', 'warning' or 'critical' for a value against [warning, critical]. @param {number} v @param {readonly number[]} th */
export const level = (v, [w, c]) => (v >= c ? 'critical' : v >= w ? 'warning' : 'ok');

// Line icons drawn for Lookout for i. 20x20 grid, stroked with currentColor.
const P = {
  overview: '<rect x="3" y="3" width="6" height="6" rx="1.6"/><rect x="11" y="3" width="6" height="6" rx="1.6"/><rect x="3" y="11" width="6" height="6" rx="1.6"/><rect x="11" y="11" width="6" height="6" rx="1.6"/>',
  alerts: '<path d="M10 3.2a4.6 4.6 0 0 0-4.6 4.6v2.7L4 13.4h12l-1.4-2.9V7.8A4.6 4.6 0 0 0 10 3.2Z"/><path d="M8.2 15.6a1.9 1.9 0 0 0 3.6 0"/>',
  trends: '<path d="M3.5 15.5 8 10.5l3 3 5.5-7"/><path d="M13 6.5h3.5V10"/>',
  jobs: '<path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9"/><circle cx="4" cy="5.5" r=".9"/><circle cx="4" cy="10" r=".9"/><circle cx="4" cy="14.5" r=".9"/>',
  messages: '<path d="M4 4.5h12a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H9l-3.5 2.5V14H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1Z"/>',
  storage: '<ellipse cx="10" cy="5.2" rx="6" ry="2.2"/><path d="M4 5.2v9.6c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V5.2"/><path d="M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2"/>',
  work: '<path d="m10 3 7 3.6-7 3.6-7-3.6L10 3Z"/><path d="m3 10.2 7 3.6 7-3.6"/><path d="m3 13.6 7 3.6 7-3.6"/>',
  health: '<path d="M2.5 10h3l2-4.5 3.2 9 2.3-6 1.2 1.5h3.3"/>',
  pause: '<path d="M7 4.5v11M13 4.5v11"/>',
  play: '<path d="M6.5 4.3v11.4L16 10 6.5 4.3Z"/>',
  external: '<path d="M8 4.5H5a1 1 0 0 0-1 1V15a1 1 0 0 0 1 1h9.5a1 1 0 0 0 1-1v-3"/><path d="M11 4h5v5M16 4l-7 7"/>',
  copy: '<rect x="7" y="7" width="9" height="9" rx="1.8"/><path d="M13 7V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2"/>',
  chevron: '<path d="m7.5 4.5 5.5 5.5-5.5 5.5"/>',
  search: '<circle cx="8.8" cy="8.8" r="5.2"/><path d="m12.8 12.8 3.7 3.7"/>',
  report: '<path d="M5.5 2.8h6l3.5 3.5v10a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3.8a1 1 0 0 1 1-1Z"/><path d="M11.3 2.8v3.7H15"/><path d="M7.3 14v-2.3M10 14V9.6M12.7 14v-3.4"/>',
  download: '<path d="M10 3.5v9M6.3 9l3.7 3.7L13.7 9"/><path d="M4 15.8h12"/>',
  table: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 8h14M3 12h14M8 8v8"/>',
  mail: '<rect x="2.8" y="4.5" width="14.4" height="11" rx="2"/><path d="m3.5 5.5 6.5 5 6.5-5"/>',
  calendar: '<rect x="3" y="4.5" width="14" height="12" rx="2"/><path d="M3 8.5h14M7 2.8v3.4M13 2.8v3.4"/>',
  cpu: '<rect x="5.5" y="5.5" width="9" height="9" rx="1.6"/><path d="M8 2.8v2.7M12 2.8v2.7M8 14.5v2.7M12 14.5v2.7M2.8 8h2.7M2.8 12h2.7M14.5 8h2.7M14.5 12h2.7"/>',
  hourglass: '<path d="M5.5 3h9M5.5 17h9M6.5 3c0 4 7 4.5 7 7s-7 3-7 7M13.5 3c0 4-7 4.5-7 7s7 3 7 7"/>',
  reply: '<path d="M8.5 5 4 9.5 8.5 14"/><path d="M4 9.5h7.5a4.5 4.5 0 0 1 4.5 4.5v1.5"/>',
  temp: '<path d="M4 6.5h12M4 10h12M4 13.5h7"/><circle cx="15" cy="14.5" r="2"/>',
  bolt: '<path d="M11 2.8 4.5 11h5l-1 6.2L15.5 9h-5Z"/>',
  incidents: '<path d="M10 2.6 4 5v4.4c0 3.7 2.5 6.3 6 7.5 3.5-1.2 6-3.8 6-7.5V5Z"/><path d="m7.6 9.4 1.8 1.8 3-3.3"/>',
  capacity: '<path d="M10 17a7 7 0 1 1 7-7"/><path d="M10 10l3.5-2.2"/><path d="M4.6 13.5h10.8"/>',
  systems: '<rect x="3" y="3.5" width="14" height="5" rx="1.5"/><rect x="3" y="11.5" width="14" height="5" rx="1.5"/><circle cx="6" cy="6" r=".6" fill="currentColor"/><circle cx="6" cy="14" r=".6" fill="currentColor"/>',
  history: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.6 1.6"/>',
  ha: '<path d="M4 7h9l-2.2-2.2M16 13H7l2.2 2.2"/>',
  backup: '<path d="M3.5 5.5 10 3l6.5 2.5v4C16.5 13.6 13.7 16.2 10 17.3 6.3 16.2 3.5 13.6 3.5 9.5Z"/><path d="M10 8v5M7.6 10.6 10 13l2.4-2.4"/>',
  audit: '<path d="M5 3.5h7l3 3V16a.5.5 0 0 1-.5.5h-9A.5.5 0 0 1 5 16Z"/><path d="M11.5 3.5V7h3.5M7.5 10.5h5M7.5 13h3"/>',
  info: '<circle cx="10" cy="10" r="7"/><path d="M10 9v4.5"/><circle cx="10" cy="6.4" r=".4"/>',
  users: '<circle cx="7.5" cy="7.5" r="2.5"/><path d="M3.5 15.5a4 4 0 0 1 8 0"/><path d="M13 6.2a2.3 2.3 0 0 1 0 4.1M14 15.5a4 4 0 0 0-2.3-3.6"/>',
};
export const icon = (name, size = 20) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;

// Status glyphs, drawn as line icons. Shape differs by state so colour is never the only cue:
// critical is the one solid tile, warning a triangle, OK a ticked ring, pending a dashed ring.
export const glyph = (state, size = 18) => {
  // Colour is for what needs attention. Informational and resolved items are gray, so red and amber stand out.
  const c = { ok: 'var(--green)', warning: 'var(--orange)', critical: 'var(--red)', pending: 'var(--label-3)', resolved: 'var(--label-3)', info: 'var(--label-3)' }[state] || 'var(--label-3)';
  const line = `fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`;
  const bang = (ink) => `<path d="M10 6.4v4.4" stroke="${ink}" stroke-width="1.9" stroke-linecap="round"/><circle cx="10" cy="13.7" r="1.1" fill="${ink}"/>`;
  const svg = {
    critical: `<rect x="2.2" y="2.2" width="15.6" height="15.6" rx="4.2" fill="${c}"/>${bang('#fff')}`,
    warning: `<path d="M10 2.9 17.6 16.4H2.4Z" fill="${c}" fill-opacity=".14" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 7.6v3.8" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/><circle cx="10" cy="13.9" r="1" fill="${c}"/>`,
    ok: `<circle cx="10" cy="10" r="7.6" ${line}/><path d="m6.9 10.2 2.2 2.2 4-4.3" ${line}/>`,
    resolved: `<circle cx="10" cy="10" r="7.6" ${line}/><path d="m6.9 10.2 2.2 2.2 4-4.3" ${line}/>`,
    pending: `<circle cx="10" cy="10" r="7.6" ${line} stroke-dasharray="2.7 2.6"/>`,
    info: `<circle cx="10" cy="10" r="7.6" ${line}/><path d="M10 9.2v4.4" ${line}/><circle cx="10" cy="6.5" r="1" fill="${c}"/>`,
  }[state] || `<circle cx="10" cy="10" r="7.6" ${line}/>`;
  return `<svg class="glyph ${state}" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true">${svg}</svg>`;
};
export const STATE_WORD = { ok: 'Normal', warning: 'Warning', critical: 'Critical', pending: 'Pending', resolved: 'Resolved' };
export const badge = (state, text) => `<span class="badge ${state}">${glyph(state, 14)}<span>${esc(text ?? STATE_WORD[state])}</span></span>`;

// Least-squares line through {t (ms), v} points, plus r^2 and the data span.
export function linfit(points) {
  const n = points.length;
  if (n < 2) return null;
  const t0 = points[0].t;
  const xs = points.map((p) => (p.t - t0) / 864e5); // days
  const ys = points.map((p) => p.v);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (sxx === 0) return null;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx;
  const intercept = my - slope * mx;
  const ssTot = ys.reduce((a, y) => a + (y - my) ** 2, 0) || 1;
  const ssRes = ys.reduce((a, y, i) => a + (y - (slope * xs[i] + intercept)) ** 2, 0);
  return { slope, intercept, r2: Math.max(0, 1 - ssRes / ssTot), now: ys.at(-1), spanMs: points.at(-1).t - points[0].t };
}

// Forecast days-to-threshold for a utilisation series. An estimate from a straight-line fit,
// never a guarantee; the caller shows the data period and the fit quality alongside it.
/** @param {{ t: number, v: number }[]} series @param {readonly number[]} [thresholds] */
export function aspForecast(series, thresholds = [80, 90, 95]) {
  const f = linfit(series);
  if (!f) return null;
  const out = { slope: f.slope, r2: f.r2, now: f.now, spanMs: f.spanMs, thresholds: {} };
  for (const th of thresholds) {
    if (f.now >= th) out.thresholds[th] = { reached: true };
    else if (f.slope <= 0.005) out.thresholds[th] = { days: Infinity };
    else out.thresholds[th] = { days: (th - f.now) / f.slope };
  }
  return out;
}
