// Copy each alert's plain-language title and "what to do" steps from public/js/rules.js into the
// Prometheus rule files, as the annotations `title` and `action`. Alert emails show them.
// test/alert-text.test.js fails when the rule files are out of date; then run:
//
//   node scripts/sync-alert-text.js
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALERT_TITLES, RUNBOOKS } from '../public/js/rules.js';

export const RULE_FILES = ['ops/prometheus/rules/lookout.rules.yml', 'deploy/helm/lookout/files/lookout.rules.yml'];

/** The rule file with every alert's title and action annotations rewritten from rules.js. */
export function syncAlertText(yaml) {
  const out = [];
  let name = null, skipping = false;
  for (const line of yaml.split('\n')) {
    const a = line.match(/^\s*- alert:\s*(\S+)/);
    if (a) name = a[1];
    // Drop the old title and action (and the action's indented lines).
    if (skipping && /^ {12}/.test(line)) continue;
    skipping = false;
    if (name && /^ {10}(title|action):/.test(line)) { skipping = /^ {10}action:/.test(line); continue; }
    out.push(line);
    if (name && /^ {8}annotations:\s*$/.test(line)) {
      if (ALERT_TITLES[name]) out.push(`          title: ${JSON.stringify(ALERT_TITLES[name])}`);
      const steps = RUNBOOKS[name];
      if (steps?.length) out.push('          action: |-', ...steps.map((s, i) => `            ${i + 1}. ${s}`));
    }
  }
  return out.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const f of RULE_FILES) {
    const p = new URL(`../${f}`, import.meta.url);
    const before = readFileSync(p, 'utf8'), after = syncAlertText(before);
    if (after !== before) { writeFileSync(p, after); console.log(`updated ${f}`); } else console.log(`${f} is up to date`);
  }
}
