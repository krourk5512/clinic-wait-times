// The wait-time rule. Pure functions: no I/O, no clock, so they are easy to test.

export function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * waitMinutes = median of (seenAt - checkInAt) for patients seen in the last `windowMinutes`.
 * Fewer than `minPatients` such patients gives status 'no_data'.
 * patientsWaiting = visits checked in but not yet seen.
 * Rows that make no sense (unparseable, seen before check-in, check-in in the future) are ignored.
 */
export function computeWait({ visits, now, windowMinutes, minPatients }) {
  const nowMs = now.getTime();
  const windowStart = nowMs - windowMinutes * 60_000;
  const waits = [];
  let patientsWaiting = 0;
  for (const v of visits) {
    const checkIn = Date.parse(v.checkInAt);
    if (!Number.isFinite(checkIn) || checkIn > nowMs) continue;
    if (v.seenAt == null) { patientsWaiting += 1; continue; }
    const seen = Date.parse(v.seenAt);
    if (!Number.isFinite(seen) || seen < checkIn || seen > nowMs) continue;
    if (seen >= windowStart) waits.push((seen - checkIn) / 60_000);
  }
  if (waits.length < minPatients) return { status: 'no_data', waitMinutes: null, patientsWaiting };
  return { status: 'open', waitMinutes: Math.round(median(waits)), patientsWaiting };
}
