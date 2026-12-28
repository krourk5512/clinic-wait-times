// All configuration comes from environment variables. Nothing secret is needed in v1.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const int = (v, d) => (v === undefined || v === '' ? d : Number(v));

export function loadConfig(env = process.env) {
  const now = env.JOB_NOW ? new Date(env.JOB_NOW) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('JOB_NOW is not a valid date');
  const cfg = {
    windowMinutes: int(env.WAIT_WINDOW_MINUTES, 30),
    minPatients: int(env.MIN_PATIENTS, 3),
    outputPath: path.resolve(ROOT, env.OUTPUT_PATH || 'web/data/waits.json'),
    clinicsPath: path.resolve(ROOT, env.CLINICS_PATH || 'web/data/clinics.json'),
    adapter: env.ADAPTER || 'mock',
    now,
  };
  for (const k of ['windowMinutes', 'minPatients']) {
    if (!Number.isFinite(cfg[k]) || cfg[k] < 0) throw new Error(`${k} must be a non-negative number`);
  }
  return cfg;
}
