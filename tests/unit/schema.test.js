// AT10 (schema half): waits.json must never contain anything beyond the contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { produceWaits, readJson, ROOT } from '../helpers/harness.js';

const CONTRACT = ['clinicId', 'status', 'waitMinutes', 'patientsWaiting', 'updatedAt'];
const STATUSES = ['open', 'closed', 'no_data', 'error'];

export function assertContract(rows) {
  assert.ok(Array.isArray(rows), 'waits.json is a plain array with no wrapper fields');
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), [...CONTRACT].sort(), `unexpected fields in ${JSON.stringify(r)}`);
    assert.match(r.clinicId, /^CLINIC_\d{2}$/);
    assert.ok(STATUSES.includes(r.status), r.status);
    for (const k of ['waitMinutes', 'patientsWaiting']) {
      assert.ok(r[k] === null || (Number.isFinite(r[k]) && r[k] >= 0), `${k}=${r[k]}`);
    }
    assert.equal(new Date(r.updatedAt).toISOString(), r.updatedAt);
    if (r.status !== 'open') assert.equal(r.waitMinutes, null);
  }
}

test('schema holds for every mock scenario', () => {
  for (const s of ['normal', 'closed', 'no_data', 'zero_wait', 'long_wait', 'stale', 'source_failure']) {
    const { outputPath } = produceWaits({ scenario: s });
    assertContract(readJson(outputPath));
  }
});

test('the schema check actually fails on an extra field', () => {
  const rows = readJson(produceWaits().outputPath);
  rows[0].patientName = 'x';
  assert.throws(() => assertContract(rows));
  const rows2 = readJson(produceWaits().outputPath);
  delete rows2[0].updatedAt;
  assert.throws(() => assertContract(rows2));
});

test('public data files hold no patient-level fields', () => {
  const clinics = readJson(path.join(ROOT, 'web/data/clinics.json'));
  const allowed = ['id', 'name', 'address', 'phone', 'lat', 'lon', 'timezone', 'hours', 'note'];
  for (const c of clinics) assert.deepEqual(Object.keys(c).filter((k) => !allowed.includes(k)), []);
  const samplePath = path.join(ROOT, 'web/data/waits.json');
  if (fs.existsSync(samplePath)) assertContract(readJson(samplePath));
});
