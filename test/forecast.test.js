import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linfit, aspForecast } from '../public/js/util.js';

const DAY = 864e5;
// A series rising a known number of points per day from a known start.
const ramp = (startPct, perDay, days, step = 0.25) => {
  const pts = [];
  for (let d = 0; d <= days; d += step) pts.push({ t: Date.now() - (days - d) * DAY, v: startPct + perDay * d });
  return pts;
};

test('linfit recovers slope and a clean fit', () => {
  const f = linfit(ramp(80, 2, 5));
  assert.ok(Math.abs(f.slope - 2) < 0.01, `slope ~2, got ${f.slope}`);
  assert.ok(f.r2 > 0.999, 'a straight line fits almost perfectly');
  assert.ok(Math.abs(f.now - 90) < 0.01, 'the last value is ~90');
});

test('aspForecast estimates days to each threshold', () => {
  // 85% now, climbing 1 point/day → 90% in ~5 days, 95% in ~10 days.
  const f = aspForecast(ramp(80, 1, 5), [80, 90, 95]);
  assert.equal(f.thresholds[80].reached, true, '80% already passed');
  assert.ok(Math.abs(f.thresholds[90].days - 5) < 0.2, `~5 days to 90%, got ${f.thresholds[90].days}`);
  assert.ok(Math.abs(f.thresholds[95].days - 10) < 0.3, `~10 days to 95%, got ${f.thresholds[95].days}`);
});

test('a flat series forecasts no threshold crossing', () => {
  const flat = Array.from({ length: 40 }, (_, i) => ({ t: Date.now() - (40 - i) * 36e5, v: 61 + (Math.random() - 0.5) * 0.01 }));
  const f = aspForecast(flat, [80, 90]);
  assert.ok(Math.abs(f.slope) < 0.05, 'slope is ~0');
  assert.equal(f.thresholds[90].days, Infinity, 'not reached at this rate');
});

test('aspForecast needs at least two points', () => {
  assert.equal(aspForecast([{ t: Date.now(), v: 50 }]), null);
});
