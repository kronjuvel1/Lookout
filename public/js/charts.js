// Charts drawn as SVG at their real pixel size, redrawn on resize.
// Only the chart under the pointer (or with keyboard focus) shows a crosshair and tooltip,
// unless hover.sync is on: then every chart on the page shows the same time together.
import { esc, hm } from './util.js';

const registry = new Set();
let uidSeq = 0;
export const hover = { t: null, owner: null, sync: false };
export function setHoverSync(on) { hover.sync = !!on; redrawAll(); }
export function redrawAll() { for (const c of registry) c.draw(); }
export function clearCharts() { for (const c of registry) c.destroy(); registry.clear(); hover.t = null; hover.owner = null; hover.sync = false; }

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

// Split a series where readings stop for a while, for example while the Lookout for i server was
// not running, so the line breaks there instead of drawing straight across time with no data.
// A gap is a step more than three times the usual one.
export function segments(values) {
  if (values.length < 3) return [values];
  const steps = values.slice(1).map((p, i) => p.t - values[i].t).sort((a, b) => a - b);
  const limit = 3 * steps[Math.floor(steps.length / 2)];
  const out = [[values[0]]];
  for (let i = 1; i < values.length; i++) {
    if (values[i].t - values[i - 1].t > limit) out.push([]);
    out.at(-1).push(values[i]);
  }
  return out;
}

/**
 * lineChart(el, opts)
 * opts.series: [{ name, color, values: [{t, v}], width, fill, faint }]
 * opts.yMax / yMin, opts.yFmt(v), opts.thresholds: [{ v, label, color }], opts.marks: [{ t, color }]
 */
export function lineChart(el, opts) {
  const uid = ++uidSeq;
  el.classList.add('chart');
  el.innerHTML = '<svg aria-hidden="true"></svg><div class="chart-tip" hidden></div>';
  const svg = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  let geom = null;

  const c = {
    uid,
    opts,
    update(o) { c.opts = { ...c.opts, ...o }; c.draw(); },
    draw() {
      const o = c.opts;
      const W = el.clientWidth, H = el.clientHeight;
      const all = o.series.flatMap((s) => s.values);
      if (!W || !H || all.length < 2) { svg.innerHTML = ''; return; }
      const narrow = W < 460;
      const m = { l: 2, r: narrow ? 34 : 44, t: 12, b: 24 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b;
      const t0 = o.from ?? Math.min(...all.map((p) => p.t)), t1 = o.to ?? Math.max(...all.map((p) => p.t));
      const yMin = o.yMin ?? 0;
      const yMax = o.yMax ?? niceMax(Math.max(...all.map((p) => p.v), ...(o.thresholds || []).map((x) => x.v)) * 1.1);
      const x = (t) => m.l + ((t - t0) / (t1 - t0 || 1)) * iw;
      const y = (v) => m.t + ih - ((Math.min(Math.max(v, yMin), yMax) - yMin) / (yMax - yMin || 1)) * ih;
      const fmt = o.yFmt || ((v) => String(Math.round(v)));
      const ticks = [0, 0.5, 1].map((f) => yMin + f * (yMax - yMin));
      let g = ticks.map((v) => `<line class="grid" x1="${m.l}" x2="${m.l + iw}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${W - 2}" y="${y(v) + 4}" text-anchor="end">${esc(fmt(v))}</text>`).join('');
      for (const th of o.thresholds || []) {
        g += `<line class="threshold" style="stroke:${th.color}" x1="${m.l}" x2="${m.l + iw}" y1="${y(th.v)}" y2="${y(th.v)}"/>`;
        if (th.label && !narrow) g += `<text class="axis th-label" style="fill:color-mix(in srgb, ${th.color} 55%, var(--label))" x="${m.l + 6}" y="${y(th.v) - 6}">${esc(th.label)}</text>`;
      }
      const nx = narrow ? 2 : 4;
      for (let i = 0; i <= nx; i++) {
        const t = t0 + ((t1 - t0) * i) / nx;
        g += `<text class="axis" x="${x(t)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === nx ? 'end' : 'middle'}">${i === nx && o.nowLabel ? 'Now' : esc((o.xFmt || hm)(t))}</text>`;
      }
      for (const mk of o.marks || []) g += `<circle class="mark" cx="${x(mk.t)}" cy="${m.t + 3}" r="3" style="fill:${mk.color}"/>`;
      for (const s of o.series) {
        if (s.values.length < 2) continue;
        const parts = segments(s.values);
        const path = (seg) => seg.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
        const d = parts.map(path).join('');
        if (s.fill) {
          const gid = `g${uid}-${o.series.indexOf(s)}`;
          g += `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${s.color};stop-opacity:.32"/><stop offset="1" style="stop-color:${s.color};stop-opacity:0"/></linearGradient></defs>`;
          g += `<path d="${parts.map((seg) => `${path(seg)}L${x(seg.at(-1).t).toFixed(1)},${y(yMin)}L${x(seg[0].t).toFixed(1)},${y(yMin)}Z`).join('')}" fill="url(#${gid})"/>`;
        }
        g += `<path class="line${s.faint ? ' faint' : ''}" d="${d}" style="stroke:${s.color};stroke-width:${s.width || 2}"/>`;
      }
      // Crosshair at the hover time on the chart being hovered, or a dot on the newest value.
      if ((hover.sync || hover.owner === uid) && hover.t != null && hover.t >= t0 && hover.t <= t1) {
        // The nearest reading of each series, or none when the nearest is across a gap: a series
        // with no reading there says "no data" rather than borrowing a value from another time.
        const near = o.series.map((s) => {
          if (!s.values.length) return null;
          const p = s.values.reduce((b, q) => (Math.abs(q.t - hover.t) < Math.abs(b.t - hover.t) ? q : b), s.values[0]);
          const steps = s.values.slice(1).map((q, i) => q.t - s.values[i].t).sort((a, b) => a - b);
          const limit = Math.max(1, steps.length ? 1.5 * steps[Math.floor(steps.length / 2)] : t1 - t0);
          return Math.abs(p.t - hover.t) <= limit ? p : null;
        });
        const at = near.find(Boolean);
        const hx = x(at ? at.t : hover.t);
        g += `<line class="cross" x1="${hx}" x2="${hx}" y1="${m.t}" y2="${m.t + ih}"/>`;
        near.forEach((p, i) => { if (p && !o.series[i].faint) g += `<circle class="dot" cx="${x(p.t)}" cy="${y(p.v)}" r="4.5" style="fill:${o.series[i].color}"/>`; });
        tip.hidden = false;
        tip.innerHTML = `<b>${esc((o.tipTime || hm)(at ? at.t : hover.t))}</b>${near.map((p, i) => `<span><i style="background:${o.series[i].color}"></i>${esc(o.series[i].name)} ${p ? esc(fmt(p.v, true)) : 'no data'}</span>`).join('')}`;
        const left = Math.min(Math.max(hx, 70), W - 70);
        tip.style.left = `${left}px`;
      } else {
        tip.hidden = true;
        const s = o.series[0];
        if (o.liveDot && s.values.length) { const p = s.values.at(-1); g += `<circle class="dot live" cx="${x(p.t)}" cy="${y(p.v)}" r="4.5" style="fill:${s.color}"/>`; }
      }
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.innerHTML = g;
      geom = { x, m, iw, t0, t1 };
    },
    destroy() { ro.disconnect(); },
  };

  // Take the hover for this chart, and clear it from whichever chart had it before.
  const own = (t) => {
    const prev = hover.owner;
    hover.owner = t == null ? null : uid; hover.t = t;
    if (hover.sync) { redrawAll(); return; }
    for (const ch of registry) if (ch === c || (prev != null && ch.uid === prev)) ch.draw();
  };
  const setHover = (clientX) => {
    if (!geom) return;
    const px = clientX - el.getBoundingClientRect().left;
    own(geom.t0 + ((px - geom.m.l) / geom.iw) * (geom.t1 - geom.t0));
  };
  el.addEventListener('pointermove', (e) => setHover(e.clientX));
  el.addEventListener('pointerleave', () => { if (hover.owner === uid) own(null); });
  el.tabIndex = 0;
  el.addEventListener('keydown', (e) => {
    if (!geom || !['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Escape') { own(null); return; }
    const step = (geom.t1 - geom.t0) / 60, from = hover.owner === uid && hover.t != null ? hover.t : geom.t1;
    own(Math.min(geom.t1, Math.max(geom.t0, from + (e.key === 'ArrowLeft' ? -step : step))));
  });
  el.addEventListener('blur', () => { if (hover.owner === uid) own(null); });
  const ro = new ResizeObserver(() => c.draw());
  ro.observe(el);
  registry.add(c);
  c.draw();
  return c;
}

/**
 * Concentric activity rings, outermost first. rings: [{ value 0..1, color }].
 * Values are set later with setRings, so the rings can animate from empty.
 */
export function rings(list, size = 172, stroke = 16, gap = 4) {
  const c = size / 2;
  const circles = list.map((r, i) => {
    const rad = c - stroke / 2 - i * (stroke + gap), cf = 2 * Math.PI * rad;
    return `<circle cx="${c}" cy="${c}" r="${rad}" stroke-width="${stroke}" fill="none" class="ring-track" style="stroke:${r.color}"/>`
      + `<circle cx="${c}" cy="${c}" r="${rad}" stroke-width="${stroke}" fill="none" stroke-linecap="round" class="ring-value" data-i="${i}" style="stroke:${r.color};--full:${cf}" stroke-dasharray="${cf}" stroke-dashoffset="${cf}" transform="rotate(-90 ${c} ${c})"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true">${circles}</svg>`;
}

export function setRings(svg, values) {
  svg.querySelectorAll('.ring-value').forEach((el, i) => {
    const v = values[i];
    if (!v) return;
    const full = parseFloat(el.style.getPropertyValue('--full'));
    el.setAttribute('stroke-dashoffset', String(full * (1 - Math.max(0, Math.min(1, v.value)))));
    if (v.color) { el.style.stroke = v.color; el.previousElementSibling.style.stroke = v.color; }
  });
}

/** A small line with a soft fill, for tiles. values: [{ t, v }]. */
let sparkSeq = 0;
/** @param {{ t: number, v: number }[]} values @param {string} color @param {{ min?: number, max?: number }} [o] */
export function sparkline(values, color, { min, max: mx } = {}) {
  if (!values || values.length < 2) return '';
  const W = 160, H = 30;
  const vs = values.map((p) => p.v);
  const lo = min ?? Math.min(...vs), hi = mx ?? Math.max(...vs);
  const t0 = values[0].t, t1 = values.at(-1).t;
  const x = (t) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v) => H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4);
  const d = values.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const id = `sp${++sparkSeq}`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${color};stop-opacity:.28"/><stop offset="1" style="stop-color:${color};stop-opacity:0"/></linearGradient></defs>`
    + `<path d="${d}L${W},${H}L0,${H}Z" fill="url(#${id})"/><path d="${d}" fill="none" style="stroke:${color}" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}
