// Landing page motion: a sonar watching the IBM i.
//   Hero      two canvases. The sea: bathymetric depth contours that ripple like water where the pointer
//             moves, with real IBM i names (subsystems, queues, jobs, message IDs) drifting along them.
//             The sweep: a sonar beam that turns once every few seconds, lights the contact and changes the
//             "Know the moment…" line as it passes it.
//   Below     plain sections that read in full without JavaScript. The script fills in the history strip
//             and the report sheet from the same demo data the dashboard uses, and lets each block rise into
//             view once. Nothing holds or follows the scroll.
import { pct, n0 } from './util.js';
import { THRESHOLDS, ALERT_LIMITS } from './thresholds.js';
import { demoSamples, intervals, periodRange, MIN, HOUR, DAY } from './report/series.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gsap = window.gsap;
const motion = Boolean(!reduce && gsap && window.ScrollTrigger);
if (motion) gsap.registerPlugin(window.ScrollTrigger);
const ST = window.ScrollTrigger;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const TAU = Math.PI * 2;

const top = $('#top');
addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 8), { passive: true });
// The menu shows the wordmark only once the hero's logo has gone up under the menu.
const heroMark = $('#hero-mark');
if (heroMark && 'IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => top.classList.toggle('brand-on', !e.isIntersecting && e.boundingClientRect.top < 64),
    { rootMargin: '-64px 0px 0px 0px' }).observe(heroMark);
} else top.classList.add('brand-on');

// ---------- hero: the sea and the sweep ----------
// Real names only, so any one of them holds up when read closely.
const NAMES = ['QBATCH', 'QINTER', 'QSYSWRK', 'QUSRWRK', 'QSPL', 'QCTL', 'QZDASOINIT', 'QSYSOPR', 'CPA5305', 'CPF0001',
  'CPI0953', 'CPF1124', '418539/BATCHUSR/INVSYNC', '418529/FINOPS/NIGHTLYGL', 'ORDERSJQ', 'MSGW', 'QPGMR', 'QUSER'];
// Each line under the title comes with the contact the sonar shows for it, so the two always agree.
// Names, IDs and numbers match the dashboard's demo data.
const PHRASES = [
  ['a job stops on a message.', 'CONTACT · CPA5305', 'INVSYNC · MSGW 23 MIN', 'crit'],
  ['the system ASP starts to fill.', 'CONTACT · ASP 1', '80.6% USED · OVER 80%', 'warn'],
  ['an operator needs to reply.', 'CONTACT · CPA3394', 'QPRTJOB · REPLY H I G C', 'crit'],
  ['the nightly batch runs long.', 'CONTACT · NIGHTLYGL', 'FINOPS · QBATCH · LCKW', 'warn'],
  ['a subsystem goes down.', 'CONTACT · QCMN', 'SUBSYSTEM · INACTIVE', 'warn'],
];

function sonar() {
  const hero = $('#hero'), sea = $('#sea'), sw = $('#sweep'), contact = $('#contact');
  const cs = sea.getContext('2d'), cw = sw.getContext('2d');
  if (!cs || !cw) return;
  const css = getComputedStyle(document.documentElement);
  const mono = css.getPropertyValue('--mono').trim() || 'monospace';
  let W = 0, H = 0, dpr = 1, cx = 0, cy = 0, R = 0, raf = 0, visible = true, last = performance.now(), t = 0;
  const SPEED = reduce ? 0.35 : 1;
  const PERIOD = 7000; // ms per turn of the sweep
  const ripples = []; // { x, y, t }: where the pointer disturbed the water
  let lastRipple = 0;
  const CONTOURS = 12;
  // Each label rides one contour at its own pace, a fraction of the way round.
  const labels = Array.from({ length: 9 }, (_, k) => ({ c: 2 + k, s: (k * 0.37) % 1, v: (0.006 + (k % 3) * 0.002) * (k % 2 ? 1 : -1), text: NAMES[(k * 5) % NAMES.length] }));
  let contactAt = { x: 0, y: 0 }, rotAngle = null, lastAngle = 0, lit = 0, keepOut = [];

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = hero.clientWidth; H = hero.clientHeight;
    for (const c of [sea, sw]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    cs.setTransform(dpr, 0, 0, dpr, 0, 0); cw.setTransform(dpr, 0, 0, dpr, 0, 0);
    const narrow = W < 760;
    cx = narrow ? W * 0.78 : W * 0.70; cy = narrow ? H * 0.30 : H * 0.52;
    R = Math.min(narrow ? W * 0.75 : W * 0.36, H * 0.62);
    // The contact sits on the fourth contour, down and to the right of the centre.
    contactAt = point(4, 0.12 * TAU, 0);
    contact.style.left = `${contactAt.x}px`; contact.style.top = `${contactAt.y}px`;
    // The bearing from the centre to the line under the title, so the sweep can change it as it passes.
    const box = $('#rot-box').getBoundingClientRect(), h = hero.getBoundingClientRect();
    rotAngle = Math.atan2(box.top + box.height / 2 - h.top - cy, box.left + box.width * 0.35 - h.left - cx);
    // Where the names may not go: the words, the readouts, the contact, and a band under the menu.
    keepOut = [...$$('.hero-copy > *', hero), $('.corner', hero), contact].map((el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left - h.left - 14, t: r.top - h.top - 12, r: r.right - h.left + 14, b: r.bottom - h.top + 12 };
    });
    keepOut.push({ l: -1e4, t: -1e4, r: 1e4, b: 120 });
    if (!raf) draw();
  }

  // A depth contour: a closed, wavy ring, slowly breathing, pushed by the ripples like water.
  function point(k, a, time) {
    const r = R * (0.1 + k * 0.085);
    const wob = 1 + 0.12 * Math.sin(3 * a + k * 0.9 + time * 0.00012) + 0.06 * Math.sin(5 * a - k * 1.3 - time * 0.0001) + 0.03 * Math.sin(9 * a + k);
    let x = cx + r * 1.3 * wob * Math.cos(a), y = cy + r * 0.86 * wob * Math.sin(a);
    for (const p of ripples) {
      const age = (time - p.t) / 1000, front = age * 260, dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy) || 1;
      const off = d - front;
      if (off > 60 || off < -220) continue;
      const amp = 9 * Math.exp(-age * 1.1) * Math.exp(-(off * off) / 5000) * Math.sin(off * 0.09);
      x += (dx / d) * amp; y += (dy / d) * amp;
    }
    return { x, y };
  }

  function drawSea(time) {
    cs.clearRect(0, 0, W, H);
    const STEPS = 180;
    const paths = [];
    for (let k = 0; k < CONTOURS; k++) {
      const pts = [];
      for (let i = 0; i <= STEPS; i++) pts.push(point(k, (i / STEPS) * TAU, time));
      paths.push(pts);
      cs.beginPath();
      pts.forEach((p, i) => (i ? cs.lineTo(p.x, p.y) : cs.moveTo(p.x, p.y)));
      cs.strokeStyle = `rgba(47, 123, 255, ${Math.max(0.07, 0.42 - k * 0.03).toFixed(3)})`;
      cs.lineWidth = 1;
      cs.stroke();
    }
    // Names drifting along their contours, kept upright, never two on one line.
    cs.font = `500 10.5px ${mono}`;
    cs.textBaseline = 'middle';
    for (const l of labels) {
      const pts = paths[l.c];
      if (!pts) continue;
      const n = pts.length - 1;
      // Arc length table along this contour.
      const acc = [0];
      for (let i = 1; i <= n; i++) acc.push(acc[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      const total = acc[n], start = (((l.s % 1) + 1) % 1) * total;
      const at = (d) => {
        d = ((d % total) + total) % total;
        let i = 1; while (i < n && acc[i] < d) i++;
        const f = (d - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f, a: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x) };
      };
      // One straight word laid along the contour's tangent: drawn letter by letter on a bend it smears.
      const len = cs.measureText(l.text).width;
      const a0 = at(start), mid = at(start + len / 2), a1 = at(start + len);
      const ang = Math.atan2(a1.y - a0.y, a1.x - a0.x), flip = Math.cos(ang) < 0;
      if ([a0, mid, a1].some((p) => keepOut.some((k) => p.x > k.l && p.x < k.r && p.y > k.t && p.y < k.b))) continue;
      cs.fillStyle = 'rgba(166, 200, 255, 0.5)';
      cs.save(); cs.translate(mid.x, mid.y); cs.rotate(flip ? ang + Math.PI : ang); cs.textAlign = 'center'; cs.fillText(l.text, 0, -6); cs.restore();
    }
  }

  function drawSweep(time) {
    cw.clearRect(0, 0, W, H);
    const ang = ((time / PERIOD) * TAU) % TAU - Math.PI / 2; // starts pointing north
    const reach = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy));
    // The trailing glow: a fan of thin slices that fades behind the beam.
    const TRAIL = 0.7, SL = 28;
    for (let i = 0; i < SL; i++) {
      const a0 = ang - (TRAIL * (i + 1)) / SL, a1 = ang - (TRAIL * i) / SL;
      cw.beginPath(); cw.moveTo(cx, cy); cw.arc(cx, cy, reach, a0, a1); cw.closePath();
      cw.fillStyle = `rgba(34, 211, 238, ${(0.11 * (1 - i / SL) ** 2).toFixed(4)})`;
      cw.fill();
    }
    cw.beginPath(); cw.moveTo(cx, cy); cw.lineTo(cx + Math.cos(ang) * reach, cy + Math.sin(ang) * reach);
    cw.strokeStyle = 'rgba(34, 211, 238, 0.75)'; cw.lineWidth = 1.25; cw.stroke();
    // Ping rings, sent each time the beam passes north.
    const phase = (time % PERIOD) / PERIOD;
    for (const k of [0, 0.5]) {
      const p = (phase + k) % 1;
      cw.beginPath(); cw.arc(cx, cy, R * 1.1 * p, 0, TAU);
      cw.strokeStyle = `rgba(34, 211, 238, ${(0.4 * (1 - p)).toFixed(3)})`; cw.lineWidth = 1.2; cw.stroke();
    }
    cw.beginPath(); cw.arc(cx, cy, 4, 0, TAU); cw.fillStyle = '#22d3ee'; cw.fill();
    // What the beam passed since the last frame: the contact, then the line under the title.
    const passed = (target) => {
      const norm = (x) => ((x % TAU) + TAU) % TAU;
      const from = norm(lastAngle), to = norm(ang), tg = norm(target);
      return from <= to ? tg > from && tg <= to : tg > from || tg <= to;
    };
    const ca = Math.atan2(contactAt.y - cy, contactAt.x - cx);
    if (passed(ca)) { contact.classList.add('on'); lit = time; }
    if (time - lit > PERIOD * 0.8) contact.classList.remove('on');
    if (rotAngle != null && passed(rotAngle)) nextPhrase();
    lastAngle = ang;
  }

  function draw() {
    drawSea(t);
    drawSweep(t);
  }

  function loop(now) {
    t += Math.max(0, Math.min(64, now - last)) * SPEED; last = now;
    while (ripples.length && t - ripples[0].t > 2600) ripples.shift();
    draw();
    raf = visible && !document.hidden ? requestAnimationFrame(loop) : 0;
  }
  const start = () => { if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } };
  hero.addEventListener('pointermove', (e) => {
    if (t - lastRipple < 90) return;
    lastRipple = t;
    const r = hero.getBoundingClientRect();
    ripples.push({ x: e.clientX - r.left, y: e.clientY - r.top, t });
    if (ripples.length > 14) ripples.shift();
  }, { passive: true });
  new ResizeObserver(resize).observe(hero);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); }).observe(hero);
  document.addEventListener('visibilitychange', start);
  resize();
  start();
  if (motion) gsap.from([sea, sw], { opacity: 0, duration: 1.6, ease: 'power2.out' });
}

// The line under the title changes each time the sweep passes over it.
let phrase = 0, changing = false;
function nextPhrase() {
  const word = $('#rot-word');
  if (!word || changing) return;
  phrase = (phrase + 1) % PHRASES.length;
  const [text, title, detail, sev] = PHRASES[phrase];
  const contact = $('#contact');
  if (contact) { contact.querySelector('b').textContent = title; contact.querySelector('span').textContent = detail; contact.classList.toggle('warn', sev === 'warn'); }
  word.classList.add('lit');
  setTimeout(() => word.classList.remove('lit'), 900);
  if (!motion) { word.textContent = text; return; }
  changing = true;
  gsap.to(word, {
    opacity: 0, y: -8, filter: 'blur(6px)', duration: 0.22, ease: 'power2.in',
    onComplete() {
      word.textContent = text;
      gsap.fromTo(word, { opacity: 0, y: 8, filter: 'blur(6px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.45, ease: 'power3.out', onComplete: () => { changing = false; } });
    },
  });
}

sonar();
if (!motion) $('#hero').classList.add('live');
if (motion) {
  gsap.timeline({ defaults: { ease: 'power3.out' } })
    .from(['#hero-title', '.hero .rotator', '.hero .ctas'], { y: 14, opacity: 0, stagger: 0.07, duration: 0.6 })
    .add(() => $('#hero').classList.add('live'));
  const bar = document.createElement('div');
  bar.className = 'progress';
  document.body.append(bar);
  gsap.to(bar, { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.3 } });
}

const fmtTime = (t) => new Date(t).toLocaleTimeString([], { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
function dayData() {
  // Yesterday, or the latest day in the past week when a job stopped on a message.
  const yesterday = periodRange('yesterday', { tz: TZ });
  let pick = null;
  for (let back = 0; back < 7 && !pick; back++) {
    const from = yesterday.from - back * DAY, to = yesterday.to - back * DAY;
    const rows = intervals(demoSamples(from, to, { stepMs: 5 * MIN, tz: TZ }), { from, to, stepMs: 15 * MIN, tz: TZ });
    if (rows.some((r) => r.msgw > 0) || back === 6) pick = { from, to, rows, back };
  }
  const wk = intervals(demoSamples(pick.to - 7 * DAY, pick.to, { stepMs: HOUR, tz: TZ }), { from: pick.to - 7 * DAY, to: pick.to, stepMs: 6 * HOUR, tz: TZ }).filter((r) => r.asp != null);
  const n = wk.length, xs = wk.map((r) => (r.t - wk[0].t) / DAY), ys = wk.map((r) => r.asp);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  pick.slope = xs.reduce((a, x, k) => a + (x - mx) * (ys[k] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1);
  return pick;
}

// ---------- history: yesterday on PROD01, as a strip and a list ----------
// Everything here is past: the markers are drawn muted and the list says how each one ended, so it never
// reads as an alert that is firing now.
{
  const { from, to, rows, slope, back } = dayData();
  const have = rows.filter((r) => r.cpu != null);
  const peak = have.reduce((b, r) => (r.cpuPeak > b.cpuPeak ? r : b), have[0]);
  const inc = rows.findIndex((r) => r.msgw > 0);
  let incEnd = inc;
  while (incEnd >= 0 && incEnd < rows.length - 1 && rows[incEnd + 1].msgw > 0) incEnd++;
  const lastRow = have.at(-1), aspNow = lastRow.asp;
  const ASP_CRIT = THRESHOLDS.asp[1], CPU_LIMIT = ALERT_LIMITS.cpuPct;
  const to90 = slope > 0 ? (ASP_CRIT - aspNow) / slope : Infinity;
  const to90Text = !Number.isFinite(to90) ? 'holding steady' : to90 > 60 ? `forecast to cross ${ASP_CRIT}% in about ${Math.round(to90 / 30)} months` : `forecast to cross ${ASP_CRIT}% in about ${Math.round(to90)} days`;
  const readings = have.reduce((x, r) => x + r.n, 0);
  $('#day-date').textContent = new Date(from).toLocaleDateString([], { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' });
  // The heading names the day that is shown: yesterday, or the latest day of the week with an incident.
  if (back) $('#day-title').textContent = `Last ${new Date(from).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'long' })} on PROD01.`;

  // The chart: CPU per 15 minutes, the CPU alert line, and a thin rule at each moment.
  const X = (t) => ((t - from) / (to - from)) * 1000, Y = (v) => 190 - (v / 100) * 180;
  const line = have.map((r, k) => `${k ? 'L' : 'M'}${X(r.t).toFixed(1)},${Y(r.cpu).toFixed(1)}`).join('');
  const moments = [
    { t: peak.t, href: 'app#trends', go: 'See it in Trends', time: hhmm(peak.t), kind: 'info', tag: `${pct(peak.cpuPeak)} peak`, title: 'Nightly batch peak', text: 'CPU climbs while the overnight jobs run, then settles before the office opens.' },
    inc >= 0 && { t: rows[inc].t, href: 'app#incidents', go: 'Open Incidents', time: hhmm(rows[inc].t), kind: 'crit', tag: 'Resolved', title: 'A job stopped on a message', text: `A batch job waited on QSYSOPR for about ${(incEnd - inc + 1) * 15} minutes. The alert named the job and linked to it until someone replied.` },
    { t: lastRow.t, href: 'app#capacity', go: 'Open the forecast', time: hhmm(lastRow.t), kind: 'warn', tag: `ASP ${pct(aspNow)}`, title: 'Storage at the end of the day', text: `The system ASP, ${to90Text}.` },
    { t: to, href: 'app#reports', go: 'Export a report', time: '24:00', kind: 'info', tag: 'Excel', title: 'The day, in a report', text: `${n0(readings)} readings: a summary, then CPU, memory and disk sheets with their charts.` },
  ].filter(Boolean);
  const grid = [25, 50, 75].map((v) => `<line class="grid" x1="0" x2="1000" y1="${Y(v)}" y2="${Y(v)}"/>`).join('');
  $('#tl-chart').insertAdjacentHTML('beforeend', `${grid}<line class="limit" x1="0" x2="1000" y1="${Y(CPU_LIMIT)}" y2="${Y(CPU_LIMIT)}"/>
    <path class="area" d="${line}L${X(have.at(-1).t)},190L${X(have[0].t)},190Z"/><path class="trace" d="${line}"/>
    ${moments.filter((m) => m.t < to).map((m) => `<line class="mark ${m.kind}" x1="${X(m.t)}" x2="${X(m.t)}" y1="0" y2="190"/>`).join('')}`);
  $('#tl-marks').innerHTML = `<span class="limit-label" style="top:${(Y(CPU_LIMIT) / 200) * 100}%">alert at ${CPU_LIMIT}%</span>`
    + moments.filter((m) => m.t < to).map((m) => `<span class="pin ${m.kind}" style="left:${X(m.t) / 10}%">${m.time}</span>`).join('');
  // Each moment opens the dashboard view where it would be looked into.
  $('#events').innerHTML = moments.map((m) => `<li class="${m.kind}"><time>${m.time}</time><div><h3>${m.title}</h3><p>${m.text}</p><a class="more" href="${m.href}" data-enter>${m.go}</a></div><span class="tag ${m.kind}">${m.tag}</span></li>`).join('');
}

// ---------- reports: the summary sheet ----------
{
  const week = periodRange('7d', { tz: TZ });
  const range = { from: week.from - DAY, to: week.from + 6 * DAY };
  const rows = intervals(demoSamples(range.from, range.to, { stepMs: 5 * MIN, tz: TZ }), { ...range, stepMs: 15 * MIN, tz: TZ });
  const days = [];
  for (let k = 0; k < rows.length; k += 96) days.push(rows.slice(k, k + 96).filter((r) => r.cpu != null));
  const ymd = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
  $('#sheet-name').textContent = `lookout-for-i-PROD01-${ymd(range.from)}-to-${ymd(range.to - 1)}-15min.xlsx`;
  const stat = days.filter((d) => d.length).map((d) => {
    const xs = d.map((r) => r.cpu), sum = xs.reduce((a, b) => a + b, 0);
    return { t: d[0].t, avg: sum / xs.length, wavg: xs.reduce((a, b) => a + b * b, 0) / sum, peak: Math.max(...d.map((r) => r.cpuPeak)) };
  });
  const mean = (k) => stat.reduce((a, s) => a + s[k], 0) / stat.length;
  const label = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
  $('#sheet-table').insertAdjacentHTML('beforeend', `<thead><tr><th scope="col">Date</th><th scope="col">CPU average</th><th scope="col">Wavg</th><th scope="col">Peak</th></tr></thead><tbody>
    ${stat.map((s) => `<tr><th scope="row">${label(s.t)}</th><td>${s.avg.toFixed(1)}%</td><td>${s.wavg.toFixed(1)}%</td><td class="${s.peak >= ALERT_LIMITS.cpuPct ? 'warn' : ''}">${s.peak.toFixed(1)}%</td></tr>`).join('')}
    <tr class="foot"><th scope="row">Daily average</th><td>${mean('avg').toFixed(1)}%</td><td>${(stat.reduce((a, s) => a + s.wavg * s.wavg, 0) / stat.reduce((a, s) => a + s.wavg, 0)).toFixed(1)}%</td><td>${mean('peak').toFixed(1)}%</td></tr></tbody>`);
  const svg = $('#sheet-svg'), bw = 560 / stat.length;
  svg.innerHTML = [0, 50, 100].map((v) => `<line x1="0" x2="560" y1="${136 - v * 1.25}" y2="${136 - v * 1.25}" class="grid"/>`).join('')
    + stat.map((s, k) => `<rect x="${k * bw + bw * 0.2}" y="${136 - s.avg * 1.25}" width="${bw * 0.26}" height="${s.avg * 1.25}" class="avg"/><rect x="${k * bw + bw * 0.5}" y="${136 - s.peak * 1.25}" width="${bw * 0.26}" height="${s.peak * 1.25}" class="${s.peak >= 85 ? 'hot' : 'pk'}"/>`).join('');
}

// ---------- the current section, marked in the nav ----------
{
  const links = $$('.top nav a[href^="#"]');
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`));
  }, { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const t = $(a.getAttribute('href')); if (t) io.observe(t); });
}

// ---------- sections settle into view, once ----------
// One short rise per block, then everything holds still. Nothing is tied to the scroll position.
if (motion) {
  for (const el of $$('.head, .caps, .shot, .tl, .events, .reports-copy, .sheet, .pipe, .trust, .closing-box')) {
    gsap.from(el, { y: 18, opacity: 0, duration: 0.7, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
  }
}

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
