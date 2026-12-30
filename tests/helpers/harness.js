// Shared test helpers: run the real job CLI, serve the real page, drive a real browser.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../scripts/serve.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Tuesday 10:00 in America/New_York (EST, UTC-5), well inside every placeholder clinic's hours.
export const NOW = new Date('2026-03-03T15:00:00Z');
export const minutes = (n) => n * 60_000;
export const BOSTON = { latitude: 42.3601, longitude: -71.0589 };

export function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'waits-test-'));
}

/** Run `node job/run.js` exactly as the scheduler would. */
export function runJobCli(env = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'job', 'run.js')], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, ADAPTER: 'mock', ...env },
    encoding: 'utf8',
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Run the job once into a fresh temp folder and return the output path. */
export function produceWaits({ now = NOW, overrides = '', scenario = 'normal', outDir = tmpDir() } = {}) {
  const outputPath = path.join(outDir, 'waits.json');
  const r = runJobCli({
    OUTPUT_PATH: outputPath,
    JOB_NOW: now.toISOString(),
    MOCK_SCENARIO: scenario,
    MOCK_SCENARIO_OVERRIDES: overrides,
  });
  return { outputPath, ...r };
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** Start the real static page server with waits.json served from `waitsPath`. */
export async function startSite(waitsPath) {
  const server = createServer({ overrides: waitsPath ? { '/data/waits.json': waitsPath } : {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => server.close(r)) };
}

/**
 * Open the page in headless Chromium.
 * opts.geolocation: { latitude, longitude } to grant location, or omit to leave it denied.
 * opts.pageNow: Date the page should believe it is.
 */
export async function withPage(opts, fn) {
  const { chromium } = await import('playwright');
  const site = await startSite(opts.waitsPath);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({
      viewport: opts.viewport ?? { width: 360, height: 740 },
      ...(opts.geolocation ? { geolocation: opts.geolocation, permissions: ['geolocation'] } : {}),
    });
    const page = await ctx.newPage();
    const requests = [];
    page.on('request', (req) => requests.push({ url: req.url(), method: req.method(), body: req.postData() }));
    const responses = [];
    page.on('response', async (res) => {
      try { responses.push({ url: res.url(), bytes: (await res.body()).length }); } catch { /* aborted */ }
    });
    if (opts.noGeolocationApi) await page.addInitScript(() => { delete Navigator.prototype.geolocation; });
    if (opts.installClockAt) await page.clock.install({ time: opts.installClockAt });
    else if (opts.pageNow) await page.clock.setFixedTime(opts.pageNow);
    if (opts.setup) await opts.setup(page); // e.g. page.route(...) to delay or fail a request
    await page.goto(site.url);
    return await fn({ page, ctx, requests, responses, site });
  } finally {
    await browser.close();
    await site.close();
  }
}

export const cards = (page) => page.locator('[data-clinic-id]');
