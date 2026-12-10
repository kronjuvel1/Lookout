// Landing page motion. GSAP (ScrollTrigger, SplitText, DrawSVG) drives what moves with the
// scroll: soft blur-ins and a capabilities panel that crossfades through a blur. The hero has a
// field of lines drawn on a canvas. Without GSAP, or with reduced motion, every section shows its
// finished state, so nothing depends on animation to be read.
import { themeMenu } from './theme.js';
import { icon, pct, n0 } from './util.js';
import { demoSamples, intervals, wall, periodRange, MIN, HOUR, DAY } from './report/series.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gsap = window.gsap;
const motion = Boolean(!reduce && gsap && window.ScrollTrigger);
if (motion) gsap.registerPlugin(window.ScrollTrigger, window.SplitText, window.DrawSVGPlugin);
const ST = window.ScrollTrigger;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

// The landing page is always dark; the theme menu only exists where the page has one.
if ($('#theme')) themeMenu($('#theme'), { onChange: () => setTimeout(() => window.dispatchEvent(new Event('themechange')), 30) });

const top = $('#top');
addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 8), { passive: true });

// ---------- count-ups ----------
function countUp(el, delay = 0) {
  const to = +el.dataset.count, dec = +(el.dataset.decimals || 0), suffix = el.dataset.suffix || '';
  const o = { v: 0 };
  el.textContent = (0).toFixed(dec) + suffix;
  return gsap.to(o, { v: to, duration: 1.6, delay, ease: 'power3.out', onUpdate: () => { el.textContent = o.v.toFixed(dec) + suffix; } });
}

// ---------- hero background ----------
// Thin horizontal lines across the hero, like the bars cut through the eye. A slow wave runs along them,
// a band of brand blue sweeps down through them every few seconds, and they brighten a little near the
// pointer. The canvas only draws while the hero is on screen and the tab is visible. With reduced motion
// it keeps moving, at about a third of the speed: it is ambient light, with nothing that slides or flashes.
function heroBackground(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const hero = canvas.parentElement;
  const GAP = 14; // px between lines
  let W = 0, H = 0, dpr = 1, raf = 0, visible = true, t0 = performance.now();
  const pointer = { x: -1e4, y: -1e4, k: 0 };
  const resize = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  // Brightness along a line, 0..1: two slow waves crossing, so the pattern never quite repeats.
  // Two waves travel across the lines in opposite directions, so the light visibly flows.
  const wave = (x, y, t) => 0.5 + 0.28 * Math.sin(x * 0.006 - t * 0.0011 + y * 0.012) + 0.22 * Math.sin(x * 0.0021 + t * 0.0006 + y * 0.005);
  const STEP = 28; // px per segment along a line
  // Segments are grouped by colour (8 shades from white to brand blue × 32 levels of opacity), so each
  // frame strokes a few hundred paths instead of thousands of segments.
  const SHADES = 8, LEVELS = 32, MAXA = 0.6;
  const style = Array.from({ length: SHADES }, (_, b) => Array.from({ length: LEVELS }, (_, k) => {
    const m = b / (SHADES - 1);
    return `rgba(${Math.round(255 - 117 * m)}, ${Math.round(255 - 91 * m)}, 255, ${((k / (LEVELS - 1)) * MAXA).toFixed(3)})`;
  }));
  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    const band = ((t / 8000) % 1.3 - 0.15) * H; // the blue band sweeps down every 8 s
    const buckets = new Map();
    for (let y = GAP / 2; y < H; y += GAP) {
      const near = Math.exp(-(((y - band) / 130) ** 2));
      for (let x = 0; x < W; x += STEP) {
        const cx = x + STEP / 2, w = wave(cx, y, t);
        const dx = cx - pointer.x, dy = y - pointer.y;
        const glow = pointer.k * Math.exp(-(dx * dx + dy * dy) / 32000);
        const blue = Math.min(1, near * (0.4 + 0.6 * w) + glow * 0.6);
        const a = 0.02 + 0.38 * w * w * w + 0.5 * blue + 0.16 * glow;
        const key = Math.round(blue * (SHADES - 1)) * LEVELS + Math.min(LEVELS - 1, Math.round((a / MAXA) * (LEVELS - 1)));
        let path = buckets.get(key);
        if (!path) buckets.set(key, (path = new Path2D()));
        path.moveTo(x, y + 0.5); path.lineTo(x + STEP, y + 0.5);
      }
    }
    ctx.lineWidth = 1;
    for (const [key, path] of buckets) { ctx.strokeStyle = style[Math.floor(key / LEVELS)][key % LEVELS]; ctx.stroke(path); }
  }
  const loop = (now) => {
    pointer.k += ((pointer.x > -1e3 ? 1 : 0) - pointer.k) * 0.06;
    draw((now - t0) * (reduce ? 0.35 : 1));
    raf = visible && !document.hidden ? requestAnimationFrame(loop) : 0;
  };
  const start = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(loop); };
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); }).observe(hero);
  document.addEventListener('visibilitychange', start);
  hero.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; }, { passive: true });
  hero.addEventListener('pointerleave', () => { pointer.x = pointer.y = -1e4; });
  resize();
  if (motion) gsap.from(canvas, { opacity: 0, duration: 1.6, ease: 'power2.out' });
  start();
}
heroBackground($('#hero-bg'));

// ---------- hero ----------
const PHRASES = ['a job stops on a message.', 'the system ASP starts to fill.', 'an operator needs to reply.', 'the nightly batch runs long.', 'a subsystem goes down.'];
if (!motion) $('#hero').classList.add('live');
if (motion) {
  // The name draws itself in nine bars, like the ones cut through the eye, while it rises into place.
  // Once it is solid, the eye and the dot on the "i" start blinking together.
  gsap.timeline({ defaults: { ease: 'power3.out' } })
    .from('#hero-icon', { y: 12, opacity: 0, scale: 0.9, filter: 'blur(10px)', duration: 0.8, clearProps: 'filter' })
    .fromTo('#hero-title .title-ink', { '--fill': '0%', y: 18 }, { '--fill': '100%', y: 0, duration: 1.1, ease: 'expo.out' }, '-=0.45')
    .fromTo('#hero-title .tittle', { scale: 0 }, { scale: 1, duration: 0.5, ease: 'back.out(3)', clearProps: 'transform' }, '-=0.35')
    .add(() => $('#hero').classList.add('live'))
    .from(['.hero .rotator', '.hero .ctas', '.hero .trust'], { y: 14, opacity: 0, filter: 'blur(6px)', stagger: 0.08, duration: 0.7 }, '-=0.55');

  // The line under the title changes what Lookout for i is watching for. It stops after two
  // rounds, so it never keeps moving while someone reads the page.
  const box = $('#rot-box'), word = $('#rot-word');
  let i = 0, rounds = 0, split = window.SplitText.create(word, { type: 'chars', charsClass: 'char' });
  const wide = () => getComputedStyle(box).whiteSpace === 'nowrap';
  const next = () => {
    if (document.hidden || !ST.isInViewport('#hero')) { gsap.delayedCall(1, next); return; }
    i = (i + 1) % PHRASES.length;
    if (i === 0 && ++rounds >= 2) return;
    const text = PHRASES[i];
    const from = box.offsetWidth;
    gsap.to(split.chars, {
      yPercent: -40, opacity: 0, filter: 'blur(6px)', stagger: 0.01, duration: 0.3, ease: 'power2.in',
      onComplete() {
        split.revert();
        word.textContent = text;
                split = window.SplitText.create(word, { type: 'chars', charsClass: 'char' });
        if (wide()) {
          box.style.width = 'auto';
          const to = box.offsetWidth;
          gsap.fromTo(box, { width: from }, { width: to, duration: 0.5, ease: 'power3.inOut', onComplete: () => { box.style.width = ''; } });
        }
        gsap.from(split.chars, { yPercent: 40, opacity: 0, filter: 'blur(6px)', stagger: 0.016, duration: 0.5, ease: 'power3.out' });
        gsap.delayedCall(2.8, next);
      },
    });
  };
  gsap.delayedCall(4.2, next);

  // A thin progress line across the top.
  const bar = document.createElement('div');
  bar.className = 'progress';
  document.body.append(bar);
  gsap.to(bar, { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.3 } });
}


// ---------- a day on PROD01 ----------
const narrow = () => matchMedia('(max-width: 960px)').matches;
const fmtTime = (t) => new Date(t).toLocaleTimeString([], { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
function dayData() {
  // Yesterday, or the latest day in the past week when a job stopped on a message.
  const yesterday = periodRange('yesterday', { tz: TZ });
  let pick = null;
  for (let back = 0; back < 7 && !pick; back++) {
    const from = yesterday.from - back * DAY, to = yesterday.to - back * DAY;
    const rows = intervals(demoSamples(from, to, { stepMs: 5 * MIN, tz: TZ }), { from, to, stepMs: 15 * MIN, tz: TZ });
    if (rows.some((r) => r.msgw > 0) || back === 6) pick = { from, to, rows };
  }
  // The system ASP trend over the week before, for the forecast.
  const wk = intervals(demoSamples(pick.to - 7 * DAY, pick.to, { stepMs: HOUR, tz: TZ }), { from: pick.to - 7 * DAY, to: pick.to, stepMs: 6 * HOUR, tz: TZ }).filter((r) => r.asp != null);
  const n = wk.length, xs = wk.map((r) => (r.t - wk[0].t) / DAY), ys = wk.map((r) => r.asp);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  pick.slope = xs.reduce((a, x, k) => a + (x - mx) * (ys[k] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1);
  return pick;
}

function dayStory() {
  const svg = $('#day-svg'), callout = $('#day-callout'), chart = $('#day-chart');
  const { from, to, rows, slope } = dayData();
  const w = wall(from, TZ);
  const dateText = new Date(from).toLocaleDateString([], { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' });
  $('#day-date').textContent = dateText;
  const have = rows.filter((r) => r.cpu != null);
  const peak = have.reduce((b, r) => (r.cpuPeak > b.cpuPeak ? r : b), have[0]);
  // The batch window: the intervals around the peak where CPU stays high.
  let a = rows.indexOf(peak), b = a;
  while (a > 0 && rows[a - 1].cpu > 35) a--;
  while (b < rows.length - 1 && rows[b + 1].cpu > 35) b++;
  const inc = rows.findIndex((r) => r.msgw > 0);
  let incEnd = inc;
  while (incEnd >= 0 && incEnd < rows.length - 1 && rows[incEnd + 1].msgw > 0) incEnd++;
  const aspNow = [...have].reverse()[0].asp;
  const to90 = slope > 0 ? (90 - aspNow) / slope : Infinity;
  const to90Text = !Number.isFinite(to90) ? 'is holding steady' : to90 > 60 ? `passes 90% in about ${Math.round(to90 / 30)} months` : `passes 90% in about ${Math.round(to90)} days`;
  $('#day-s0').textContent = `On ${dateText}, that was ${n0(have.reduce((x, r) => x + r.n, 0))} readings.`;
  $('#day-s1').innerHTML = `CPU climbs to <b>${pct(peak.cpuPeak)}</b> at ${fmtTime(peak.t)} while the overnight jobs run`;
  $('#day-s2').innerHTML = inc >= 0 ? `At <b>${fmtTime(rows[inc].t)}</b>, a batch job stopped on a message for about ${(incEnd - inc + 1) * 15} minutes` : 'Some days, a batch job waits on QSYSOPR';
  $('#day-s3').innerHTML = `The system ASP ended the day at <b>${aspNow.toFixed(2)}%</b>, growing about ${Math.abs(slope).toFixed(2)} points a day; at that rate it ${to90Text}`;

  const aspVals = have.map((r) => r.asp);
  const aLo = Math.floor((Math.min(...aspVals) - 0.15) * 10) / 10, aHi = Math.ceil((Math.max(...aspVals) + 0.15) * 10) / 10;
  let state = -1, geo = null, drawn = false;

  function render() {
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W) return;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const m = { l: 44, r: 10, t: 10, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x = (t) => m.l + ((t - from) / (to - from)) * iw;
    const y = (v) => m.t + ih - (v / 100) * ih;
    const ya = (v) => m.t + ih - ((v - aLo) / (aHi - aLo)) * ih;
    geo = { x, y, ya, m, iw, ih };
    const mid = 7.5 * MIN;
    const path = (key, fy) => have.map((r, k) => `${k ? 'L' : 'M'}${x(r.t + mid).toFixed(1)},${fy(r[key]).toFixed(1)}`).join('');
    const cpuD = path('cpu', y);
    const ticks = [0, 6, 12, 18, 24].map((hh) => `<text class="axis" x="${x(from + hh * HOUR)}" y="${H - 6}" text-anchor="${hh === 0 ? 'start' : hh === 24 ? 'end' : 'middle'}">${String(hh % 24 === 0 && hh ? 24 : hh).padStart(2, '0')}:00</text>`).join('');
    const bx = x(rows[a].t), bw = x(rows[b].t + 15 * MIN) - bx;
    const incX = inc >= 0 ? x(rows[inc].t) : null, incY = inc >= 0 ? y(rows[inc].cpu ?? 0) : 0;
    svg.innerHTML = `      ${[0, 50, 100].map((v) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}
      <g class="g-ycpu">${[0, 50, 100].map((v) => `<text class="axis" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}</g>
      <g class="g-yasp" opacity="0">${[aLo, (aLo + aHi) / 2, aHi].map((v, k) => `<text class="axis" x="${m.l - 8}" y="${m.t + ih - (k / 2) * ih + 4}" text-anchor="end">${v.toFixed(1)}%</text>`).join('')}</g>
      ${ticks}
      <g class="g-band" opacity="0"><rect class="band" x="${bx}" y="${m.t}" width="${bw}" height="${ih}"/><text class="band-label" x="${bx + bw / 2}" y="${m.t + 16}" text-anchor="middle">Nightly batch</text></g>
      <g class="g-th" opacity="0"><line class="th" x1="${m.l}" x2="${W - m.r}" y1="${y(85)}" y2="${y(85)}"/><text class="axis" x="${W - m.r}" y="${y(85) - 6}" text-anchor="end" style="fill:var(--orange)">Alert at 85%</text></g>
      <g class="g-cpu"><path class="area" d="${cpuD}L${x(have.at(-1).t + mid)},${y(0)}L${x(have[0].t + mid)},${y(0)}Z"/><path class="cpu" d="${cpuD}"/></g>
      <circle class="peak" cx="${x(peak.t + mid)}" cy="${y(peak.cpu)}" r="6" opacity="0"/>
      ${incX != null ? `<g class="g-inc" opacity="0"><line class="th" x1="${incX}" x2="${incX}" y1="${m.t}" y2="${m.t + ih}"/><circle class="marker-ring" cx="${incX}" cy="${incY}" r="11"/><circle class="marker" cx="${incX}" cy="${incY}" r="5"/></g>` : ''}
      <g class="g-asp" opacity="0"><path class="asp" d="${path('asp', ya)}"/></g>`;
    if (!motion) showAll();
    else if (drawn && state >= 0) apply(state, true);
  }

  // A still picture for reduced motion: the whole story at once.
  function showAll() {
    for (const sel of ['.g-band', '.g-th', '.peak', '.g-inc', '.g-asp']) $(sel, svg)?.setAttribute('opacity', 1);
    $$('.day-dots li').forEach((li) => li.classList.add('on'));
  }

  function showCallout(px, py, html, instant) {
    callout.innerHTML = html;
    callout.hidden = false;
    const r = chart.getBoundingClientRect(), s = svg.getBoundingClientRect();
    if (narrow()) {
      // On phones the note sits under the chart as a caption, so it never covers the lines.
      callout.style.left = `${r.width / 2}px`;
      callout.style.top = `${r.height + callout.offsetHeight + 12}px`;
    } else {
      const half = callout.offsetWidth / 2 + 12;
      callout.style.left = `${Math.min(Math.max(px + s.left - r.left, half), r.width - half)}px`;
      callout.style.top = `${Math.max(py + s.top - r.top, 70)}px`;
    }
    if (motion) gsap.fromTo(callout, { x: 0, xPercent: -50, yPercent: -100, opacity: instant ? 1 : 0, y: instant ? -14 : -8 }, { opacity: 1, y: -14, duration: instant ? 0 : 0.3, ease: 'power2.out' });
  }

  function apply(i, instant = false) {
    const d = instant || !motion ? 0 : 0.6;
    const set = (sel, v) => { const el = $(sel, svg); if (!el) return; if (motion) gsap.to(el, { opacity: v, duration: d, ease: 'power2.out', overwrite: true }); else el.setAttribute('opacity', v); };
    set('.g-band', i >= 1 && i < 3 ? 1 : 0);
    set('.g-th', i >= 1 && i < 3 ? 1 : 0);
    set('.peak', i === 1 ? 1 : 0);
    set('.g-inc', i === 2 ? 1 : 0);
    set('.g-asp', i >= 3 ? 1 : 0);
    set('.g-yasp', i >= 3 ? 1 : 0);
    set('.g-ycpu', i >= 3 ? 0 : 1);
    set('.g-cpu', i >= 3 ? 0.2 : 1);
    if (motion && i >= 3 && !instant) gsap.fromTo($('.asp', svg), { drawSVG: 0 }, { drawSVG: '100%', duration: 1.4, ease: 'power2.inOut' });
    callout.hidden = true;
    const { x, y, ya } = geo;
    if (i === 1) showCallout(x(peak.t + 7.5 * MIN), y(peak.cpu), `<b>Peak ${pct(peak.cpuPeak)}</b>${fmtTime(peak.t)}, nightly batch`, instant);
    if (i === 2 && inc >= 0) showCallout(x(rows[inc].t), y(rows[inc].cpu ?? 0) - 10, `<b>Job in MSGW</b>${fmtTime(rows[inc].t)} · alert after 5 minutes`, instant);
    if (i === 3) { const r = have.at(-1); showCallout(x(r.t), ya(r.asp), `<b>System ASP ${r.asp.toFixed(2)}%</b>${to90Text}`, instant); }
    if (i === 4) showCallout(geo.m.l + geo.iw / 2, geo.m.t + 60, `<b>lookout-for-i-PROD01-${w.y}-${String(w.mo).padStart(2, '0')}-${String(w.d).padStart(2, '0')}-15min.xlsx</b>Overview · ${new Date(from).toLocaleDateString([], { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })} · All data`, instant);
    $$('.day-dots li').forEach((li, k) => li.classList.toggle('on', k === i));
  }
  const setStep = (i) => { if (i === state) return; state = i; apply(i); };

  render();
  new ResizeObserver(() => render()).observe(svg);
  addEventListener('themechange', render);
  if (!motion) return;
  state = 0; apply(0, true);
  ST.create({
    trigger: '#day-chart', start: 'top 75%', once: true,
    onEnter: () => {
      drawn = true;
      gsap.from($('.cpu', svg), { drawSVG: 0, duration: 2.4, ease: 'power2.inOut' });
      gsap.from($('.area', svg), { opacity: 0, duration: 1.4, delay: 0.9 });
    },
  });
  $$('.day-step').forEach((el) => {
    const i = +el.dataset.step;
    ST.create({ trigger: el, start: () => `top ${narrow() ? 80 : 55}%`, end: () => `bottom ${narrow() ? 80 : 55}%`, onToggle: (s) => { if (s.isActive) setStep(i); } });
    gsap.fromTo(el.children, { opacity: 0.2, y: 16 }, { opacity: 1, y: 0, stagger: 0.06, ease: 'none', scrollTrigger: { trigger: el, start: 'top 80%', end: 'top 50%', scrub: 0.4 } });
  });
}
dayStory();

// ---------- capabilities: one list, one panel ----------
// The list picks the panel; panels crossfade through a short blur. It steps on by itself while
// it is on screen, until someone picks one, so it never moves under a reader's hand.
{
  const multi = $('#multi');
  const tabs = $$('.multi-tab', multi), panels = $$('.cap-panel', multi);
  multi.classList.add('js');
  let cur = -1, timer = null, user = false;
  const show = (i, focus = false) => {
    if (i === cur) return;
    const prev = panels[cur];
    tabs.forEach((t, k) => { t.setAttribute('aria-selected', k === i); t.tabIndex = k === i ? 0 : -1; });
    panels.forEach((p, k) => { p.classList.toggle('on', k === i); p.hidden = false; });
    if (motion && prev) {
      gsap.to(prev, { opacity: 0, filter: 'blur(10px)', y: -6, duration: 0.3, ease: 'power2.in', overwrite: true });
      gsap.fromTo(panels[i], { opacity: 0, filter: 'blur(12px)', y: 10 }, { opacity: 1, filter: 'blur(0px)', y: 0, duration: 0.55, delay: 0.12, ease: 'power3.out', overwrite: true });
      gsap.from($$('.cv', panels[i]), { y: 16, opacity: 0, duration: 0.6, delay: 0.22, ease: 'power3.out' });
    } else if (prev) { prev.style.opacity = ''; }
    cur = i;
    if (focus) tabs[i].focus();
    if (narrow()) tabs[i].scrollIntoView({ block: 'nearest', inline: 'center', behavior: motion ? 'smooth' : 'auto' });
  };
  const stop = () => { user = true; timer?.kill?.(); clearTimeout(timer); };
  tabs.forEach((t, k) => {
    t.addEventListener('click', () => { stop(); show(k); });
    t.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (d) { e.preventDefault(); stop(); show((cur + d + tabs.length) % tabs.length, true); }
    });
  });
  multi.addEventListener('pointerenter', () => { if (!user) clearTimeout(timer); });
  multi.addEventListener('pointerleave', () => { if (!user && motion) { clearTimeout(timer); timer = setTimeout(step, 5200); } });
  const step = () => { if (user || document.hidden) return; show((cur + 1) % tabs.length); timer = setTimeout(step, 5200); };
  show(0);
  if (motion) ST.create({ trigger: multi, start: 'top 75%', end: 'bottom 25%', onToggle: (s) => { clearTimeout(timer); if (s.isActive && !user) timer = setTimeout(step, 5200); } });
}

// ---------- the current section, marked in the nav ----------
{
  const links = $$('.top nav a[href^="#"]');
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`));
  }, { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const t = $(a.getAttribute('href')); if (t) io.observe(t); });
}

// ---------- sections rising into view ----------
if (motion) {
  const rise = (targets, trigger, extra = {}) => gsap.from(targets, { y: 24, opacity: 0, filter: 'blur(8px)', duration: 0.8, ease: 'power3.out', stagger: 0.07, clearProps: 'filter', scrollTrigger: { trigger, start: 'top 85%' }, ...extra });
  for (const head of $$('.head')) {
    const words = window.SplitText.create($('h2', head), { type: 'words', wordsClass: 'w' });
    gsap.from(words.words, { y: 18, opacity: 0, filter: 'blur(10px)', stagger: 0.04, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: head, start: 'top 85%' } });
    if ($('p', head)) rise($('p', head), head, { delay: 0.25 });
  }
  gsap.set('.feature', { y: 30, opacity: 0 });
  ST.batch('.feature', { start: 'top 92%', onEnter: (batch) => gsap.to(batch, { y: 0, opacity: 1, stagger: 0.08, duration: 0.8, ease: 'power3.out', overwrite: true }) });
  $$('.big').forEach((el, i) => {
    rise(el, el, { delay: i * 0.08 });
    ST.create({ trigger: el, start: 'top 85%', once: true, onEnter: () => countUp($('b', el), i * 0.08 + 0.1) });
  });
  rise('#multi', '#multi');
  rise('.arch-col', '#architecture .arch-flow');
  rise('.step', '#steps');
  rise(['.closing-icon', '.closing h2', '.closing p', '.closing .ctas'], '.closing');
  rise(['.reports-copy h2', '.reports-copy > p', '.reports-copy .ticks', '.reports-copy .btn'], '#reports');
  gsap.from('#sheet', { opacity: 0, filter: 'blur(10px)', duration: 1, ease: 'power3.out', clearProps: 'filter', scrollTrigger: { trigger: '#reports', start: 'top 78%' } });
}
// A soft light follows the pointer across feature cards.
for (const card of $$('.feature')) {
  card.addEventListener('pointermove', (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
}

// ---------- the workbook filling itself in ----------
function workbook() {
  const week = periodRange('7d', { tz: TZ });
  const range = { from: week.from - DAY, to: week.from + 6 * DAY };
  const rows = intervals(demoSamples(range.from, range.to, { stepMs: 5 * MIN, tz: TZ }), { ...range, stepMs: HOUR, tz: TZ });
  const days = [];
  for (let k = 0; k < rows.length; k += 24) days.push(rows.slice(k, k + 24));
  const ymd = (x) => `${x.y}-${String(x.mo).padStart(2, '0')}-${String(x.d).padStart(2, '0')}`;
  $('#sheet-name').textContent = `lookout-for-i-PROD01-${ymd(wall(range.from, TZ))}-to-${ymd(wall(range.to - 1, TZ))}-1h.xlsx`;
  const tabName = (d) => new Date(d[0].t).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', day: 'numeric' });
  $('#sheet-tabs').innerHTML = ['Overview', ...days.map(tabName), 'All data'].map((t, k) => `<span class="${k === 1 ? 'on' : ''}">${t}</span>`).join('');
  const table = $('#sheet-table'), svg = $('#sheet-svg');
  const hh = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

  function show(day, animate) {
    const list = day.filter((_, k) => k % (narrow() ? 4 : 2) === 0).slice(0, 11);
    const avg = (key) => day.reduce((x, r) => x + (r[key] || 0), 0) / day.length;
    table.innerHTML = `<thead><tr><th>Time</th><th>CPU avg</th><th>CPU peak</th><th>ASP %</th><th>Active jobs</th><th>MSGW</th></tr></thead><tbody>
      ${list.map((r) => `<tr><td>${hh(r.t)}</td><td>${r.cpu.toFixed(1)}</td><td class="${r.cpuPeak >= 85 ? 'warn' : ''}">${r.cpuPeak.toFixed(1)}</td><td class="${r.asp >= 80 ? 'warn' : ''}">${r.asp.toFixed(2)}</td><td>${r.active}</td><td class="${r.msgw ? 'warn' : ''}">${r.msgw}</td></tr>`).join('')}
      <tr class="foot"><td>Average</td><td>${avg('cpu').toFixed(1)}</td><td>${Math.max(...day.map((r) => r.cpuPeak)).toFixed(1)}</td><td>${avg('asp').toFixed(2)}</td><td>${Math.round(avg('active'))}</td><td>${Math.max(...day.map((r) => r.msgw))}</td></tr></tbody>`;
    const W = svg.clientWidth || 220, H = svg.clientHeight || 200;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const x = (k) => 6 + (k / (day.length - 1)) * (W - 12), y = (v) => H - 6 - (v / 100) * (H - 12);
    const line = (key) => day.map((r, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(r[key]).toFixed(1)}`).join('');
    svg.innerHTML = `${[0, 50, 100].map((v) => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#e0e0e0"/>`).join('')}
      <path class="s-peak" d="${line('cpuPeak')}" fill="none" stroke="#8b5cf6" stroke-width="1.25" stroke-dasharray="4 3"/>
      <path class="s-avg" d="${line('cpu')}" fill="none" stroke="#4d6bfe" stroke-width="2.25" stroke-linejoin="round"/>`;
    if (!animate || !motion) return;
    gsap.from(table.querySelectorAll('tbody tr'), { opacity: 0, x: -10, stagger: 0.05, duration: 0.4, ease: 'power2.out' });
    gsap.from(table.querySelectorAll('td.warn'), { backgroundColor: 'rgba(241,194,27,.6)', duration: 1.2, delay: 0.6, ease: 'power2.out' });
    gsap.from($('.s-avg', svg), { drawSVG: 0, duration: 1.4, ease: 'power2.inOut', delay: 0.2 });
    gsap.from($('.s-peak', svg), { opacity: 0, duration: 0.8, delay: 1 });
  }
  let k = 0, timer = null;
  show(days[0], false);
  if (!motion) return;
  const cycle = () => {
    k = (k + 1) % days.length;
    $$('#sheet-tabs span').forEach((s, n) => s.classList.toggle('on', n === k + 1));
    show(days[k], true);
    timer = gsap.delayedCall(3.4, cycle);
  };
  ST.create({
    trigger: '#sheet', start: 'top 85%', end: 'bottom 15%',
    onToggle: (s) => { timer?.kill(); if (s.isActive) { show(days[k], true); timer = gsap.delayedCall(3.4, cycle); } },
  });
}
workbook();

// ---------- into the dashboard ----------
// Browsers with cross-document view transitions morph the logo into the sidebar. Others
// get a short fade, so the hand-off still feels deliberate.
const crossDocVT = 'CSSViewTransitionRule' in window;
for (const a of $$('[data-enter]')) {
  a.addEventListener('click', (e) => {
    try { sessionStorage.setItem('lookout:entered', '1'); } catch { /* private mode */ }
    if (crossDocVT || !motion || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    gsap.to(['main', 'footer', '.top'], { opacity: 0, y: -8, duration: 0.28, ease: 'power2.in', onComplete: () => { location.href = a.href; } });
  });
}
