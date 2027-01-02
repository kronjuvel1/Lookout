// The dashboard in a real browser (Chromium, through Playwright): every page renders without a
// script error, served by the real server and as the static demo, and the main controls work.
// Run with npm run test:browser. Needs Chromium: npx playwright install chromium
// (or set CHROMIUM_PATH to an installed Chromium).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startServer } from '../helpers/server.js';
import { NAV, TAB_GROUPS } from '../../public/js/dashboard/state.js';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const PAGES = [...new Set([...NAV.flatMap(([, items]) => items.map(([k]) => k)), ...TAB_GROUPS.flatMap((g) => g.tabs.map(([k]) => k))])];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

// public/ as plain files, like the Vercel demo: /api/snapshot is a 404, so the page runs its own demo.
function staticSite() {
  const srv = createServer(async (req, res) => {
    let p = new URL(req.url, 'http://x').pathname;
    if (p === '/') p = '/index.html';
    else if (!extname(p)) p += '.html';
    try {
      const body = await readFile(join(PUBLIC, normalize(p)));
      res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(body);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${/** @type {any} */ (srv.address()).port}`, stop: () => srv.close() })));
}

let browser;
before(async () => { browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}); });
after(() => browser?.close());

// A new page that records script errors. The static demo's /api/snapshot 404 is expected.
async function open(base, path, { viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(base + path);
  await page.waitForSelector('#view > *', { state: 'attached' });
  return { page, errors, close: () => ctx.close() };
}

for (const mode of ['server', 'static']) {
  describe(`every page renders (${mode === 'server' ? 'served by Lookout' : 'static demo'})`, () => {
    let site;
    before(async () => { site = mode === 'server' ? await startServer() : await staticSite(); });
    after(() => site.stop());

    for (const view of PAGES) {
      test(`#${view}`, async () => {
        const { page, errors, close } = await open(site.base, `/app#${view}`);
        try {
          await page.waitForTimeout(300); // pages that load more after the first paint
          assert.ok((await page.textContent('#title')).trim().length > 0, 'has a title');
          assert.ok((await page.innerText('#view')).trim().length > 20, 'has content');
          assert.equal(await page.getAttribute(`#nav a[href="#${view}"], #page-tabs a[href="#${view}"]`, 'aria-current'), 'page');
          assert.deepEqual(errors, []);
        } finally { await close(); }
      });
    }
  });
}

describe('controls', () => {
  let site;
  before(async () => { site = await staticSite(); });
  after(() => site.stop());

  test('Overview: the alert filters redraw the page', async () => {
    const { page, errors, close } = await open(site.base, '/app#overview');
    try {
      const sev = page.locator('[data-ov-sev]').last();
      if (await sev.count()) {
        await sev.click();
        assert.equal(await sev.getAttribute('aria-pressed'), 'true');
      }
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  test('Active jobs: search, sort and the job inspector', async () => {
    const { page, errors, close } = await open(site.base, '/app#jobs');
    try {
      const rows = page.locator('#job-table tbody tr[data-insp]');
      const all = await rows.count();
      assert.ok(all > 5);
      const name = (await rows.first().getAttribute('data-insp')).split('/').pop();
      await page.fill('#job-q', name);
      await page.waitForFunction((n) => document.querySelectorAll('#job-table tbody tr[data-insp]').length < n, all);
      assert.ok(await rows.count() >= 1);
      for (const insp of await rows.evaluateAll((els) => els.map((e) => e.dataset.insp))) assert.match(insp.toUpperCase(), new RegExp(name.toUpperCase()));
      await page.fill('#job-q', '');
      await rows.first().click();
      await page.waitForSelector('#inspector:not([hidden])');
      await page.keyboard.press('Escape');
      await page.waitForSelector('#inspector', { state: 'hidden' });
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  test('Alerts link to where they are investigated', async () => {
    const { page, errors, close } = await open(site.base, '/app#jobs?type=MSGW');
    try {
      assert.equal(await page.getAttribute('#job-types [aria-pressed="true"]', 'data-k'), 'MSGW');
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  test('The system picker switches the partition', async () => {
    const { page, errors, close } = await open(site.base, '/app#overview');
    try {
      const options = await page.locator('#system option').evaluateAll((o) => o.map((x) => x.value));
      assert.ok(options.length > 1);
      await page.selectOption('#system', options[1]);
      await page.waitForFunction((id) => document.querySelector('#brand-sys')?.textContent.includes(id) || document.querySelector('#subtitle')?.textContent.includes(id), options[1]);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  test('Sidebar hides and shows with its button and Ctrl+\\', async () => {
    const { page, close } = await open(site.base, '/app#overview');
    try {
      const collapsed = () => page.evaluate(() => document.documentElement.classList.contains('sb-collapsed'));
      const start = await collapsed();
      await page.click('#sb-collapse');
      assert.equal(await collapsed(), !start);
      await page.keyboard.press('Control+Backslash');
      assert.equal(await collapsed(), start);
    } finally { await close(); }
  });

  test('Export data downloads a workbook', async () => {
    const { page, errors, close } = await open(site.base, '/app#reports');
    try {
      await page.waitForSelector('#rp-go:not([disabled])');
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#rp-go')]);
      assert.match(download.suggestedFilename(), /\.(xlsx|csv)$/);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  test('On a phone the sidebar is a drawer', async () => {
    const { page, errors, close } = await open(site.base, '/app#overview', { viewport: { width: 390, height: 844 } });
    try {
      await page.click('#sb-open');
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('drawer-open')), true);
      await page.click('#nav a[href="#jobs"]');
      await page.waitForFunction(() => document.querySelector('#title').textContent.includes('Active jobs'));
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('drawer-open')), false);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
});

// A live IBM i, as the browser sees it: the real server's demo snapshot marked live, read every 30 s.
describe('live header', () => {
  let site;
  before(async () => { site = await startServer(); });
  after(() => site.stop());

  test('the Live badge keeps a round dot, and the refresh menu starts at the collection interval', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    try {
      await page.route('**/api/snapshot', async (r) => {
        const res = await r.fetch(); const j = await res.json();
        j.source = 'live'; j.integrations = { ...j.integrations, intervalMs: 30000, simulated: false };
        await r.fulfill({ response: res, json: j });
      });
      await page.goto(`${site.base}/app#trends`);
      await page.waitForSelector('#source-pill .dot');
      const pill = await page.$eval('#source-pill', (e) => {
        const d = /** @type {HTMLElement} */ (e.querySelector('.dot')).getBoundingClientRect();
        return { text: e.textContent, w: d.width, h: d.height, pad: getComputedStyle(e).paddingLeft };
      });
      assert.equal(pill.text, 'Live');
      assert.deepEqual([pill.w, pill.h], [8, 8], 'the dot is a dot, not a bar');
      assert.equal(pill.pad, '8px');
      const shown = await page.$$eval('#interval option', (os) => os.filter((o) => !o.hidden).map((o) => o.textContent));
      assert.deepEqual(shown, ['Live', 'Every 30 s', 'Every 1 min']);
      assert.equal(await page.$eval('#interval', (e) => /** @type {HTMLSelectElement} */ (e).value), '0', 'Live is the default');
    } finally { await ctx.close(); }
  });

  test('Live: fast readings reach the Overview without polling, and the stream closes when paused', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    try {
      let snapshots = 0;
      page.on('request', (r) => { if (r.url().endsWith('/api/snapshot')) snapshots++; });
      await page.goto(`${site.base}/app#overview`);
      await page.waitForSelector('.kpi.cpu .kpi-val');
      const read = () => page.$eval('#updated', (e) => e.textContent);
      await page.waitForFunction(() => /** @type {any} */ (document.querySelector('#hl-live, #updated'))?.getAttribute('aria-live') === 'off');
      const a = await read();
      await page.waitForFunction((before) => document.querySelector('#updated')?.textContent !== before, a, { timeout: 4000 });
      const m = async () => (await (await fetch(`${site.base}/metrics`)).text()).match(/^lookout_live_viewers (\d+)$/m)?.[1];
      assert.equal(await m(), '1');
      // The server collects every 500 ms here; each collection is announced, not polled for.
      assert.ok(snapshots >= 1);
      await page.click('#pause');
      await page.waitForTimeout(300);
      assert.equal(await m(), '0', 'a paused page closes its stream, so the fast lane stops');
    } finally { await ctx.close(); }
  });
});

// What someone is doing on the page has to survive its refreshes, and a failure has to look like one.
describe('refreshes and failures', () => {
  let site;
  before(async () => { site = await startServer(); });
  after(() => site.stop());
  const page0 = async () => { const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }); return ctx.newPage(); };
  /** Wait until the page has redrawn from at least two newer readings. */
  const refreshes = async (page) => { for (let i = 0; i < 2; i++) { const a = await page.textContent('#updated'); await page.waitForFunction((t) => document.querySelector('#updated').textContent !== t, a, { timeout: 8000 }); } };
  const active = (page) => page.evaluate(() => { const e = /** @type {HTMLElement} */ (document.activeElement); return `${e.tagName} ${e.dataset.insp || e.dataset.action || e.parentElement?.dataset.key || e.textContent.slice(0, 40)}`; });

  for (const [view, sel] of [['overview', '#ov-alerts a'], ['overview', '#ov-blockers button'], ['alerts', '#al-list summary'], ['jobs', '#job-table .row-open'], ['messages', '#msg-w [data-insp]'], ['incidents', '#inc-list .inc-top']]) {
    test(`keyboard focus survives a refresh: #${view} ${sel}`, async () => {
      const { page, errors, close } = await open(site.base, `/app#${view}`);
      try {
        await page.locator(sel).first().focus();
        const a = await active(page);
        await refreshes(page);
        assert.equal(await active(page), a);
        assert.deepEqual(errors, []);
      } finally { await close(); }
    });
  }

  test('a note being typed survives a refresh and a failed save, then is saved', async () => {
    const { page, errors, close } = await open(site.base, '/app#incidents');
    try {
      await page.locator('.inc-top').first().click();
      await page.locator('[data-action=note]').first().click();
      await page.keyboard.type('Called the shift lead');
      await refreshes(page);
      assert.equal(await page.inputValue('#inc-field-note'), 'Called the shift lead');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'inc-field-note');
      await page.route('**/api/incidents', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 500, json: { error: 'disk full' } }) : r.continue()));
      await page.click('.inc-form [type=submit]');
      await page.waitForSelector('#banner:not([hidden])');
      assert.match(await page.textContent('#banner'), /not saved/);
      assert.equal(await page.inputValue('#inc-field-note'), 'Called the shift lead', 'nothing typed is lost');
      await page.unroute('**/api/incidents');
      await page.click('.inc-form [type=submit]');
      await page.waitForSelector('.inc-form', { state: 'detached' });
      assert.match(await page.textContent('.inc-notes'), /Called the shift lead/);
      assert.match(await active(page), /note$/, 'focus is back on Add note');
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  for (const [what, answer] of /** @type {[string, (r: any) => any][]} */ ([
    ['no answer', (r) => r.abort()],
    ['a proxy error page', (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' })],
    ['a sign-in page', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Sign in</h1>' })],
  ])) {
    test(`a first request that gets ${what} is a failure, never the demo, and recovers`, async () => {
      const page = await page0();
      try {
        await page.route('**/api/snapshot', answer);
        await page.goto(`${site.base}/app#overview`);
        await page.waitForSelector('#banner:not([hidden])');
        assert.equal(await page.locator('#view > *').count(), 0, 'no simulated data');
        assert.match(await page.innerText('#waiting'), /No reading yet/);
        assert.equal(await page.textContent('#crumb-sys'), '');
        await page.unroute('**/api/snapshot');
        await page.waitForSelector('#ov-alerts', { timeout: 10000 });
        assert.equal(await page.isVisible('#banner'), false);
        assert.equal(await page.isVisible('#waiting'), false);
      } finally { await page.context().close(); }
    });
  }

  test('a failed history request is reported in Trends, not as a lost connection', async () => {
    const page = await page0();
    try {
      await page.route('**/api/history**', (r) => r.fulfill({ status: 500, json: { error: 'history failed' } }));
      await page.goto(`${site.base}/app#trends`);
      await page.waitForFunction(() => /could not be loaded/.test(document.querySelector('#tr-source')?.textContent || ''));
      assert.equal(await page.isVisible('#banner'), false);
      assert.notEqual(await page.textContent('#source-pill'), 'Offline');
    } finally { await page.context().close(); }
  });

  test('following an alert moves focus to it, other pages to their title, and Skip to content stays on the page', async () => {
    const { page, errors, close } = await open(site.base, '/app#overview');
    try {
      await page.locator('#ov-alerts a').first().press('Enter');
      await page.waitForFunction(() => document.activeElement?.matches('#al-list details[open] > summary'));
      await page.locator('#nav a[href="#jobs"]').press('Enter');
      await page.waitForFunction(() => document.activeElement?.id === 'title' && document.activeElement.textContent === 'Active jobs');
      await page.locator('.skip-link').press('Enter');
      assert.equal(await page.evaluate(() => `${location.hash} ${document.activeElement.id}`), '#jobs content');
      await page.locator('#job-table .row-open').first().press('Enter');
      await page.waitForSelector('#inspector:not([hidden])');
      await refreshes(page);
      await page.keyboard.press('Escape');
      assert.match(await active(page), /^BUTTON job:/, 'closing the panel returns to the row');
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });

  test('the counts on Overview, in the menu and on Alerts are the rows listed', async () => {
    const { page, close } = await open(site.base, '/app#overview');
    try {
      const rows = await page.locator('#ov-alerts li').count();
      assert.equal(await page.textContent('[data-ov-sev=all]'), `All ${rows}`);
      assert.equal(await page.textContent('#nav a[data-k=alerts] .count'), String(rows));
      await page.click('#nav a[href="#alerts"]');
      await page.waitForSelector('#al-list details');
      assert.equal(await page.locator('#al-list details').count(), rows);
    } finally { await close(); }
  });
});

describe('after an upgrade', () => {
  let srv;
  before(async () => { srv = await startServer(); });
  after(() => srv.stop());

  test('an open page waits while someone types in the search, then reloads to the new version', async () => {
    const { page, errors, close } = await open(srv.base, '/app#jobs');
    try {
      await page.waitForSelector('#job-q');
      // From now on the server reports another build, as it would after an upgrade.
      await page.route('**/api/snapshot', async (route) => {
        const res = await route.fetch(); const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, build: 'upgraded0000' } });
      });
      await page.fill('#job-q', 'QZDA');
      await page.waitForSelector('#banner [data-reload]', { timeout: 10000 });
      assert.match(await page.textContent('#banner'), /new version/);
      assert.equal(await page.inputValue('#job-q'), 'QZDA', 'what was typed is still there');
      // Once the search is cleared and left, the next refresh reloads the page.
      const reloaded = page.waitForEvent('load', { timeout: 15000 });
      await page.fill('#job-q', ''); await page.locator('#title').click();
      await reloaded;
      assert.deepEqual(errors, []);
    } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await close(); }
  });
});
