import { test } from 'node:test';
import assert from 'node:assert/strict';

// kg-extract imports kg-store and vice versa; both only touch the filesystem
// inside functions, so a plain import is safe here.
const { dailyScheduleDue, scheduleParts, scheduleTimeMinutes, kgToday } = await import('../src/host/kg-extract.js');

const config = { schedule: { time: '05:00', timeZone: 'UTC' } };

test('scheduleTimeMinutes parses HH:MM and falls back to 05:00', () => {
  assert.equal(scheduleTimeMinutes('05:00'), 300);
  assert.equal(scheduleTimeMinutes('23:59'), 23 * 60 + 59);
  assert.equal(scheduleTimeMinutes('bad'), 300);
  assert.equal(scheduleTimeMinutes(' 06:30 '), 390);
});

test('scheduleParts returns the local day and minutes', () => {
  const date = new Date(2026, 0, 2, 5, 1, 0);
  const parts = scheduleParts(date, 'local');
  assert.equal(parts.day, '2026-01-02');
  assert.equal(parts.minutes, 5 * 60 + 1);
});

test('scheduleParts honours an explicit IANA time zone', () => {
  const date = new Date(Date.UTC(2026, 0, 2, 21, 0, 0)); // 2026-01-03 05:00 +08
  const parts = scheduleParts(date, 'Asia/Shanghai');
  assert.equal(parts.day, '2026-01-03');
  assert.equal(parts.minutes, 5 * 60);
});

test('dailyScheduleDue fires at/after the configured time once per day', () => {
  const before = new Date(Date.UTC(2026, 0, 2, 4, 59, 0));
  const at = new Date(Date.UTC(2026, 0, 2, 5, 0, 0));
  const after = new Date(Date.UTC(2026, 0, 2, 9, 30, 0));
  assert.equal(dailyScheduleDue(config, before, '').due, false);
  assert.equal(dailyScheduleDue(config, at, '').due, true);
  assert.equal(dailyScheduleDue(config, after, '').due, true);
  assert.equal(dailyScheduleDue(config, after, '2026-01-02').due, false);
  assert.equal(dailyScheduleDue(config, after, '2026-01-01').due, true);
});

test('dailyScheduleDue handles dirty lastDailyDay and fallback zone', () => {
  const after = new Date(Date.UTC(2026, 0, 2, 9, 30, 0));
  assert.equal(dailyScheduleDue(config, after, null).due, true);
  assert.equal(dailyScheduleDue(config, after, 42).due, true);
  assert.equal(dailyScheduleDue({ schedule: { timeZone: 'Not/AZone' } }, after, '').due, true);
});

test('kgToday is a YYYY-MM-DD local date', () => {
  assert.match(kgToday(), /^\d{4}-\d{2}-\d{2}$/);
});
