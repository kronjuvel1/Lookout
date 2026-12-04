// Landing page motion. GSAP (ScrollTrigger, SplitText, DrawSVG) drives what moves with
// the scroll; a small canvas draws the radar. Without GSAP, or with reduced motion, every
// section shows its finished state, so nothing depends on animation to be read.
import { themeMenu } from './theme.js';
import { icon, pct, n0, esc } from './util.js';
import { createDemo } from './demo.js';
import { createEngine } from './engine.js';
import { demoSamples, intervals, wall, periodRange, MIN, HOUR, DAY } from './report/series.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gsap = window.gsap;
const motion = Boolean(!reduce && gsap && window.ScrollTrigger);
if (motion) gsap.registerPlugin(window.ScrollTrigger, window.SplitText, window.DrawSVGPlugin);
const ST = window.ScrollTrigger;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Read a theme colour as rgb(), so canvas can use it. */
const probe = document.createElement('span');
probe.style.display = 'none';
document.body.append(probe);
const color = (v) => { probe.style.color = `var(--${v})`; return getComputedStyle(probe).color; };
const alpha = (rgb, a) => { const m = rgb.match(/[\d.]+/g) || [0, 0, 0]; return `rgba(${m[0]}, ${m[1]}, ${m[2]}, ${a})`; };

themeMenu($('#theme'), { onChange: () => setTimeout(() => window.dispatchEvent(new Event('themechange')), 30) });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => window.dispatchEvent(new Event('themechange')));

const top = $('#top');
addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 8), { passive: true });

fetch('api/snapshot', { headers: { accept: 'application/json' } }).then(async (r) => {
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return;
  const d = await r.json();
  if (d.source === 'live') $('#mode-note').textContent = `This Lookout server is reading ${d.system?.name || 'your IBM i'} live.`;
}).catch(() => {});

// ---------- radar ----------
const BLIPS = [
  ['CPA5305 · reply needed', 'red'], ['INVSYNC · MSGW', 'orange'], ['System ASP 80.6%', 'purple'], ['QBATCH · active', 'green'],
  ['Disk unit 7 · 76%', 'pink'], ['ORDIMPORT · 21% CPU', 'blue'], ['QSYSOPR · 2 waiting', 'red'], ['ORDERSJQ · held', 'orange'],
  ['NIGHTLYGL · RUN', 'blue'], ['QINTER · 3 jobs', 'green'],
];
function radar(canvas) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, cx = 0, cy = 0, R = 0, dpr = 1, raf = 0, visible = true, last = 0;
  let angle = -Math.PI / 2 + 1.1;
  let col = {};
  const turn = 6000; // one sweep in six seconds
  const blips = [];
  const place = (b, i) => {
    b.a = Math.random() * Math.PI * 2; b.r = 0.3 + Math.random() * 0.62; b.life = 0;
    [b.text, b.c] = BLIPS[(i + Math.floor(Math.random() * BLIPS.length)) % BLIPS.length];
  };
  for (let i = 0; i < 7; i++) { const b = {}; place(b, i); b.life = reduce ? 0.8 : 0; blips.push(b); }

  const colors = () => {
    col = { line: color('label'), blue: color('blue') };
    for (const [, c] of BLIPS) col[c] = color(c);
  };
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const ic = $('#hero-icon').getBoundingClientRect();
    cx = ic.left + ic.width / 2 - r.left; cy = ic.top + ic.height / 2 - r.top;
    R = Math.min(W * 0.48, 640);
  };
  function frame(t) {
    const dt = last ? Math.min(64, t - last) : 16; last = t;
    const dA = reduce ? 0 : (dt / turn) * Math.PI * 2;
    angle += dA;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = 1;
    for (let i = 1; i <= 5; i++) {
      ctx.strokeStyle = alpha(col.line, i === 5 ? 0.05 : 0.08);
      ctx.beginPath(); ctx.arc(cx, cy, (R * i) / 5, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.strokeStyle = alpha(col.line, 0.05);
    ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
    // The sweep: bright at its leading edge, fading behind it.
    const span = 0.95;
    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(angle - span, cx, cy);
      g.addColorStop(0, alpha(col.blue, 0));
      g.addColorStop(span / (Math.PI * 2), alpha(col.blue, 0.17));
      g.addColorStop(Math.min(1, span / (Math.PI * 2) + 0.001), alpha(col.blue, 0));
      g.addColorStop(1, alpha(col.blue, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, angle - span, angle); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = alpha(col.blue, 0.4); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(angle) * R, cy + Math.sin(angle) * R); ctx.stroke();
    // Blips light up as the sweep passes, fade, then move somewhere else.
    ctx.font = '500 12px system-ui, -apple-system, "Segoe UI", sans-serif';
    blips.forEach((b, i) => {
      const behind = ((angle - b.a) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      if (!reduce) {
        if (behind < dA * 1.5 && b.life < 0.05) b.life = 1;
        b.life = Math.max(0, b.life - dt / 3400);
        if (b.life === 0 && behind > Math.PI && behind < Math.PI + 0.2) place(b, i + 3);
      }
      if (b.life <= 0) return;
      const x = cx + Math.cos(b.a) * b.r * R, y = cy + Math.sin(b.a) * b.r * R, c = col[b.c] || col.blue, l = b.life;
      // Keep labels off the headline and buttons.
      if (Math.abs(x - cx) < Math.min(420, W * 0.36) && y > cy - 40 && y < cy + 620) { b.life = 0; place(b, i + 1); return; }
      ctx.fillStyle = alpha(c, 0.16 * l); ctx.beginPath(); ctx.arc(x, y, 9 + (1 - l) * 18, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = alpha(c, 0.95 * l); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = alpha(col.line, 0.5 * l); ctx.fillText(b.text, x + 10, y + 4);
    });
    if (!reduce && visible) raf = requestAnimationFrame(frame);
  }
  colors(); size();
  if (reduce) frame(0); else raf = requestAnimationFrame(frame);
  addEventListener('resize', () => { size(); if (reduce) frame(0); });
  addEventListener('themechange', () => { colors(); if (reduce) frame(0); });
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !reduce) { cancelAnimationFrame(raf); last = 0; raf = requestAnimationFrame(frame); }
  }).observe(canvas);
  // The icon moves during the intro; keep the radar centred on it.
  return { resize: size };
}
const radarCtl = radar($('#radar'));

// ---------- count-ups ----------
function countUp(el, delay = 0) {
  const to = +el.dataset.count, dec = +(el.dataset.decimals || 0), suffix = el.dataset.suffix || '';
  const o = { v: 0 };
  el.textContent = (0).toFixed(dec) + suffix;
  return gsap.to(o, { v: to, duration: 1.6, delay, ease: 'power3.out', onUpdate: () => { el.textContent = o.v.toFixed(dec) + suffix; } });
}

// ---------- hero ----------
const PHRASES = [
  ['a job stops on a message.', 'orange'], ['the system ASP starts to fill.', 'purple'], ['an operator needs to reply.', 'red'],
  ['the nightly batch runs long.', 'blue'], ['a subsystem goes down.', 'pink'],
];
$('#rot-word').style.setProperty('--rot', `var(--${PHRASES[0][1]})`);
if (motion) {
  const title = window.SplitText.create('#hero-title', { type: 'chars', charsClass: 'char' });
  gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete: () => radarCtl.resize() })
    .from('#hero-icon', { scale: 0.55, opacity: 0, rotate: -14, duration: 1.2, ease: 'elastic.out(1, 0.55)' })
    .from('.eyebrow', { y: 12, opacity: 0, duration: 0.6 }, '-=0.85')
    .from(title.chars, { yPercent: 70, opacity: 0, filter: 'blur(14px)', stagger: 0.05, duration: 0.9 }, '-=0.6')
    .from('.tagline', { y: 18, opacity: 0, duration: 0.8 }, '-=0.6')
    .from('.rotator', { y: 14, opacity: 0, duration: 0.6 }, '-=0.5')
    .from(['.lede', '.ctas'], { y: 14, opacity: 0, stagger: 0.08, duration: 0.6 }, '-=0.45')
    .from('.stats li', { y: 20, opacity: 0, scale: 0.96, stagger: 0.07, duration: 0.7 }, '-=0.4')
    .add(() => $$('.stats b').forEach((b, i) => countUp(b, i * 0.08)), '-=0.6')
    .from('.fine', { opacity: 0, duration: 0.6 }, '-=0.6');

  // The line under the title changes what Lookout is watching for. It stops after two
  // rounds, so it never keeps moving while someone reads the page.
  const box = $('#rot-box'), word = $('#rot-word');
  let i = 0, rounds = 0, split = window.SplitText.create(word, { type: 'chars', charsClass: 'char' });
  const wide = () => getComputedStyle(box).whiteSpace === 'nowrap';
  const next = () => {
    if (document.hidden || !ST.isInViewport('#hero')) { gsap.delayedCall(1, next); return; }
    i = (i + 1) % PHRASES.length;
    if (i === 0 && ++rounds >= 2) return;
    const [text, c] = PHRASES[i];
    const from = box.offsetWidth;
    gsap.to(split.chars, {
      yPercent: -60, opacity: 0, filter: 'blur(8px)', stagger: 0.012, duration: 0.35, ease: 'power2.in',
      onComplete() {
        split.revert();
        word.textContent = text;
        word.style.setProperty('--rot', `var(--${c})`);
        split = window.SplitText.create(word, { type: 'chars', charsClass: 'char' });
        if (wide()) {
          box.style.width = 'auto';
          const to = box.offsetWidth;
          gsap.fromTo(box, { width: from }, { width: to, duration: 0.5, ease: 'power3.inOut', onComplete: () => { box.style.width = ''; } });
        }
        gsap.from(split.chars, { yPercent: 60, opacity: 0, filter: 'blur(8px)', stagger: 0.018, duration: 0.55, ease: 'power3.out' });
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

  // The product window tilts up into place.
  gsap.fromTo('#window', { rotateX: 26, y: 60, scale: 0.88, opacity: 0.4 }, {
    rotateX: 0, y: 0, scale: 1, opacity: 1, ease: 'none',
    scrollTrigger: { trigger: '#stage', start: 'top 98%', end: 'top 20%', scrub: 0.6 },
  });
}

// ---------- live mini dashboard ----------
// The same rail as the dashboard: one triage badge, on Alerts.
const miniSide = (firing, crit) => `<b>PROD01</b>${[['systems', 'Systems'], ['overview', 'Overview', true], ['alerts', 'Alerts', false, firing], ['incidents', 'Incidents'], ['capacity', 'Capacity'], ['jobs', 'Active jobs'], ['backup', 'Backups']]
  .map(([ic, l, on, n]) => `<span class="${on ? 'on' : ''}">${icon(ic, 14)}${l}${n ? `<em class="${crit ? 'crit' : 'warn'}">${n}</em>` : ''}</span>`).join('')}`;
$('#mini-side').innerHTML = miniSide(0, false);
// A one-time sheen sweeps across the preview as it comes into view.
{
  const win = $('#window');
  if (win) new IntersectionObserver((entries, obs) => { if (entries[0].isIntersecting) { win.classList.add('lit'); obs.disconnect(); } }, { threshold: 0.4 }).observe(win);
}
const demo = createDemo();
const engine = createEngine({ source: demo.source, version: 'demo' });
engine.seed(demo.backfill());

/** A live line chart that slides left as each new point arrives. */
function liveChart(el) {
  const N = 48;
  let values = [];
  el.innerHTML = '<svg aria-hidden="true"><defs><linearGradient id="live-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--chart-1);stop-opacity:.25"/><stop offset="1" style="stop-color:var(--blue);stop-opacity:0"/></linearGradient><clipPath id="live-clip"><rect x="0" y="-10" width="100%" height="200%"/></clipPath></defs><g clip-path="url(#live-clip)"><g class="lc-move"><path class="lc-area" fill="url(#live-g)"/><path class="lc-line" fill="none" style="stroke:var(--chart-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></g></g><circle class="lc-halo" r="4" fill="none" style="stroke:var(--chart-1)" stroke-width="2" opacity="0"/><circle class="lc-dot" r="4" style="fill:var(--chart-1);stroke:var(--card)" stroke-width="2.5"/></svg>';
  const svg = $('svg', el), move = $('.lc-move', el), line = $('.lc-line', el), area = $('.lc-area', el), dot = $('.lc-dot', el), halo = $('.lc-halo', el);
  const draw = () => {
    const W = el.clientWidth, H = el.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    if (values.length < 2 || !W) return 0;
    const step = W / (N - 1), y = (v) => H - 4 - (v / 100) * (H - 8);
    const pts = values.map((v, k) => [W - (values.length - 1 - k) * step, y(v)]);
    const d = pts.map(([x, yy], k) => `${k ? 'L' : 'M'}${x.toFixed(1)},${yy.toFixed(1)}`).join('');
    line.setAttribute('d', d);
    area.setAttribute('d', `${d}L${W},${H}L${pts[0][0]},${H}Z`);
    for (const c of [dot, halo]) { c.setAttribute('cx', W); c.setAttribute('cy', pts.at(-1)[1]); }
    return step;
  };
  new ResizeObserver(draw).observe(el);
  return {
    seed(v) { values = v.slice(-N); draw(); },
    push(v) {
      values.push(v); if (values.length > N) values.shift();
      const step = draw();
      if (motion && step) {
        gsap.fromTo(move, { x: step }, { x: 0, duration: 1.9, ease: 'none' });
        gsap.fromTo(halo, { attr: { r: 4 }, opacity: 0.8 }, { attr: { r: 16 }, opacity: 0, duration: 1.4, ease: 'power2.out' });
      }
    },
  };
}
const live = liveChart($('#mini-cpu'));
live.seed(engine.series(4 * MIN * 48, 48).points.map((p) => p.cpu));

// Where each alert is worked, as on the dashboard's Needs attention feed.
const NEXT = { IBMiInquiryWaiting: 'Open QSYSOPR', IBMiJobInMSGW: 'Open job', IBMiJobQueueHeld: 'Job queues', IBMiHighCPU: 'Jobs by CPU' };
const nextFor = (n) => NEXT[n] || (n.startsWith('IBMiASP') ? 'Capacity' : n.startsWith('IBMiDisk') ? 'Disk units' : 'Details');
const SEV_ICON = { critical: '!', warning: '▲' };

async function tick() {
  await engine.collect();
  const d = engine.snapshot();
  const st = d.status, firing = d.alerts.firing, crit = firing.filter((a) => a.severity === 'critical').length;
  $('#mini-side').innerHTML = miniSide(firing.length, crit > 0);
  // Resource health: gray until a measure crosses its line.
  const cpuHot = st.cpuPct >= 85, aspHot = st.aspUsedPct >= 80;
  $('#mini-cpu-v').innerHTML = `${n0(Math.round(st.cpuPct * 10) / 10)}<small>%</small>`;
  $('#mini-cpu-v').className = cpuHot ? 'hot' : '';
  $('#mini-asp').innerHTML = `<p class="mini-label">System ASP</p><b class="${aspHot ? 'hot' : ''}">${(Math.round(st.aspUsedPct * 10) / 10).toFixed(1)}<small>%</small></b>
    <div class="mv-bar ${aspHot ? 'hot' : ''}"><i style="width:${Math.min(100, st.aspUsedPct).toFixed(0)}%"></i><span style="left:80%"></span></div><p class="mini-cap">warn at 80%</p>`;
  const other = Math.max(0, st.activeJobs - st.batchRunning - st.interactiveJobs);
  $('#mini-jobs').innerHTML = `<p class="mini-label">Active jobs</p><b>${n0(st.activeJobs)}</b><p class="mini-cap">${n0(st.batchRunning)} batch · ${n0(st.interactiveJobs)} interactive</p><p class="mini-cap">${n0(other)} system and server</p>`;
  // Blocked on a person.
  const msgw = d.jobs.filter((j) => j.status === 'MSGW'), replies = d.messages.filter((m) => m.needsReply);
  const held = d.jobQueues.filter((q) => q.status === 'HELD' && q.waiting > 0);
  $('#mini-block').innerHTML = [
    [replies.length, 'Replies waiting', 'crit'], [msgw.length, 'Jobs in MSGW', 'warn'], [held.length, 'Held job queues', 'warn'],
  ].map(([n, l, c]) => `<div class="mb-row ${n ? c : ''}"><b>${n}</b><span>${l}</span></div>`).join('');
  // Needs attention: the first three, each with where to go next.
  $('#mini-feed').innerHTML = firing.length
    ? firing.slice(0, 3).map((a) => `<li class="${a.severity === 'critical' ? 'crit' : 'warn'}"><i aria-hidden="true">${SEV_ICON[a.severity] || '•'}</i><span>${esc(a.summary)}</span><em>${nextFor(a.name)} ›</em></li>`).join('')
    : '<li class="ok"><span>All clear. No alerts are firing.</span></li>';
  live.push(st.cpuPct);
  if (!reduce) setTimeout(tick, 2000);
}
tick();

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
    svg.innerHTML = `<defs><linearGradient id="day-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--blue);stop-opacity:.28"/><stop offset="1" style="stop-color:var(--blue);stop-opacity:0"/></linearGradient></defs>
      ${[0, 50, 100].map((v) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}
      <g class="g-ycpu">${[0, 50, 100].map((v) => `<text class="axis" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('')}</g>
      <g class="g-yasp" opacity="0">${[aLo, (aLo + aHi) / 2, aHi].map((v, k) => `<text class="axis" x="${m.l - 8}" y="${m.t + ih - (k / 2) * ih + 4}" text-anchor="end">${v.toFixed(1)}%</text>`).join('')}</g>
      ${ticks}
      <g class="g-band" opacity="0"><rect class="band" x="${bx}" y="${m.t}" width="${bw}" height="${ih}" rx="8"/><text class="band-label" x="${bx + bw / 2}" y="${m.t + 16}" text-anchor="middle">Nightly batch</text></g>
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
    if (motion) gsap.fromTo(callout, { x: 0, xPercent: -50, yPercent: -100, opacity: instant ? 1 : 0, y: instant ? -14 : -4 }, { opacity: 1, y: -14, duration: instant ? 0 : 0.45, ease: 'power3.out' });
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
    if (i === 4) showCallout(geo.m.l + geo.iw / 2, geo.m.t + 60, `<b>lookout-PROD01-${w.y}-${String(w.mo).padStart(2, '0')}-${String(w.d).padStart(2, '0')}-15min.xlsx</b>Overview · ${new Date(from).toLocaleDateString([], { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' })} · All data`, instant);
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

// ---------- sections rising into view ----------
if (motion) {
  for (const head of $$('.head')) {
    const words = window.SplitText.create($('h2', head), { type: 'words', wordsClass: 'w' });
    gsap.from(words.words, { yPercent: 60, opacity: 0, filter: 'blur(6px)', stagger: 0.035, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: head, start: 'top 82%' } });
    gsap.from(head.querySelectorAll('.kicker-text, p:not(.kicker-text)'), { y: 16, opacity: 0, stagger: 0.1, duration: 0.7, ease: 'power3.out', scrollTrigger: { trigger: head, start: 'top 82%' } });
  }
  gsap.set('.feature', { y: 50, opacity: 0, scale: 0.98 });
  ST.batch('.feature', { start: 'top 90%', onEnter: (batch) => gsap.to(batch, { y: 0, opacity: 1, scale: 1, stagger: 0.09, duration: 0.9, ease: 'power3.out', overwrite: true }) });
  $$('.big').forEach((el, i) => {
    gsap.from(el, { y: 40, opacity: 0, duration: 0.9, delay: i * 0.1, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%' } });
    ST.create({ trigger: el, start: 'top 88%', once: true, onEnter: () => countUp($('b', el), i * 0.1 + 0.15) });
  });
  gsap.from('.arch-col', { y: 40, opacity: 0, stagger: 0.12, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: '#architecture', start: 'top 78%' } });
  gsap.from('.step', { y: 40, opacity: 0, stagger: 0.15, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: '#steps', start: 'top 82%' } });
  gsap.fromTo('.steps-line', { scaleX: 0, transformOrigin: '0 50%' }, { scaleX: 1, ease: 'none', scrollTrigger: { trigger: '#steps', start: 'top 78%', end: 'top 38%', scrub: 0.5 } });
  gsap.from(['.closing h2', '.closing p', '.closing .ctas'], { y: 30, opacity: 0, stagger: 0.12, duration: 0.9, ease: 'power3.out', scrollTrigger: { trigger: '.closing', start: 'top 78%' } });
  gsap.from('.closing-icon img', { scale: 0.6, rotate: -10, opacity: 0, duration: 1.1, ease: 'elastic.out(1, 0.6)', scrollTrigger: { trigger: '.closing', start: 'top 78%' } });
  gsap.from('.reports-copy > *', { y: 24, opacity: 0, stagger: 0.08, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: '#reports', start: 'top 78%' } });
  gsap.from('#sheet', { y: 60, rotateY: -12, rotateX: 6, opacity: 0, duration: 1.1, ease: 'power3.out', transformPerspective: 1200, scrollTrigger: { trigger: '#reports', start: 'top 78%' } });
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
  $('#sheet-name').textContent = `lookout-PROD01-${ymd(wall(range.from, TZ))}-to-${ymd(wall(range.to - 1, TZ))}-1h.xlsx`;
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
    svg.innerHTML = `${[0, 50, 100].map((v) => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#e5e5ea"/>`).join('')}
      <path class="s-peak" d="${line('cpuPeak')}" fill="none" stroke="#5e5ce6" stroke-width="1.25" stroke-dasharray="4 3"/>
      <path class="s-avg" d="${line('cpu')}" fill="none" stroke="#0a84ff" stroke-width="2.25" stroke-linejoin="round"/>`;
    if (!animate || !motion) return;
    gsap.from(table.querySelectorAll('tbody tr'), { opacity: 0, x: -10, stagger: 0.05, duration: 0.4, ease: 'power2.out' });
    gsap.from(table.querySelectorAll('td.warn'), { backgroundColor: 'rgba(255,149,0,.55)', duration: 1.2, delay: 0.6, ease: 'power2.out' });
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
