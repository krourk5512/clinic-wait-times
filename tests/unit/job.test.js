import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NOW, minutes, tmpDir, runJobCli, produceWaits, readJson, ROOT } from '../helpers/harness.js';

const CONTRACT = ['clinicId', 'status', 'waitMinutes', 'patientsWaiting', 'updatedAt'];
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.clinicId, r]));
const clinics = readJson(path.join(ROOT, 'web/data/clinics.json'));

test('job writes one contract-only record per clinic', () => {
  const { outputPath, status } = produceWaits();
  assert.equal(status, 0);
  const rows = readJson(outputPath);
  assert.equal(rows.length, clinics.length);
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), [...CONTRACT].sort());
    assert.equal(r.status, 'open');
    assert.ok(r.waitMinutes >= 0 && Number.isFinite(r.waitMinutes));
    assert.equal(r.updatedAt, NOW.toISOString());
  }
});

test('job writes atomically: no temp files are left beside the output', () => {
  const { outputPath } = produceWaits();
  assert.deepEqual(fs.readdirSync(path.dirname(outputPath)), ['waits.json']);
});

test('mock scenarios: closed, no_data, zero_wait, long_wait, stale', () => {
  const { outputPath } = produceWaits({
    overrides: 'CLINIC_01=closed,CLINIC_02=no_data,CLINIC_03=zero_wait,CLINIC_04=long_wait,CLINIC_05=stale',
  });
  const r = byId(readJson(outputPath));
  assert.equal(r.CLINIC_01.status, 'closed');
  assert.equal(r.CLINIC_01.waitMinutes, null);
  assert.equal(r.CLINIC_02.status, 'no_data');
  assert.equal(r.CLINIC_02.waitMinutes, null);
  assert.equal(r.CLINIC_03.status, 'open');
  assert.equal(r.CLINIC_03.waitMinutes, 0);
  assert.ok(r.CLINIC_04.waitMinutes >= 60);
  assert.equal(r.CLINIC_05.updatedAt, new Date(NOW.getTime() - minutes(20)).toISOString());
  assert.equal(r.CLINIC_06.updatedAt, NOW.toISOString());
});

test('a clinic that fails with no earlier data is written as status error', () => {
  const { outputPath, status } = produceWaits({ overrides: 'CLINIC_02=source_failure' });
  assert.equal(status, 0); // other clinics succeeded
  const r = byId(readJson(outputPath));
  assert.equal(r.CLINIC_02.status, 'error');
  assert.equal(r.CLINIC_02.waitMinutes, null);
  assert.equal(r.CLINIC_02.patientsWaiting, null);
  assert.equal(r.CLINIC_01.status, 'open');
});

test('whole source down: keep last good file byte-for-byte, log it, exit non-zero', () => {
  const first = produceWaits();
  const before = fs.readFileSync(first.outputPath);
  const second = runJobCli({
    OUTPUT_PATH: first.outputPath,
    JOB_NOW: new Date(NOW.getTime() + minutes(5)).toISOString(),
    MOCK_SCENARIO: 'source_failure',
  });
  assert.notEqual(second.status, 0);
  assert.match(second.stderr, /source/i);
  assert.match(second.stderr, /keeping last good/i);
  assert.ok(before.equals(fs.readFileSync(first.outputPath)));
});

test('partial failure: failed clinic keeps its last good record, others refresh', () => {
  const first = produceWaits();
  const old = byId(readJson(first.outputPath));
  const later = new Date(NOW.getTime() + minutes(5));
  const second = runJobCli({
    OUTPUT_PATH: first.outputPath,
    JOB_NOW: later.toISOString(),
    MOCK_SCENARIO_OVERRIDES: 'CLINIC_02=source_failure',
  });
  assert.equal(second.status, 0);
  const r = byId(readJson(first.outputPath));
  assert.deepEqual(r.CLINIC_02, old.CLINIC_02);
  assert.equal(r.CLINIC_01.updatedAt, later.toISOString());
  assert.match(second.stderr, /CLINIC_02/);
});

test('whole source down with no earlier file: write error records so the page can explain', () => {
  const outDir = tmpDir();
  const { outputPath, status } = produceWaits({ scenario: 'source_failure', outDir });
  assert.notEqual(status, 0);
  const rows = readJson(outputPath);
  assert.equal(rows.length, clinics.length);
  assert.ok(rows.every((r) => r.status === 'error' && r.waitMinutes === null));
});

test('thresholds come from config: MIN_PATIENTS and WAIT_WINDOW_MINUTES', () => {
  const strict = tmpDir();
  const a = runJobCli({ OUTPUT_PATH: path.join(strict, 'waits.json'), JOB_NOW: NOW.toISOString(), MIN_PATIENTS: '1000' });
  assert.equal(a.status, 0);
  assert.ok(readJson(path.join(strict, 'waits.json')).every((r) => r.status === 'no_data'));
  const tiny = tmpDir();
  runJobCli({ OUTPUT_PATH: path.join(tiny, 'waits.json'), JOB_NOW: NOW.toISOString(), WAIT_WINDOW_MINUTES: '1' });
  assert.ok(readJson(path.join(tiny, 'waits.json')).some((r) => r.status === 'no_data'));
});

test('an unknown adapter fails loudly and leaves the file alone', () => {
  const first = produceWaits();
  const before = fs.readFileSync(first.outputPath);
  const r = runJobCli({ OUTPUT_PATH: first.outputPath, ADAPTER: 'does-not-exist' });
  assert.notEqual(r.status, 0);
  assert.ok(before.equals(fs.readFileSync(first.outputPath)));
});

test('mock data is deterministic for a fixed time and seed', () => {
  const a = readJson(produceWaits().outputPath);
  const b = readJson(produceWaits().outputPath);
  assert.deepEqual(a, b);
});

test('the adapter interface is documented', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'job/adapters/README.md'), 'utf8');
  assert.match(doc, /getRecentVisits\(clinicId\)/);
  assert.match(doc, /checkInAt/);
  assert.match(doc, /seenAt/);
});
