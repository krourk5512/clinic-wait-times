// Opening-hours logic. Hours are per weekday in the clinic's own IANA time zone.
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Weekday key ('mon'...) and minutes-since-midnight for `date` in `timeZone`. */
export function localParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: p.weekday.toLowerCase().slice(0, 3), hour: Number(p.hour), minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** True when the clinic is open at `date`. Opening time is inclusive, closing time exclusive. */
export function isOpenAt(clinic, date) {
  const { day, minutes } = localParts(date, clinic.timezone);
  if (!DAYS.includes(day)) return false;
  const span = clinic.hours?.[day];
  if (!span) return false;
  return minutes >= toMinutes(span[0]) && minutes < toMinutes(span[1]);
}
