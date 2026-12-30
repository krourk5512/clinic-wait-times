import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../helpers/harness.js';
import {
  haversineMiles, nearestClinics, formatDistance, formatWaitRange, formatAgo,
  formatHours, lookupZip, buildCard, orderCards, directionsUrl,
} from '../../web/js/logic.js';

const clinics = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/clinics.json'), 'utf8'));
const zips = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/data/zips.json'), 'utf8')).zips;
const cfg = { staleMinutes: 15, showPatientsWaiting: true };
const NOW = new Date('2026-03-03T15:00:00Z');
const ago = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const wait = (o) => ({ clinicId: 'CLINIC_01', status: 'open', waitMinutes: 25, patientsWaiting: 2, updatedAt: ago(2), ...o });
const near = { clinic: clinics[0], distanceMiles: 1.234 };

test('haversine: Boston to Cambridge is about 2 to 3 miles; same point is 0', () => {
  const d = haversineMiles({ lat: 42.3601, lon: -71.0589 }, { lat: 42.3736, lon: -71.1097 });
  assert.ok(d > 2 && d < 3.5, String(d));
  assert.equal(haversineMiles({ lat: 1, lon: 1 }, { lat: 1, lon: 1 }), 0);
});

test('nearestClinics returns exactly 3, closest first', () => {
  const out = nearestClinics({ lat: 42.3601, lon: -71.0589 }, clinics);
  assert.deepEqual(out.map((o) => o.clinic.id), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
  assert.ok(out[0].distanceMiles <= out[1].distanceMiles && out[1].distanceMiles <= out[2].distanceMiles);
});

test('formatDistance: one decimal, miles', () => assert.equal(formatDistance(3.2456), '3.2 mi'));

test('wait range: under 3 is No wait; otherwise nearest 5 minutes, plus or minus 5, never below 0', () => {
  assert.equal(formatWaitRange(0), 'No wait');
  assert.equal(formatWaitRange(1), 'No wait');
  assert.equal(formatWaitRange(2), 'No wait');
  assert.equal(formatWaitRange(2.9), 'No wait');
  assert.equal(formatWaitRange(3), '0–10 min');
  assert.equal(formatWaitRange(7), '0–10 min');
  assert.equal(formatWaitRange(8), '5–15 min');
  assert.equal(formatWaitRange(25), '20–30 min');
  assert.equal(formatWaitRange(27), '20–30 min');
  assert.equal(formatWaitRange(28), '25–35 min');
  assert.equal(formatWaitRange(62), '55–65 min');
  for (let m = 0; m <= 240; m++) assert.doesNotMatch(formatWaitRange(m), /-\d/, `negative bound at ${m}`);
});

test('updated-ago text', () => {
  assert.equal(formatAgo(ago(0.2), NOW), 'Updated just now');
  assert.equal(formatAgo(ago(1), NOW), 'Updated 1 min ago');
  assert.equal(formatAgo(ago(7), NOW), 'Updated 7 min ago');
  assert.equal(formatAgo(ago(7), NOW, 'Last updated'), 'Last updated 7 min ago');
});

test('formatHours groups days with the same hours', () => {
  const h = formatHours(clinics[1].hours);
  assert.match(h, /Mon–Fri 8:00 AM–6:00 PM/);
  assert.match(h, /Sat 9:00 AM–1:00 PM/);
  assert.match(h, /Sun closed/);
});

test('lookupZip: valid, unknown, malformed', () => {
  assert.deepEqual(lookupZip(zips, ' 02108 '), { lat: 42.357, lon: -71.064 });
  assert.equal(lookupZip(zips, '99999'), null);
  assert.equal(lookupZip(zips, '021'), null);
  assert.equal(lookupZip(zips, 'abcde'), null);
});

test('directions URL: clinic as destination, no starting point', () => {
  const url = new URL(directionsUrl(clinics[0]));
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.pathname, '/maps/dir/');
  assert.equal(url.searchParams.get('destination'), `${clinics[0].lat},${clinics[0].lon}`);
  assert.equal(url.searchParams.get('api'), '1');
  assert.equal([...url.searchParams.keys()].some((k) => /origin|start|saddr/i.test(k)), false);
});

test('card: normal wait shows a range, updated-ago and N waiting as ordinary text', () => {
  const c = buildCard(near, wait(), NOW, cfg);
  assert.equal(c.kind, 'wait');
  assert.equal(c.headline, '20–30 min');
  assert.equal(c.updatedText, 'Updated 2 min ago');
  assert.equal(c.waitingText, '2 waiting');
  assert.equal(c.phone, null);
  assert.equal(c.distanceText, '1.2 mi');
  assert.equal(c.directionsUrl, directionsUrl(clinics[0]));
  assert.equal('longWait' in c, false, 'the long-wait flag is gone');
  assert.equal(buildCard(near, wait({ waitMinutes: 90 }), NOW, cfg).headline, '85–95 min');
});

test('card: N waiting can be switched off in config', () => {
  assert.equal(buildCard(near, wait(), NOW, { ...cfg, showPatientsWaiting: false }).waitingText, null);
});

test('card: a median under 3 minutes says No wait and still shows the count', () => {
  for (const m of [0, 2]) {
    const c = buildCard(near, wait({ waitMinutes: m, patientsWaiting: 0 }), NOW, cfg);
    assert.equal(c.kind, 'noWait');
    assert.equal(c.headline, 'No wait');
    assert.equal(c.waitingText, '0 waiting');
  }
  assert.equal(buildCard(near, wait({ waitMinutes: 3 }), NOW, cfg).kind, 'wait');
});

test('card: closed shows Closed and the hours', () => {
  const c = buildCard(near, wait({ status: 'closed', waitMinutes: null, patientsWaiting: null }), NOW, cfg);
  assert.equal(c.kind, 'closed');
  assert.equal(c.headline, 'Closed');
  assert.match(c.detail, /8:00 AM/);
  assert.equal(c.phone, null);
  assert.equal(c.waitingText, null);
});

test('card: no_data says No recent data, please call the clinic, with the phone', () => {
  const c = buildCard(near, wait({ status: 'no_data', waitMinutes: null }), NOW, cfg);
  assert.equal(c.headline, 'No recent data');
  assert.match(c.detail, /^Please call the clinic/);
  assert.equal(c.phone, clinics[0].phone);
  assert.equal(c.waitingText, null);
});

test('card: source error says we cannot reach the clinic system, please call, with the phone', () => {
  const c = buildCard(near, wait({ status: 'error', waitMinutes: null, patientsWaiting: null }), NOW, cfg);
  assert.equal(c.kind, 'error');
  assert.equal(c.headline, "We can't reach this clinic's system right now");
  assert.match(c.detail, /^Please call the clinic/);
  assert.equal(c.phone, clinics[0].phone);
});

test('card: data older than 15 minutes is Wait time unavailable, with phone and last update time', () => {
  const fresh = buildCard(near, wait({ updatedAt: ago(15) }), NOW, cfg);
  assert.equal(fresh.kind, 'wait');
  const old = buildCard(near, wait({ updatedAt: ago(16) }), NOW, cfg);
  assert.equal(old.kind, 'stale');
  assert.equal(old.headline, 'Wait time unavailable');
  assert.match(old.detail, /^Please call the clinic/);
  assert.equal(old.phone, clinics[0].phone);
  assert.equal(old.updatedText, 'Last updated 16 min ago');
  assert.equal(old.waitingText, null);
  assert.doesNotMatch(old.headline + old.detail, /\d+–\d+ min/);
});

test('card: missing record is treated like a source error', () => {
  const c = buildCard(near, undefined, NOW, cfg);
  assert.equal(c.kind, 'error');
  assert.equal(c.phone, clinics[0].phone);
});

test('sorting: wait sort puts closed, no_data, error and stale last; distance keeps nearest first', () => {
  const mk = (id, dist, w) => buildCard({ clinic: { ...clinics[0], id, name: id }, distanceMiles: dist }, w && { ...w, clinicId: id }, NOW, cfg);
  const list = [
    mk('A', 1, wait({ status: 'closed', waitMinutes: null })),
    mk('B', 2, wait({ waitMinutes: 40 })),
    mk('C', 3, wait({ waitMinutes: 0 })),
    mk('D', 4, wait({ status: 'no_data', waitMinutes: null })),
    mk('E', 5, wait({ updatedAt: ago(30) })),
    mk('F', 6, wait({ status: 'error', waitMinutes: null })),
  ];
  assert.deepEqual(orderCards(list, 'distance').map((c) => c.id), ['A', 'B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(orderCards(list, 'wait').map((c) => c.id), ['C', 'B', 'A', 'D', 'E', 'F']);
});
