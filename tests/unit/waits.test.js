import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median, computeWait } from '../../job/lib/waits.js';
import { isOpenAt } from '../../job/lib/hours.js';

const NOW = new Date('2026-03-03T15:00:00Z');
const ago = (min) => new Date(NOW.getTime() - min * 60_000).toISOString();
// A visit checked in `waited` minutes before being seen `seenAgo` minutes before NOW.
const seen = (seenAgo, waited) => ({ checkInAt: ago(seenAgo + waited), seenAt: ago(seenAgo) });
const waiting = (checkedInAgo) => ({ checkInAt: ago(checkedInAgo), seenAt: null });
const cfg = { windowMinutes: 30, minPatients: 3 };

test('median: odd, even, single', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([7]), 7);
});

test('wait is the median of (seen - check-in) for patients seen in the window', () => {
  const r = computeWait({ visits: [seen(5, 10), seen(10, 20), seen(15, 30)], now: NOW, ...cfg });
  assert.deepEqual(r, { status: 'open', waitMinutes: 20, patientsWaiting: 0 });
});

test('patients seen before the window are ignored; the boundary is inclusive', () => {
  const visits = [seen(5, 10), seen(10, 10), seen(30, 10), seen(31, 90)];
  const r = computeWait({ visits, now: NOW, ...cfg });
  assert.equal(r.status, 'open');
  assert.equal(r.waitMinutes, 10); // the 31-minute-old, 90-minute-wait visit is excluded
});

test('fewer than minPatients in the window gives no_data', () => {
  const r = computeWait({ visits: [seen(5, 10), seen(6, 12)], now: NOW, ...cfg });
  assert.deepEqual(r, { status: 'no_data', waitMinutes: null, patientsWaiting: 0 });
});

test('minPatients and windowMinutes are configurable', () => {
  const two = [seen(5, 10), seen(40, 20)];
  assert.equal(computeWait({ visits: two, now: NOW, windowMinutes: 30, minPatients: 2 }).status, 'no_data');
  assert.equal(computeWait({ visits: two, now: NOW, windowMinutes: 60, minPatients: 2 }).waitMinutes, 15);
  assert.equal(computeWait({ visits: [seen(5, 10), seen(6, 20)], now: NOW, windowMinutes: 30, minPatients: 2 }).status, 'open');
});

test('a zero-minute wait is a real result, not no_data', () => {
  const r = computeWait({ visits: [seen(2, 0), seen(5, 0), seen(9, 0)], now: NOW, ...cfg });
  assert.deepEqual(r, { status: 'open', waitMinutes: 0, patientsWaiting: 0 });
});

test('patientsWaiting counts visits with no seen time', () => {
  const visits = [seen(5, 10), seen(6, 10), seen(7, 10), waiting(4), waiting(12)];
  assert.equal(computeWait({ visits, now: NOW, ...cfg }).patientsWaiting, 2);
  const noData = computeWait({ visits: [waiting(3)], now: NOW, ...cfg });
  assert.deepEqual(noData, { status: 'no_data', waitMinutes: null, patientsWaiting: 1 });
});

test('bad rows (seen before check-in, future times, junk) are ignored', () => {
  const bad = [
    { checkInAt: ago(10), seenAt: ago(20) },
    { checkInAt: ago(-5), seenAt: null },
    { checkInAt: 'nope', seenAt: ago(3) },
  ];
  const r = computeWait({ visits: [...bad, seen(5, 10), seen(6, 10), seen(7, 10)], now: NOW, ...cfg });
  assert.deepEqual(r, { status: 'open', waitMinutes: 10, patientsWaiting: 0 });
});

test('waitMinutes is rounded to a whole minute', () => {
  const v = (s, w) => ({ checkInAt: ago(s + w), seenAt: ago(s) });
  const r = computeWait({ visits: [v(5, 12.4), v(6, 12.4), v(7, 12.4)], now: NOW, ...cfg });
  assert.equal(r.waitMinutes, 12);
});

const clinic = {
  timezone: 'America/New_York',
  hours: { mon: ['08:00', '18:00'], tue: ['08:00', '18:00'], wed: null, thu: null, fri: null, sat: ['09:00', '13:00'], sun: null },
};
test('hours: open inside, closed outside, end time exclusive, closed days', () => {
  assert.equal(isOpenAt(clinic, new Date('2026-03-03T15:00:00Z')), true); // Tue 10:00 ET
  assert.equal(isOpenAt(clinic, new Date('2026-03-03T12:59:00Z')), false); // Tue 07:59 ET
  assert.equal(isOpenAt(clinic, new Date('2026-03-03T13:00:00Z')), true); // Tue 08:00 ET
  assert.equal(isOpenAt(clinic, new Date('2026-03-03T23:00:00Z')), false); // Tue 18:00 ET
  assert.equal(isOpenAt(clinic, new Date('2026-03-04T15:00:00Z')), false); // Wed null
  assert.equal(isOpenAt(clinic, new Date('2026-03-07T17:30:00Z')), true); // Sat 12:30 ET
  assert.equal(isOpenAt(clinic, new Date('2026-03-07T18:00:00Z')), false); // Sat 13:00 ET
});
test('hours: uses the clinic time zone', () => {
  const chicago = { ...clinic, timezone: 'America/Chicago' };
  const t = new Date('2026-03-03T13:30:00Z'); // 08:30 in New York, 07:30 in Chicago
  assert.equal(isOpenAt(clinic, t), true);
  assert.equal(isOpenAt(chicago, t), false);
});
