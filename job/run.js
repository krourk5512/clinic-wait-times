// Scheduled job entry point. Run: node job/run.js
// Reads clinics, asks the data-source adapter for recent visits, writes ONE aggregate file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.js';
import { computeWait } from './lib/waits.js';
import { isOpenAt } from './lib/hours.js';

const log = (level, msg, extra = {}) => console.error(JSON.stringify({ level, msg, ...extra }));

function readPrevious(file) {
  try {
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(rows) ? Object.fromEntries(rows.map((r) => [r.clinicId, r])) : {};
  } catch { return null; }
}

/** Write to a temp file in the same folder, then rename: readers never see a half-written file. */
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export async function runJob(env = process.env) {
  let cfg;
  let adapter;
  let clinics;
  try {
    cfg = loadConfig(env);
    if (!/^[a-z0-9_-]+$/i.test(cfg.adapter)) throw new Error(`bad adapter name "${cfg.adapter}"`);
    const mod = await import(`./adapters/${cfg.adapter}.js`);
    adapter = mod.createAdapter({ env, now: cfg.now });
    clinics = JSON.parse(fs.readFileSync(cfg.clinicsPath, 'utf8'));
  } catch (e) {
    log('error', 'job could not start; leaving the existing file untouched', { error: e.message });
    return 2;
  }

  const previous = readPrevious(cfg.outputPath);
  const stamp = cfg.now.toISOString();
  let attempts = 0;
  let failures = 0;

  const results = await Promise.all(clinics.map(async (clinic) => {
    const sim = adapter.simulation?.(clinic.id, cfg.now) ?? {}; // mock-only hook for test scenarios
    if (!isOpenAt(clinic, sim.localTime ?? cfg.now)) {
      return { ok: true, record: { clinicId: clinic.id, status: 'closed', waitMinutes: null, patientsWaiting: null, updatedAt: stamp } };
    }
    attempts += 1;
    try {
      const visits = await adapter.getRecentVisits(clinic.id);
      const w = computeWait({ visits, now: cfg.now, windowMinutes: cfg.windowMinutes, minPatients: cfg.minPatients });
      return { ok: true, record: { clinicId: clinic.id, ...w, updatedAt: (sim.updatedAt ?? cfg.now).toISOString() } };
    } catch (e) {
      failures += 1;
      log('error', 'data source failure', { clinicId: clinic.id, error: e.message });
      return { ok: false, clinic };
    }
  }));

  const errorRecord = (id) => ({ clinicId: id, status: 'error', waitMinutes: null, patientsWaiting: null, updatedAt: stamp });
  const keepOrError = (id) => (previous?.[id] && previous[id].status !== 'error' ? previous[id] : errorRecord(id));
  const records = results.map((r) => (r.ok ? r.record : keepOrError(r.clinic.id)));

  if (attempts > 0 && failures === attempts) {
    if (previous) {
      log('error', 'Source unreachable for every clinic; keeping last good file', { file: path.basename(cfg.outputPath) });
    } else {
      writeAtomic(cfg.outputPath, JSON.stringify(records, null, 1) + '\n');
      log('error', 'Source unreachable for every clinic and no earlier file exists; wrote error records');
    }
    return 1;
  }
  writeAtomic(cfg.outputPath, JSON.stringify(records, null, 1) + '\n');
  log('info', 'waits written', { clinics: records.length, failures });
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runJob().then((code) => process.exit(code));
}
