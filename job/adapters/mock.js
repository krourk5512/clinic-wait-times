// Mock data source: realistic FAKE check-in and seen times. This is the only adapter in v1.
//
// Config (environment variables):
//   MOCK_SCENARIO            normal | closed | no_data | zero_wait | long_wait | stale | source_failure
//   MOCK_SCENARIO_OVERRIDES  per clinic, e.g. "CLINIC_02=closed,CLINIC_05=no_data"
//   MOCK_SEED                any text; changes the fake data
//   MOCK_TIMEZONE            zone used by the "closed" scenario (default America/New_York)
import { localParts } from '../lib/hours.js';

export const SCENARIOS = ['normal', 'closed', 'no_data', 'zero_wait', 'long_wait', 'stale', 'source_failure'];
const MIN = 60_000;

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseOverrides(text = '') {
  const map = {};
  for (const pair of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [id, scenario] = pair.split('=').map((s) => s.trim());
    map[id] = scenario;
  }
  return map;
}

export function createAdapter({ env = {}, now = new Date() } = {}) {
  const seed = env.MOCK_SEED ?? 'v1';
  const base = env.MOCK_SCENARIO || 'normal';
  const overrides = parseOverrides(env.MOCK_SCENARIO_OVERRIDES);
  const scenarioOf = (id) => overrides[id] ?? base;
  for (const s of [base, ...Object.values(overrides)]) {
    if (!SCENARIOS.includes(s)) throw new Error(`Unknown mock scenario "${s}". Use one of: ${SCENARIOS.join(', ')}`);
  }
  const iso = (ms) => new Date(ms).toISOString();

  /** Arrivals every 2-6 minutes since 3 hours before a 6-hour block start; each waits around `meanWait`. */
  function generate(clinicId, { meanWait, zero = false }) {
    const nowMs = now.getTime();
    const block = Math.floor(nowMs / (360 * MIN));
    const rand = prng(hash(`${seed}|${clinicId}|${block}`));
    const visits = [];
    for (let t = (block * 360 - 180) * MIN; t <= nowMs; t += (2 + rand() * 4) * MIN) {
      const wait = zero ? 0 : meanWait * (0.6 + 0.8 * rand()) * MIN;
      const seen = t + wait;
      if (seen >= nowMs - 60 * MIN) visits.push({ checkInAt: iso(t), seenAt: seen > nowMs ? null : iso(seen) });
    }
    return visits;
  }

  return {
    /** Interface method. Resolves to [{ checkInAt: ISO string, seenAt: ISO string | null }]. */
    async getRecentVisits(clinicId) {
      const nowMs = now.getTime();
      switch (scenarioOf(clinicId)) {
        case 'source_failure':
          throw new Error('MOCK_SOURCE_UNREACHABLE: simulated outage');
        case 'no_data':
          return [
            { checkInAt: iso(nowMs - 20 * MIN), seenAt: iso(nowMs - 8 * MIN) },
            { checkInAt: iso(nowMs - 25 * MIN), seenAt: iso(nowMs - 12 * MIN) },
            { checkInAt: iso(nowMs - 70 * MIN), seenAt: iso(nowMs - 45 * MIN) },
          ];
        case 'zero_wait':
          return generate(clinicId, { meanWait: 0, zero: true });
        case 'long_wait':
          return generate(clinicId, { meanWait: 70 });
        default:
          return generate(clinicId, { meanWait: 8 + (hash(`${seed}|${clinicId}`) % 33) });
      }
    },

    /**
     * Mock-only hook so scenarios can exercise the real hours and staleness logic:
     *  closed: pretend it is 03:00 at the clinic (the job then decides "closed" itself)
     *  stale:  stamp the record 20 minutes in the past, as if the job had stopped running
     */
    simulation(clinicId, nowDate) {
      const s = scenarioOf(clinicId);
      if (s === 'stale') return { updatedAt: new Date(nowDate.getTime() - 20 * MIN) };
      if (s === 'closed') return { localTime: threeAm(nowDate, env.MOCK_TIMEZONE || 'America/New_York') };
      return {};
    },
  };
}

function threeAm(date, timeZone) {
  for (let i = 0; i < 48; i++) {
    const d = new Date(date.getTime() - i * 30 * MIN);
    if (localParts(d, timeZone).hour === 3) return d;
  }
  return date;
}
