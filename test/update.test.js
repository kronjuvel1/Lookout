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
