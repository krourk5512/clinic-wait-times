# Design decisions

Each entry: what was decided, and why. Items marked **PROPOSED WORDING** or **NEEDS YOUR CALL** are
yours to approve or change.

## Architecture

1. **Static page, vanilla HTML/CSS/JS, ES modules, no build step.** Smallest and cheapest to host and
   maintain. The page weighs about 25 KB including data. Pure logic is in `web/js/logic.js` so Node
   tests and the page run the same code.
2. **Publishing: the scheduled workflow deploys `web/` plus a fresh `waits.json` to GitHub Pages.**
   This replaces the "separate data branch" idea I mentioned earlier. Reasons: no commits at all (no
   8,600 commits a month), `waits.json` is served from the same origin as the page (no third-party
   host, which the privacy test enforces), and it is free on a public repo.
   The last good file comes from the live site (`curl` of the deployed `waits.json`). Needs a
   repo variable `SITE_URL`.
3. **`waits.json` is a plain JSON array of records with exactly the five contract fields.** No wrapper
   object, so there is nowhere for extra fields to hide. A schema test fails on any extra field.
4. **Failure handling is per clinic.** If one clinic's fetch fails, its last good record is kept (its
   `updatedAt` stays old, so it goes stale by itself) and the others refresh. If every clinic fails,
   the file is left untouched, the failure is logged and the job exits non-zero. That also stops the
   workflow before deploy. If there is no earlier file at all, error records are written so the page can
   explain. A clinic with no earlier record is written as `status: error`.
5. **Closed is decided by the job** from `hours` and `timezone` in `clinics.json`. Opening time is
   inclusive, closing time exclusive. A closed clinic needs no call to the data source.
6. **Wait rule details.** The 30-minute window includes its boundary. Rows that make no sense (seen before
   check-in, check-in in the future, unparseable) are ignored. The median is rounded to a whole
   minute. `patientsWaiting` counts visits with no seen time. For `no_data` it is still reported;
   for `closed` and `error` it is null.
7. **Mock adapter.** Deterministic for a given time and seed. Scenarios: normal, closed, no_data,
   zero_wait, long_wait, stale, source_failure, set globally (`MOCK_SCENARIO`) or per clinic
   (`MOCK_SCENARIO_OVERRIDES`). `closed` and `stale` use a mock-only `simulation()` hook, so the real
   hours and staleness logic still runs. `JOB_NOW` fixes the clock for tests.
8. **Dependencies:** none at runtime. `playwright` is a dev dependency only, for browser tests. It
   downloaded a Chromium build (about 103 MB) to your user cache.

## Page behaviour

9. **Stale data takes precedence over every other state.** After 15 minutes the card shows the phone
   number and "We can't reach this clinic's system right now", whatever the old status was. That one
   message serves both acceptance tests 5 and 9, because the file alone cannot say *why* data is old.
10. **Sorting reorders only the 3 closest.** By wait: ascending, with closed, no_data, error and stale
    clinics last (by distance).
11. **Wait range.** 0 shows "No wait". 1 to 7 shows "Under 10 min". Otherwise round to the nearest 5
    and show plus or minus 5 (25 shows "20–30 min"; 62 shows "55–65 min"). My earlier example of
    "60–70" for 62 was wrong; the rule you approved gives 55–65.
12. **Long wait:** 60 minutes or more (the median, before rounding) adds a "Longer than usual" label.
    Config: `longWaitMinutes`.
13. **Patients waiting** is shown as small muted text ("3 waiting") as a diagnostic. Hide it with
    `showPatientsWaiting: false` in `web/js/config.js`.
14. **Demo notice (added, not in the brief).** A banner reads "Demo data: these are not real wait
    times." Because v1 publishes fabricated waits on a public URL, I judged this safer. Remove it by
    setting `demoNotice` to `''`. **NEEDS YOUR CALL** if you want it gone.
15. **Location.** Requested automatically on load (the browser shows its own permission prompt). The page
    never sends it anywhere. A "Use a zip code instead" link is visible while waiting for the prompt.
    The zip table is fetched only when a zip is submitted. ZIP+4 is accepted; only the first five digits are used.
16. **Distances** are straight-line, in miles, to one decimal.

## Wording **PROPOSED WORDING**

- Stale/error: "We can't reach this clinic's system right now" + "Please call the clinic." (stale adds
  "The wait time we have is out of date.")
- No data: "No recent data, call the clinic"
- Closed: "Closed" + hours, for example "Mon–Fri 8:00 AM–6:00 PM · Sat 9:00 AM–1:00 PM · Sun closed"
- Zip: "We couldn't find that zip code" (unknown) and "Enter a 5-digit zip code." (malformed)
- Location failed: "We could not get your location. Enter a zip code to find clinics near you."
- Footer (added): "Your location stays on your device and is never sent anywhere. Wait times are estimates. In an emergency, call 911."

## Known limits

- **Client clock:** staleness uses the phone's clock. A badly wrong phone clock shows wrong ages.
- **Schedule expiry (learning exercise).** The 5-minute schedule only does work for a few days after a
  manual start (input `days`, default 2). The expiry time is stored in `run-until.txt` on the live site
  (no token or secret needed). Expired scheduled runs exit early, deploy nothing, and the data goes stale.
  GitHub cron is also best effort and can run late.
- **The median only counts patients already seen.** In a backlog it understates the wait; "N waiting"
  helps spot that.
- **Not built, by your decision:** the 25%-above-others rule (it conflicts with always showing the
  3 closest), alerts, reports, manual entry, notifications, accounts.
- **Placeholder geography.** `clinics.json` coordinates are approximate town centres. `zips.json` is
  about 186 approximate zip-area centres for Eastern MA and Southern NH. Neither is authoritative.
