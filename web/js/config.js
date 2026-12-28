// Page settings. Change values here; no other file needs editing.
export const config = {
  staleMinutes: 15, // data older than this shows the phone number instead of a wait
  longWaitMinutes: 60, // a wait this long or longer is flagged "Longer than usual"
  refreshMinutes: 5, // how often waits.json is re-fetched while the page is open
  clinicCount: 3, // how many of the closest clinics to show
  showPatientsWaiting: true, // DIAGNOSTIC: small "N waiting" line on each card. Set false to hide.
  demoNotice: 'Demo data: these are not real wait times.', // set to '' once real data is connected
};
