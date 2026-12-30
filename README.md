# Clinic wait times (v1)

A mobile page that shows current wait times for the 3 closest clinics, fed by one cached file that a
scheduled job rewrites every 5 minutes. **All data is placeholder or mock.** No patient-level data
exists anywhere in the repo, the job output or the page.

```
web/   static page: index.html, theme.css (colours + fonts), styles.css, js/, data/
job/   Node script run every 5 minutes: adapters/, lib/, run.js
tests/ node:test unit tests + Playwright browser tests (the acceptance tests)
docs/decisions.md   design decisions and open wording
.github/workflows/update-waits.yml   scheduled publish (prepared, never run from here)
```

## Run locally

Requires Node 20 or newer.

```bash
npm install
npx playwright install chromium   # only needed for the browser tests
```

```bash
npm run job      # writes web/data/waits.json from the mock adapter
```

```bash
npm run serve    # http://127.0.0.1:8080
```

Try scenarios, for example one clinic closed and one with no data:

```bash
MOCK_SCENARIO_OVERRIDES="CLINIC_01=closed,CLINIC_02=no_data" npm run job
```

Scenarios: `normal closed no_data zero_wait long_wait stale source_failure` (`long_wait` just produces a large wait)
(`MOCK_SCENARIO` for all clinics, `MOCK_SCENARIO_OVERRIDES` per clinic).

## Tests

```bash
npm test            # everything
npm run test:unit   # no browser needed
npm run test:e2e    # Playwright acceptance tests
```

Acceptance tests are in `tests/e2e/acceptance.test.js` (AT1 to AT17) and `tests/unit/schema.test.js`.
The browser tests run the real job CLI and the real page. Only time is controlled.

## Configuration

Job (environment variables): `ADAPTER` (default `mock`), `WAIT_WINDOW_MINUTES` (30), `MIN_PATIENTS` (3),
`OUTPUT_PATH`, `CLINICS_PATH`. Test only: `JOB_NOW`, `MOCK_SEED`.
Page: `web/js/config.js` (stale minutes, refresh, patients-waiting diagnostic, demo notice).
Branding: edit only `web/theme.css`.

## Swap in real data

1. Replace `web/data/clinics.json` (id, name, address, phone, lat, lon, IANA timezone, weekly hours).
2. Replace `web/data/zips.json` with the full table (same shape: `{ "zips": { "02108": [lat, lon] } }`).
3. Write `job/adapters/<name>.js` implementing the interface in `job/adapters/README.md`
   (`getRecentVisits(clinicId)` returning check-in and seen times only), then set `ADAPTER=<name>`.
   Put any credentials in environment variables or GitHub secrets, never in the repo.
4. Clear `demoNotice` in `web/js/config.js`.

## Deploy (not done; for you to run)

The workflow is prepared. Nothing was pushed or deployed. With a **public repo on your personal
GitHub account** (free Actions and Pages):

1. Create the repo, push this folder.
2. Settings, Pages: set Source to **GitHub Actions**.
3. Settings, Secrets and variables, Actions, Variables: add `SITE_URL` = your Pages URL
   (for example `https://<user>.github.io/<repo>`).
4. Actions, "Update wait times": **Run workflow**, choosing how many days (default 2) the 5-minute
   schedule stays active. After that time scheduled runs exit in seconds and the data goes stale.
   Run it manually again to restart. This is a learning setup, not meant to run continuously.

Things to know: GitHub cron is best effort (runs can be late). GitHub also pauses schedules after
60 days without repository activity, which does not matter for this use. Review `docs/decisions.md` before sharing the URL.
