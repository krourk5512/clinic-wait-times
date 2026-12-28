# Data-source adapters

The job talks to the office system only through an adapter, so swapping the source later means
adding one file here and changing one environment variable (`ADAPTER=<file name without .js>`).

## Interface

An adapter is an ES module in this folder that exports `createAdapter({ env, now })` and returns an
object with one required method:

```js
getRecentVisits(clinicId)
// -> Promise<Array<{ checkInAt: string, seenAt: string | null }>>
```

- `clinicId` is the `id` from `web/data/clinics.json` (for example `CLINIC_01`).
- `checkInAt`: ISO 8601 time the patient checked in.
- `seenAt`: ISO 8601 time staff saw the patient, or `null` if the patient is still waiting.
- Return visits from at least the last 30 minutes (the configured window), plus anyone still waiting.
  Returning more history is fine; the job filters it.
- **Return times only.** Do not return names, patient IDs, conditions or any other field. The job
  ignores extra fields, but they should never leave the source in the first place.
- Throw (reject) if the source cannot be reached. The job then keeps that clinic's last good record
  and logs the failure.
- `env` is the environment-variable map. Read credentials from it, never from the repo.

## Mock adapter

`mock.js` is the only adapter in v1. It generates fake visits and can simulate scenarios
(`MOCK_SCENARIO`, `MOCK_SCENARIO_OVERRIDES`; see the header of `mock.js`). Its optional
`simulation()` hook is mock-only: a real adapter does not need it.

## Not built

There is no real adapter. When one is written it must also meet the privacy rule: nothing
patient-level leaves the job, and the published file holds one aggregate per clinic.
