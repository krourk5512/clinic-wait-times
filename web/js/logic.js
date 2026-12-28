// Pure page logic. No DOM, no network: the same file is unit-tested in Node and used by the page.
const EARTH_RADIUS_MILES = 3958.8;
const NO_REACH = "We can't reach this clinic's system right now";
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_LABELS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

const rad = (d) => (d * Math.PI) / 180;

/** Straight-line (great-circle) distance in miles between {lat, lon} points. */
export function haversineMiles(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The `count` closest clinics to `origin`, nearest first. */
export function nearestClinics(origin, clinics, count = 3) {
  return clinics
    .map((clinic) => ({ clinic, distanceMiles: haversineMiles(origin, clinic) }))
    .sort((a, b) => a.distanceMiles - b.distanceMiles || a.clinic.id.localeCompare(b.clinic.id))
    .slice(0, count);
}

export const formatDistance = (miles) => `${miles.toFixed(1)} mi`;

/** 0 -> "No wait"; 1-7 -> "Under 10 min"; otherwise nearest 5 minutes, plus or minus 5. */
export function formatWaitRange(minutes) {
  if (minutes <= 0) return 'No wait';
  if (minutes < 8) return 'Under 10 min';
  const mid = Math.round(minutes / 5) * 5;
  return `${mid - 5}–${mid + 5} min`;
}

export function formatAgo(updatedAt, now) {
  const mins = Math.floor((now.getTime() - Date.parse(updatedAt)) / 60_000);
  return mins < 1 ? 'Updated just now' : `Updated ${mins} min ago`;
}

function clock12(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Mon–Fri 8:00 AM–6:00 PM · Sat 9:00 AM–1:00 PM · Sun closed" */
export function formatHours(hours) {
  const label = (d) => (hours[d] ? `${clock12(hours[d][0])}–${clock12(hours[d][1])}` : 'closed');
  const groups = [];
  for (const d of DAY_KEYS) {
    const last = groups[groups.length - 1];
    if (last && label(last.days.at(-1)) === label(d)) last.days.push(d);
    else groups.push({ days: [d] });
  }
  return groups
    .map((g) => {
      const days = g.days.length > 1 ? `${DAY_LABELS[g.days[0]]}–${DAY_LABELS[g.days.at(-1)]}` : DAY_LABELS[g.days[0]];
      return `${days} ${label(g.days[0])}`;
    })
    .join(' · ');
}

/** Look a zip code up in the bundled table. Returns {lat, lon} or null. */
export function lookupZip(zips, input) {
  const m = /^(\d{5})(-\d{4})?$/.exec(String(input).trim());
  if (!m || !Object.hasOwn(zips, m[1])) return null;
  const [lat, lon] = zips[m[1]];
  return { lat, lon };
}

export const isZipFormat = (input) => /^(\d{5})(-\d{4})?$/.test(String(input).trim());

/**
 * Turn one clinic plus its wait record into everything the card needs to show.
 * `wait` is the waits.json record, or undefined if there is none.
 */
export function buildCard({ clinic, distanceMiles }, wait, now, cfg) {
  const card = {
    id: clinic.id,
    name: clinic.name,
    distanceMiles,
    distanceText: formatDistance(distanceMiles),
    kind: 'error',
    headline: NO_REACH,
    detail: 'Please call the clinic.',
    phone: clinic.phone,
    updatedText: wait ? formatAgo(wait.updatedAt, now) : '',
    longWait: false,
    diagnostic: null,
    sortRank: Number.POSITIVE_INFINITY,
  };
  if (!wait) return card;

  const ageMinutes = (now.getTime() - Date.parse(wait.updatedAt)) / 60_000;
  if (!Number.isFinite(ageMinutes) || ageMinutes > cfg.staleMinutes) {
    return { ...card, kind: 'stale', detail: 'The wait time we have is out of date. Please call the clinic.' };
  }
  const waiting = () =>
    cfg.showPatientsWaiting && Number.isFinite(wait.patientsWaiting) ? `${wait.patientsWaiting} waiting` : null;

  if (wait.status === 'closed') {
    return { ...card, kind: 'closed', headline: 'Closed', detail: formatHours(clinic.hours), phone: null };
  }
  if (wait.status === 'no_data') {
    return { ...card, kind: 'noData', headline: 'No recent data, call the clinic', detail: '', diagnostic: waiting() };
  }
  if (wait.status === 'open' && Number.isFinite(wait.waitMinutes)) {
    return {
      ...card,
      kind: wait.waitMinutes === 0 ? 'noWait' : 'wait',
      headline: formatWaitRange(wait.waitMinutes),
      detail: '',
      phone: null,
      longWait: wait.waitMinutes >= cfg.longWaitMinutes,
      diagnostic: waiting(),
      sortRank: wait.waitMinutes,
    };
  }
  return card; // status 'error' or anything unexpected
}

/** 'distance' keeps the order given; 'wait' sorts by wait, with every non-wait card last (by distance). */
export function orderCards(cards, mode) {
  const byDistance = [...cards].sort((a, b) => a.distanceMiles - b.distanceMiles);
  if (mode !== 'wait') return byDistance;
  return byDistance.sort((a, b) => {
    const ra = Number.isFinite(a.sortRank) ? a.sortRank : 1e9;
    const rb = Number.isFinite(b.sortRank) ? b.sortRank : 1e9;
    return ra - rb;
  });
}
