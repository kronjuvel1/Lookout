// An open dashboard notices a server upgrade and reloads, unless someone is typing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkBuild, resetBuild } from '../public/js/dashboard/update.js';
import { buildId } from '../server/build.js';

test('the page reloads when the build changes, and not before', () => {
  resetBuild();
  let reloads = 0;
  const o = { reload: () => reloads++, busy: () => false };
  assert.equal(checkBuild('aaa', o), false);
  assert.equal(checkBuild('aaa', o), false);
  assert.equal(reloads, 0);
  checkBuild('bbb', o);
  assert.equal(reloads, 1);
  // The static demo sends no build: nothing happens.
  resetBuild();
  assert.equal(checkBuild(undefined, o), false);
});

test('while someone is typing it waits, then reloads once they stop', () => {
  resetBuild();
  let reloads = 0, busy = true;
  const o = { reload: () => reloads++, busy: () => busy };
  checkBuild('aaa', o);
  assert.equal(checkBuild('bbb', o), true); // show the banner
  assert.equal(reloads, 0);
  busy = false;
  assert.equal(checkBuild('bbb', o), false);
  assert.equal(reloads, 1);
});

test('the build fingerprint changes with the dashboard files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lookout-build-'));
  mkdirSync(join(dir, 'js'));
  writeFileSync(join(dir, 'js', 'app.js'), 'one');
  const a = await buildId(dir);
  assert.equal(await buildId(dir), a);
  writeFileSync(join(dir, 'js', 'app.js'), 'two');
  assert.notEqual(await buildId(dir), a);
});

test('the version is the same in package.json, the Helm chart and the newest changelog release', async () => {
  const { readFileSync } = await import('node:fs');
  const root = new URL('..', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version;
  const chart = readFileSync(new URL('deploy/helm/lookout/Chart.yaml', root), 'utf8').match(/^appVersion:\s*"?([^"\s]+)"?/m)?.[1];
  const newest = readFileSync(new URL('CHANGELOG.md', root), 'utf8').match(/^## (\d+\.\d+\.\d+)/m)?.[1];
  assert.equal(chart, pkg, 'Chart.yaml appVersion should match package.json');
  assert.equal(newest, pkg, 'the newest "## x.y.z" heading in CHANGELOG.md should be package.json\'s version: bump it with each release');
});
