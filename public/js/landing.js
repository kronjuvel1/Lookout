// Landing page motion: a sonar watching the IBM i.
//   Hero      two canvases. The sea: bathymetric depth contours that ripple like water where the pointer
//             moves, with real IBM i names (subsystems, queues, jobs, message IDs) drifting along them.
//             The sweep: a sonar beam that turns once every few seconds, pings when it passes north, lights
//             the contact (a job stuck on a message), and changes the "Know the moment…" line as it passes it.
//   Ring      the capabilities as nodes on a sonar perimeter. Day: the day's CPU round a 24-hour dial.
//             Both step with the scroll on wide screens and can be clicked; a click pins the choice until
//             "Follow scroll" is pressed or the section is scrolled past.
//   Features  six checks linked like contacts on a plot. How it works: a reading pinging one way.
// Without GSAP, or with reduced motion, nothing scrubs with the scroll: every section reads in full and
// the ring and dial change only when clicked. The sonar keeps turning, slowly, as ambient light.
import { pct, n0 } from './util.js';
import { demoSamples, intervals, periodRange, MIN, HOUR, DAY } from './report/series.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gsap = window.gsap;
const motion = Boolean(!reduce && gsap && window.ScrollTrigger);
if (motion) gsap.registerPlugin(window.ScrollTrigger, window.SplitText, window.DrawSVGPlugin);
const ST = window.ScrollTrigger;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const wide = () => matchMedia('(min-width: 1041px)').matches;
const TAU = Math.PI * 2;

const top = $('#top');
addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 8), { passive: true });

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
    .fromTo('#hero-title .title-ink', { '--fill': '0%', y: 18 }, { '--fill': '100%', y: 0, duration: 1.1, ease: 'expo.out' }, '-=0.3')
    .fromTo('#hero-title .tittle', { scale: 0 }, { scale: 1, duration: 0.5, ease: 'back.out(3)', clearProps: 'transform' }, '-=0.35')
    .add(() => $('#hero').classList.add('live'))
    .from(['.hero .rotator', '.hero .ctas'], { y: 14, opacity: 0, filter: 'blur(6px)', stagger: 0.06, duration: 0.6, clearProps: 'filter' }, '-=0.5');
  const bar = document.createElement('div');
  bar.className = 'progress';
  document.body.append(bar);
  gsap.to(bar, { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.3 } });
}

// ---------- scroll + click stepping, shared by the ring and the dial ----------
// On wide screens with motion, the section is tall and its content held in place; the step follows the
// scroll. A click on a step pins it ("manual selection") until Follow scroll is pressed or the section is
// scrolled right past. Without scrubbing, steps change only when clicked.
// `pin: false` keeps a section in normal flow: its steps change only on click or arrow keys.
function stepper(section, count, show, { pin = true, per = '25vh' } = {}) {
  const follow = $('.follow', section) || { hidden: true, addEventListener() {} };
  let manual = false, scrollStep = 0, cur = -1, trigger = null;
  const set = (i, how) => { if (i === cur) return; cur = i; show(i, how); };
  const release = () => { manual = false; follow.hidden = true; if (trigger) set(scrollStep, 'scroll'); };
  follow.addEventListener('click', release);
  const scrub = () => {
    trigger?.kill(); trigger = null;
    const on = pin && motion && wide();
    section.classList.toggle('pinned', on);
    section.style.setProperty('--steps', count);
    section.style.setProperty('--per', per);
    if (!on) return;
    trigger = ST.create({
      trigger: section, start: 'top top', end: 'bottom bottom',
      onUpdate(s) { scrollStep = Math.min(count - 1, Math.floor(s.progress * count)); if (!manual) set(scrollStep, 'scroll'); },
      onLeave: release, onLeaveBack: release,
    });
  };
  scrub();
  if (motion) matchMedia('(min-width: 1041px)').addEventListener('change', () => { scrub(); ST.refresh(); });
  set(0, 'init');
  return {
    pick(i) { if (trigger) { manual = true; follow.hidden = false; } set(i, 'click'); },
    get cur() { return cur; },
  };
}

// Turns an SVG group to an angle by the shortest way round.
function turn(el, deg, how) {
  const from = +(el.dataset.deg || 0);
  let to = deg;
  while (to - from > 180) to -= 360;
  while (to - from < -180) to += 360;
  el.dataset.deg = to;
  if (motion && how !== 'init') gsap.to(el, { rotation: to, svgOrigin: '0 0', duration: how === 'scroll' ? 0.6 : 0.8, ease: 'power3.inOut', overwrite: true });
  else if (gsap) gsap.set(el, { rotation: to, svgOrigin: '0 0' });
  else el.setAttribute('transform', `rotate(${to})`);
}

// ---------- capabilities: the sonar perimeter ----------
{
  const section = $('#capabilities'), ring = $('#ring'), arc = $('#ring-arc');
  const tabs = $$('.node', ring), panels = $$('.cap-panel', section);
  $('#cap-stage').classList.add('js-caps');
  tabs.forEach((t) => t.setAttribute('aria-selected', 'false'));
  const show = (i, how) => {
    tabs.forEach((t, k) => { t.setAttribute('aria-selected', k === i); t.tabIndex = k === i ? 0 : -1; });
    const prev = panels.find((p) => p.classList.contains('on'));
    panels.forEach((p, k) => p.classList.toggle('on', k === i));
    turn(arc, i * 45, how);
    if (motion && how !== 'init') {
      if (prev && prev !== panels[i]) gsap.fromTo(prev, { opacity: 1 }, { opacity: 0, filter: 'blur(8px)', duration: 0.25, ease: 'power2.in', clearProps: 'filter,opacity' });
      gsap.fromTo(panels[i], { opacity: 0, filter: 'blur(10px)', y: 8 }, { opacity: 1, filter: 'blur(0px)', y: 0, duration: 0.5, delay: 0.08, ease: 'power3.out', clearProps: 'filter' });
      // Grow the radius, not a scale: a scaled SVG circle can take its origin from the wrong box and drift off-centre.
      gsap.fromTo('.ping', { attr: { r: 36 }, opacity: 0.8 }, { attr: { r: 180 }, opacity: 0, duration: 1.2, stagger: 0.25, ease: 'power2.out', overwrite: true });
    }
  };
  // The ring reads like tabs: the page scrolls on past it, and a click or the arrow keys change the card.
  // On the way in, the beam sweeps once round to System health so it is clear the ring does something.
  const step = stepper(section, tabs.length, show, { pin: false });
  if (motion) ST.create({ trigger: ring, start: 'top 75%', once: true, onEnter: () => {
    if (step.cur !== 0) return;
    gsap.fromTo(arc, { rotation: -360 }, { rotation: 0, svgOrigin: '0 0', duration: 1.4, ease: 'power3.inOut' });
    gsap.fromTo('.ping', { attr: { r: 36 }, opacity: 0.8 }, { attr: { r: 180 }, opacity: 0, duration: 1.2, delay: 1.2, stagger: 0.25, ease: 'power2.out' });
  } });
  tabs.forEach((t, k) => {
    t.addEventListener('click', () => step.pick(k));
    t.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const n = (step.cur + d + tabs.length) % tabs.length;
      step.pick(n); tabs[n].focus();
    });
  });
}

// ---------- a day on PROD01, round the dial ----------
const fmtTime = (t) => new Date(t).toLocaleTimeString([], { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
function dayData() {
  // Yesterday, or the latest day in the past week when a job stopped on a message.
  const yesterday = periodRange('yesterday', { tz: TZ });
  let pick = null;
  for (let back = 0; back < 7 && !pick; back++) {
    const from = yesterday.from - back * DAY, to = yesterday.to - back * DAY;
    const rows = intervals(demoSamples(from, to, { stepMs: 5 * MIN, tz: TZ }), { from, to, stepMs: 15 * MIN, tz: TZ });
    if (rows.some((r) => r.msgw > 0) || back === 6) pick = { from, to, rows };
  }
  const wk = intervals(demoSamples(pick.to - 7 * DAY, pick.to, { stepMs: HOUR, tz: TZ }), { from: pick.to - 7 * DAY, to: pick.to, stepMs: 6 * HOUR, tz: TZ }).filter((r) => r.asp != null);
  const n = wk.length, xs = wk.map((r) => (r.t - wk[0].t) / DAY), ys = wk.map((r) => r.asp);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  pick.slope = xs.reduce((a, x, k) => a + (x - mx) * (ys[k] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1);
  return pick;
}

{
  const section = $('#day'), svg = $('#dial-svg'), evBox = $('#dial-events');
  const { from, to, rows, slope } = dayData();
  const have = rows.filter((r) => r.cpu != null);
  const peak = have.reduce((b, r) => (r.cpuPeak > b.cpuPeak ? r : b), have[0]);
  const inc = rows.findIndex((r) => r.msgw > 0);
  let incEnd = inc;
  while (incEnd >= 0 && incEnd < rows.length - 1 && rows[incEnd + 1].msgw > 0) incEnd++;
  const lastRow = have.at(-1), aspNow = lastRow.asp;
  const to90 = slope > 0 ? (90 - aspNow) / slope : Infinity;
  const to90Text = !Number.isFinite(to90) ? 'is holding steady' : to90 > 60 ? `passes 90% in about ${Math.round(to90 / 30)} months` : `passes 90% in about ${Math.round(to90)} days`;
  const dateText = new Date(from).toLocaleDateString([], { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' });
  const readings = have.reduce((x, r) => x + r.n, 0);
  $('#day-date').textContent = dateText;
  $('#day-readings').textContent = n0(readings);
  $('#day-s0').textContent = `On ${dateText}, that was ${n0(readings)} readings.`;
  $('#day-s1').innerHTML = `CPU climbs to <b>${pct(peak.cpuPeak)}</b> at ${fmtTime(peak.t)} while the overnight jobs run`;
  $('#day-s2').innerHTML = inc >= 0 ? `At <b>${fmtTime(rows[inc].t)}</b>, a batch job stopped on a message for about ${(incEnd - inc + 1) * 15} minutes` : 'Some days, a batch job waits on QSYSOPR';
  $('#day-s3').innerHTML = `The system ASP ended the day at <b>${aspNow.toFixed(2)}%</b>, growing about ${Math.abs(slope).toFixed(2)} points a day; at that rate it ${to90Text}`;

  // The dial: 00:00 at the top, clockwise. CPU is drawn outward from the inner ring.
  const r0 = 120, r1 = 250, ang = (tm) => ((tm - from) / (to - from)) * 360;
  const xy = (deg, r) => [Math.sin((deg * Math.PI) / 180) * r, -Math.cos((deg * Math.PI) / 180) * r];
  const trace = have.map((r, k) => { const [x, y] = xy(ang(r.t + 7.5 * MIN), r0 + ((r1 - r0) * r.cpu) / 100); return `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; }).join('') + 'Z';
  const ticks = Array.from({ length: 24 }, (_, h) => { const d = h * 15, [x1, y1] = xy(d, 266), [x2, y2] = xy(d, h % 6 ? 272 : 280); return `<line class="tick${h % 6 ? '' : ' major'}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; }).join('');
  // 00:00 is not drawn here: the first moment's button at the top already says it.
  const hours = [6, 12, 18].map((h) => { const [x, y] = xy(h * 15, 296); return `<text class="hour" x="${x}" y="${y + 4}" text-anchor="middle">${String(h).padStart(2, '0')}:00</text>`; }).join('');
  const [, limY] = [0, r0 + (r1 - r0) * 0.85];
  svg.innerHTML = `<circle class="base" r="${r0}"/><circle class="base" r="${r1}"/><circle class="base" r="266"/>
    <circle class="limit" r="${limY}"/>${ticks}${hours}
    <path class="trace" d="${trace}"/>
    <g id="dial-hand"><path class="hand-arc" d="M0 0 L-38 -262 A265 265 0 0 1 38 -262 Z"/><line class="hand" y2="-266"/></g>`;

  // The moments on the dial: one button each, at its time.
  const moments = [
    { t: from, label: '00:00', name: 'Every reading' },
    { t: peak.t, label: hhmm(peak.t), name: 'Nightly batch peak' },
    { t: inc >= 0 ? rows[inc].t : from + 14.75 * HOUR, label: inc >= 0 ? hhmm(rows[inc].t) : '14:45', name: 'Job in MSGW', crit: true },
    { t: lastRow.t, label: hhmm(lastRow.t), name: 'Storage at end of day' },
    { t: to - 1, label: '24:00', name: 'The whole day in Excel', full: true },
  ];
  evBox.innerHTML = moments.map((m, k) => {
    // The whole day has no single time on the dial: its button sits in the middle, under the readout.
    if (k === 4) return `<button class="ev whole" type="button" role="tab" aria-selected="false" aria-label="The whole day, in Excel" style="left:50%;top:66%"><i></i><em>Whole day</em></button>`;
    // On a phone the buttons ride just inside the tick ring, so they and their times stay clear of it.
    const d = k === 0 ? 6 : k === 3 ? Math.min(ang(m.t), 352) : ang(m.t), [x, y] = xy(d, matchMedia('(max-width: 760px)').matches ? r1 - 4 : r1 + 16);
    const left = 50 + (x / 600) * 100, topP = 50 + (y / 600) * 100;
    const side = Math.sin((d * Math.PI) / 180) >= 0 ? 'left: calc(100% + 2px)' : 'right: calc(100% + 2px)';
    return `<button class="ev${m.crit ? ' crit' : ''}" type="button" role="tab" aria-selected="false" aria-label="${m.label}, ${m.name}" style="left:${left}%;top:${topP}%"><i></i><em style="${side}">${m.label}</em></button>`;
  }).join('');
  const evs = $$('.ev', evBox), steps = $$('.day-step', section), hand = $('#dial-hand'), clock = $('#dial-time');
  $('#day-stage').classList.add('js-day');

  let shown = 0;
  const show = (i, how) => {
    evs.forEach((b, k) => { b.setAttribute('aria-selected', k === i); b.tabIndex = k === i ? 0 : -1; });
    const prev = steps.find((s) => s.classList.contains('on'));
    steps.forEach((s, k) => s.classList.toggle('on', k === i));
    const deg = i === 4 ? 360 : ang(moments[i].t);
    turn(hand, deg, how);
    // The readout counts to the moment's time.
    const target = i === 4 ? 24 * 60 : Math.round(((moments[i].t - from) / MIN));
    const set = (v) => { clock.textContent = `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(Math.round(v % 60)).padStart(2, '0')}`; };
    if (motion && how !== 'init') { const o = { v: shown }; gsap.to(o, { v: target, duration: 0.8, ease: 'power3.inOut', onUpdate: () => set(o.v) }); } else set(target);
    shown = target;
    if (motion && how !== 'init') {
      if (prev && prev !== steps[i]) gsap.fromTo(prev, { opacity: 1 }, { opacity: 0, duration: 0.2, clearProps: 'opacity' });
      gsap.fromTo(steps[i], { opacity: 0, y: 10, filter: 'blur(8px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.5, delay: 0.06, ease: 'power3.out', clearProps: 'filter' });
    }
  };
  // A short hold: a quarter screen of scroll per moment, with a counter so it is clear how far there is to go.
  const step = stepper(section, moments.length, (i, how) => { show(i, how); const c = $('#day-count'); if (c) { c.textContent = `${i + 1} of ${moments.length}`; c.parentElement.style.setProperty('--p', (i + 1) / moments.length); } }, { per: '25vh' });
  evs.forEach((b, k) => {
    b.addEventListener('click', () => step.pick(k));
    b.addEventListener('keydown', (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const n = (step.cur + d + evs.length) % evs.length;
      step.pick(n); evs[n].focus();
    });
  });
  if (motion) ST.create({ trigger: svg, start: 'top 80%', once: true, onEnter: () => gsap.from($('.trace', svg), { drawSVG: 0, duration: 2.2, ease: 'power2.inOut' }) });
}

// ---------- features: links between the six checks ----------
{
  const net = $('#net'), svg = $('#net-svg'), pts = $$('.pt', net);
  const draw = () => {
    if (!wide()) { svg.innerHTML = ''; return; }
    const box = { width: net.clientWidth, height: net.clientHeight };
    // Layout positions, not screen boxes: the cards may still be mid-animation when this runs.
    const at = (el) => { let x = 0, y = 0; for (let e = el; e && e !== net; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return { x, y, w: el.offsetWidth, h: el.offsetHeight }; };
    const c = pts.map((p) => { const i = at($('i', p)); return [i.x + i.w / 2, i.y + i.h / 2]; });
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    const links = [];
    pts.forEach((p, a) => (p.dataset.links || '').split(' ').filter(Boolean).forEach((l) => { const [b, how] = l.split(':'); links.push([a, +b, how || 'v']); }));
    // Links run as right angles from dot to dot, down the clear side of each dot and along the open row to the
    // next one, so a line never crosses a heading or ends in the middle of nowhere. 'u' goes over the top.
    const route = ([ax, ay], [bx, by], how) => {
      const r = 12, f = (n) => n.toFixed(1);
      if (how === 'u') {
        const top = Math.max(6, Math.min(ay, by) - 30), dx = Math.sign(bx - ax) * r;
        return `M${f(ax)},${f(ay)} L${f(ax)},${f(top + r)} Q${f(ax)},${f(top)} ${f(ax + dx)},${f(top)} L${f(bx - dx)},${f(top)} Q${f(bx)},${f(top)} ${f(bx)},${f(top + r)} L${f(bx)},${f(by)}`;
      }
      const dy = Math.sign(by - ay) * r, dx = Math.sign(bx - ax) * r;
      return `M${f(ax)},${f(ay)} L${f(ax)},${f(by - dy)} Q${f(ax)},${f(by)} ${f(ax + dx)},${f(by)} L${f(bx)},${f(by)}`;
    };
    // Links run behind the words: a mask cuts them out wherever a heading, text or snippet sits.
    const holes = pts.flatMap((p) => $$('h3, p, pre', p)).map((el) => { const r = at(el); return `<rect x="${r.x - 8}" y="${r.y - 6}" width="${r.w + 16}" height="${r.h + 12}" rx="4" fill="#000"/>`; }).join('');
    svg.innerHTML = `<defs><mask id="net-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${box.width}" height="${box.height}"><rect width="${box.width}" height="${box.height}" fill="#fff"/>${holes}</mask></defs>
      <g mask="url(#net-mask)">${links.map(([a, b, how]) => `<path class="link" data-a="${a}" data-b="${b}" d="${route(c[a], c[b], how)}"/>`).join('')}${motion ? '<circle class="blip" r="3"/>' : ''}</g>`;
    if (motion) {
      gsap.from($$('.link', svg), { drawSVG: 0, duration: 1.2, stagger: 0.15, ease: 'power2.inOut', scrollTrigger: { trigger: net, start: 'top 75%' } });
      // A blip travels the links in turn.
      const blip = $('.blip', svg), order = $$('.link', svg);
      const tl = gsap.timeline({ repeat: -1, delay: 1 });
      order.forEach((l) => {
        const len = l.getTotalLength(), o = { d: 0 };
        tl.to(o, { d: len, duration: Math.max(0.6, len / 260), ease: 'none', onUpdate: () => { const p = l.getPointAtLength(o.d); blip.setAttribute('cx', p.x); blip.setAttribute('cy', p.y); } });
      });
    }
  };
  pts.forEach((p, k) => {
    p.addEventListener('pointerenter', () => $$('.link', svg).forEach((l) => l.classList.toggle('hot', +l.dataset.a === k || +l.dataset.b === k)));
    p.addEventListener('pointerleave', () => $$('.link', svg).forEach((l) => l.classList.remove('hot')));
  });
  let tid = 0;
  new ResizeObserver(() => { clearTimeout(tid); tid = setTimeout(draw, 120); }).observe(net);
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
  const stat = days.map((d) => {
    const xs = d.map((r) => r.cpu), sum = xs.reduce((a, b) => a + b, 0);
    return { t: d[0].t, avg: sum / xs.length, wavg: xs.reduce((a, b) => a + b * b, 0) / sum, peak: Math.max(...d.map((r) => r.cpuPeak)) };
  });
  const mean = (k) => stat.reduce((a, s) => a + s[k], 0) / stat.length;
  const label = (t) => new Date(t).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
  $('#sheet-table').innerHTML = `<thead><tr><th>Date</th><th>Average</th><th>Wavg</th><th>Peak</th></tr></thead><tbody>
    ${stat.map((s) => `<tr><td>${label(s.t)}</td><td>${s.avg.toFixed(1)}</td><td>${s.wavg.toFixed(1)}</td><td class="${s.peak >= 85 ? 'warn' : ''}">${s.peak.toFixed(1)}</td></tr>`).join('')}
    <tr class="foot"><td>Daily average</td><td>${mean('avg').toFixed(1)}</td><td>${(stat.reduce((a, s) => a + s.wavg * s.wavg, 0) / stat.reduce((a, s) => a + s.wavg, 0)).toFixed(1)}</td><td>${mean('peak').toFixed(1)}</td></tr></tbody>`;
  const svg = $('#sheet-svg'), bw = 560 / stat.length;
  svg.innerHTML = [0, 50, 100].map((v) => `<line x1="0" x2="560" y1="${140 - v * 1.3}" y2="${140 - v * 1.3}" stroke="rgb(150 200 220 / .08)"/>`).join('')
    + stat.map((s, k) => `<rect class="bar" x="${k * bw + bw * 0.18}" y="${140 - s.avg * 1.3}" width="${bw * 0.28}" height="${s.avg * 1.3}" fill="#2f7bff"/><rect class="bar" x="${k * bw + bw * 0.5}" y="${140 - s.peak * 1.3}" width="${bw * 0.28}" height="${s.peak * 1.3}" fill="${s.peak >= 85 ? '#f5a524' : '#22d3ee'}" fill-opacity=".75"/>`).join('');
  if (motion) {
    const tl = gsap.timeline({ scrollTrigger: { trigger: '#sheet', start: 'top 80%' } });
    tl.from('#sheet', { opacity: 0, y: 30, filter: 'blur(10px)', duration: 0.9, ease: 'power3.out', clearProps: 'filter' })
      .from('#sheet-table tbody tr', { opacity: 0, x: -10, stagger: 0.05, duration: 0.35, ease: 'power2.out' }, '-=0.4')
      .from('#sheet-svg .bar', { scaleY: 0, transformOrigin: '50% 100%', stagger: 0.04, duration: 0.5, ease: 'power3.out' }, '-=0.2')
      .from('#sheet-table td.warn', { backgroundColor: 'rgba(245,165,36,.6)', duration: 1.2, ease: 'power2.out' }, '-=0.3');
    // The sheet drifts a little with the scroll, like something adrift.
    gsap.to('#sheet', { y: -30, rotationY: -6, ease: 'none', scrollTrigger: { trigger: '#reports', start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
  }
}

// ---------- how it works: a reading pings one way ----------
{
  const path = $('#flow-path'), ping = $('.flow-ping'), lit = $('.flow-lit');
  const len = path.getTotalLength();
  const put = (d) => { const p = path.getPointAtLength(d); ping.setAttribute('cx', p.x); ping.setAttribute('cy', p.y); };
  put(len);
  if (motion) {
    lit.style.strokeDasharray = `${len * 0.22} ${len}`;
    const o = { d: 0 };
    const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.6, paused: true });
    tl.fromTo(o, { d: 0 }, { d: len, duration: 3.2, ease: 'power1.inOut', onUpdate: () => { put(o.d); lit.style.strokeDashoffset = `${-(o.d - len * 0.22)}`; } })
      .to(ping, { opacity: 0, duration: 0.3 }).set(ping, { opacity: 1 });
    ST.create({ trigger: '#flow', start: 'top 85%', end: 'bottom 10%', onToggle: (s) => (s.isActive ? tl.play() : tl.pause()) });
  } else {
    lit.style.strokeDasharray = 'none';
  }
}

// ---------- closing ----------
{
  const closing = $('#closing');
  new IntersectionObserver(([e]) => closing.classList.toggle('live', e.isIntersecting)).observe(closing);
}

// ---------- the current section, marked in the nav ----------
{
  const links = $$('.top nav a[href^="#"]');
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`));
  }, { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const t = $(a.getAttribute('href')); if (t) io.observe(t); });
}

// ---------- headings and copy rising into view ----------
if (motion) {
  for (const head of $$('.head, .reports-copy')) {
    const h2 = $('h2', head);
    const words = window.SplitText.create(h2, { type: 'words', wordsClass: 'w' });
    gsap.from(words.words, { y: 18, opacity: 0, filter: 'blur(10px)', stagger: 0.04, duration: 0.8, ease: 'power3.out', clearProps: 'filter', scrollTrigger: { trigger: head, start: 'top 85%' } });
    gsap.from($$(':scope > p, :scope > .ticks, :scope > .btn', head), { y: 16, opacity: 0, duration: 0.7, delay: 0.2, stagger: 0.06, ease: 'power3.out', scrollTrigger: { trigger: head, start: 'top 85%' } });
  }
  gsap.from('.pt', { y: 20, opacity: 0, stagger: 0.08, duration: 0.7, ease: 'power3.out', scrollTrigger: { trigger: '#net', start: 'top 80%' } });
  gsap.from('.flow-nodes li', { y: 20, opacity: 0, stagger: 0.1, duration: 0.7, ease: 'power3.out', scrollTrigger: { trigger: '#flow', start: 'top 85%' } });
  gsap.from(['.closing .eye', '.closing h2', '.closing p', '.closing .ctas'], { y: 20, opacity: 0, stagger: 0.08, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: '.closing', start: 'top 75%' } });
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
