// Charts drawn as SVG at their real pixel size, redrawn on resize.
// Charts on one page share a hover time, so their crosshairs move together.
import { esc, hm } from './util.js';

const registry = new Set();
export const hover = { t: null };
export function redrawAll() { for (const c of registry) c.draw(); }
export function clearCharts() { for (const c of registry) c.destroy(); registry.clear(); hover.t = null; }

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

/**
 * lineChart(el, opts)
 * opts.series: [{ name, color, values: [{t, v}], width, fill, faint }]
 * opts.yMax / yMin, opts.yFmt(v), opts.thresholds: [{ v, label, color }], opts.marks: [{ t, color }]
 */
export function lineChart(el, opts) {
  el.classList.add('chart');
  el.innerHTML = '<svg aria-hidden="true"></svg><div class="chart-tip" hidden></div>';
  const svg = el.querySelector('svg');
  const tip = el.querySelector('.chart-tip');
  let geom = null;

  const c = {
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
        if (th.label && !narrow) g += `<text class="axis th-label" style="fill:${th.color}" x="${m.l + 6}" y="${y(th.v) - 6}">${esc(th.label)}</text>`;
      }
      const nx = narrow ? 2 : 4;
      for (let i = 0; i <= nx; i++) {
        const t = t0 + ((t1 - t0) * i) / nx;
        g += `<text class="axis" x="${x(t)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === nx ? 'end' : 'middle'}">${i === nx && o.nowLabel ? 'Now' : esc((o.xFmt || hm)(t))}</text>`;
      }
      for (const mk of o.marks || []) g += `<circle class="mark" cx="${x(mk.t)}" cy="${m.t + 3}" r="3" style="fill:${mk.color}"/>`;
      for (const s of o.series) {
        if (s.values.length < 2) continue;
        const d = s.values.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
        if (s.fill) g += `<path d="${d}L${x(s.values.at(-1).t).toFixed(1)},${y(yMin)}L${x(s.values[0].t).toFixed(1)},${y(yMin)}Z" style="fill:${s.color};opacity:.12"/>`;
        g += `<path class="line${s.faint ? ' faint' : ''}" d="${d}" style="stroke:${s.color};stroke-width:${s.width || 2}"/>`;
      }
      // Crosshair at the shared hover time, or a dot on the newest value.
      if (hover.t != null && hover.t >= t0 && hover.t <= t1) {
        const near = o.series.map((s) => s.values.reduce((b, p) => (Math.abs(p.t - hover.t) < Math.abs(b.t - hover.t) ? p : b), s.values[0]));
        const hx = x(near[0].t);
        g += `<line class="cross" x1="${hx}" x2="${hx}" y1="${m.t}" y2="${m.t + ih}"/>`;
        near.forEach((p, i) => { if (!o.series[i].faint) g += `<circle class="dot" cx="${x(p.t)}" cy="${y(p.v)}" r="4.5" style="fill:${o.series[i].color}"/>`; });
        tip.hidden = false;
        tip.innerHTML = `<b>${esc((o.tipTime || hm)(near[0].t))}</b>${near.map((p, i) => `<span><i style="background:${o.series[i].color}"></i>${esc(o.series[i].name)} ${esc(fmt(p.v, true))}</span>`).join('')}`;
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

  const setHover = (clientX) => {
    if (!geom) return;
    const px = clientX - el.getBoundingClientRect().left;
    hover.t = geom.t0 + ((px - geom.m.l) / geom.iw) * (geom.t1 - geom.t0);
    redrawAll();
  };
  el.addEventListener('pointermove', (e) => setHover(e.clientX));
  el.addEventListener('pointerleave', () => { hover.t = null; redrawAll(); });
  el.tabIndex = 0;
  el.addEventListener('keydown', (e) => {
    if (!geom || !['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Escape') hover.t = null;
    else {
      const step = (geom.t1 - geom.t0) / 60;
      hover.t = Math.min(geom.t1, Math.max(geom.t0, (hover.t ?? geom.t1) + (e.key === 'ArrowLeft' ? -step : step)));
    }
    redrawAll();
  });
  el.addEventListener('blur', () => { hover.t = null; redrawAll(); });
  const ro = new ResizeObserver(() => c.draw());
  ro.observe(el);
  registry.add(c);
  c.draw();
  return c;
}

// A single ring gauge. value is 0..1.
export function ring(value, color, size = 112, stroke = 11) {
  const r = (size - stroke) / 2, cf = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-track" stroke-width="${stroke}" fill="none"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round"
      stroke-dasharray="${cf}" stroke-dashoffset="${cf * (1 - v)}" style="--full:${cf}" transform="rotate(-90 ${size / 2} ${size / 2})" class="ring-value"/>
  </svg>`;
}
