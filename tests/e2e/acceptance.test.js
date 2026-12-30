// Browser acceptance tests. They run the real job (mock adapter) and the real page.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NOW, BOSTON, minutes, ROOT, produceWaits, runJobCli, withPage, cards, readJson } from '../helpers/harness.js';

const PAGE_NOW = new Date(NOW.getTime() + minutes(2));
const PHONE_01 = '(617) 555-0101';
const NO_REACH = "We can't reach this clinic's system right now";
const COMPLIANCE = 'Your location stays on your device. If you open directions, Google Maps may use it. Wait times are estimates. In an emergency, call 911.';
const UNAVAILABLE = 'Wait times are unavailable right now. Please call your clinic. In an emergency, call 911.';
const MAPS_PREFIX = 'https://www.google.com/maps/dir/?api=1&destination=';

before(async () => {
  try { await import('playwright'); } catch { throw new Error('Playwright is not installed: run npm install && npx playwright install chromium'); }
});

const granted = (waits, extra = {}) => ({ geolocation: BOSTON, waitsPath: waits.outputPath, pageNow: PAGE_NOW, ...extra });
const denied = (waits, extra = {}) => ({ waitsPath: waits.outputPath, pageNow: PAGE_NOW, ...extra });
const card = (page, id) => page.locator(`[data-clinic-id="${id}"]`);
const sortBtn = (page, name) => page.getByRole('button', { name, exact: true });
const ids = (page) => cards(page).evaluateAll((els) => els.map((e) => e.dataset.clinicId));

test('AT1a: with location granted, the nearest clinic wait is visible on load, no tap or form', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.match(await card(page, 'CLINIC_01').locator('.card__headline').innerText(), /min|No wait/);
    assert.equal(await page.locator('#zip-form').isVisible(), false);
  });
});

test('AT1b: with location unavailable, waits show after a zip code and one submit', async () => {
  const waits = produceWaits();
  for (const noApi of [false, true]) {
    await withPage(denied(waits, { noGeolocationApi: noApi }), async ({ page }) => {
      await page.locator('#zip-form').waitFor();
      assert.equal(await cards(page).count(), 0);
      assert.equal(await page.locator('#status').innerText(), "We couldn't get your location. Enter your zip code to see clinics near you.");
      assert.equal(await page.getByLabel('Zip code').getAttribute('placeholder'), 'For example, 01844');
      await page.getByText('We use your zip code only to sort the list. It stays on your device.').waitFor();
      await page.getByLabel('Zip code').fill('02108');
      await page.getByRole('button', { name: 'Show clinics' }).click();
      await card(page, 'CLINIC_01').waitFor();
      assert.match(await card(page, 'CLINIC_01').locator('.card__headline').innerText(), /min|No wait/);
    });
  }
});

test('AT2: exactly the 3 closest, each with name, distance, wait and updated-ago', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.equal(await page.locator('#status').innerText(), 'Showing the 3 clinics closest to you.');
    assert.deepEqual((await ids(page)).sort(), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
    for (const id of await ids(page)) {
      const c = card(page, id);
      assert.equal(await c.locator('.card__name').innerText(), id);
      assert.match(await c.locator('.card__distance').innerText(), /^\d+(\.\d)? mi$/);
      assert.match(await c.locator('.card__headline').innerText(), /min|No wait/);
      assert.match(await c.locator('.card__updated').innerText(), /^Updated (just now|\d+ min ago)$/);
      assert.match(await c.locator('.card__waiting').innerText(), /^\d+ waiting$/);
      assert.equal(await c.locator('a.card__directions').count(), 1);
    }
  });
});

test('AT1c: "Use a zip code instead" switches a located patient to zip entry', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    await page.getByRole('button', { name: 'Use a zip code instead' }).click();
    await page.locator('#zip-form').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'zip');
    assert.equal(await page.locator('#use-zip').isVisible(), false);
    await page.locator('#zip').fill('03101');
    await page.getByRole('button', { name: 'Show clinics' }).click();
    await page.getByText('Showing the 3 clinics closest to zip 03101.').waitFor();
  });
});

test('AT3: a valid zip shows the 3 closest; an unknown zip shows the message and no list', async () => {
  const waits = produceWaits();
  await withPage(denied(waits), async ({ page }) => {
    await page.getByLabel('Zip code').fill('03101'); // Manchester NH
    await page.getByRole('button', { name: 'Show clinics' }).click();
    await card(page, 'CLINIC_12').waitFor();
    assert.equal(await cards(page).count(), 3);
    assert.ok((await ids(page)).includes('CLINIC_12'));
    assert.equal(await page.locator('#status').innerText(), 'Showing the 3 clinics closest to zip 03101.');
    await page.getByLabel('Zip code').fill('99999');
    await page.getByRole('button', { name: 'Show clinics' }).click();
    await page.getByText("We couldn't find that zip code. Check it and try again.").waitFor();
    assert.equal(await cards(page).count(), 0);
  });
});

test('AT4: default is wait time; the sort control orders by wait with closed, no_data, error last', async () => {
  const a = produceWaits({ overrides: 'CLINIC_01=closed,CLINIC_02=long_wait,CLINIC_03=zero_wait' });
  await withPage(granted(a), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.equal(await sortBtn(page, 'Wait time').getAttribute('aria-pressed'), 'true');
    assert.equal(await sortBtn(page, 'Distance').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await ids(page), ['CLINIC_03', 'CLINIC_02', 'CLINIC_01']);
    await sortBtn(page, 'Distance').click();
    assert.deepEqual(await ids(page), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
    assert.equal(await sortBtn(page, 'Distance').getAttribute('aria-pressed'), 'true');
    await sortBtn(page, 'Wait time').click();
    assert.deepEqual(await ids(page), ['CLINIC_03', 'CLINIC_02', 'CLINIC_01']);
  });
  const b = produceWaits({ overrides: 'CLINIC_01=no_data,CLINIC_02=source_failure' });
  await withPage(granted(b), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.deepEqual(await ids(page), ['CLINIC_03', 'CLINIC_01', 'CLINIC_02']);
  });
});

test('AT4b: the selected sort is not shown by colour alone (bold plus a check mark); the other has none', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const state = () => page.evaluate(() => [...document.querySelectorAll('#sort button')].map((b) => ({
      text: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'),
      weight: Number(getComputedStyle(b).fontWeight), check: b.querySelector('svg') && getComputedStyle(b.querySelector('svg')).display !== 'none',
    })));
    let [wt, dist] = await state();
    assert.deepEqual([wt.text, wt.pressed, wt.check, wt.weight >= 700], ['Wait time', 'true', true, true]);
    assert.deepEqual([dist.text, dist.pressed, dist.check, dist.weight < 700], ['Distance', 'false', false, true]);
    await sortBtn(page, 'Distance').click();
    [wt, dist] = await state();
    assert.deepEqual([wt.pressed, wt.check, dist.pressed, dist.check], ['false', false, 'true', true]);
  });
});

test('AT5: data older than 15 minutes shows the phone number instead of a wait time', async () => {
  const waits = produceWaits();
  await withPage(granted(waits, { pageNow: new Date(NOW.getTime() + minutes(16)) }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const c = card(page, 'CLINIC_01');
    assert.equal(await c.getAttribute('data-kind'), 'stale');
    assert.match(await c.locator('.card__phone').innerText(), /555-0101/);
    assert.match(await c.innerText(), /Wait time unavailable/);
    assert.match(await c.innerText(), /Please call the clinic/);
    assert.match(await c.locator('.card__updated').innerText(), /^Last updated \d+ min ago$/);
    assert.doesNotMatch(await c.innerText(), /\d+–\d+ min|No wait/);
  });
  await withPage(granted(waits, { pageNow: new Date(NOW.getTime() + minutes(15)) }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.equal(await card(page, 'CLINIC_01').getAttribute('data-kind'), 'wait'); // exactly 15 is still fresh
  });
});

test('AT6: a closed clinic shows Closed and its hours', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=closed' });
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const text = await card(page, 'CLINIC_01').innerText();
    assert.match(text, /Closed/);
    assert.match(text, /8:00 AM/);
    assert.doesNotMatch(text, /\d+–\d+ min/);
  });
});

test('AT7: no_data shows the no-data message and phone number', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=no_data' });
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const c = card(page, 'CLINIC_01');
    assert.match(await c.innerText(), /No recent data/);
    assert.match(await c.innerText(), /Please call the clinic/);
    assert.match(await c.locator('.card__phone').innerText(), /555-0101/);
  });
});

test('AT8: a zero-minute wait shows No wait', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=zero_wait' });
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.equal(await card(page, 'CLINIC_01').locator('.card__headline').innerText(), 'No wait');
  });
});

test('AT9: source unreachable keeps the last good file, logs it, and the page explains once stale', async () => {
  const good = produceWaits();
  const before = fs.readFileSync(good.outputPath);
  const failed = runJobCli({
    OUTPUT_PATH: good.outputPath,
    JOB_NOW: new Date(NOW.getTime() + minutes(5)).toISOString(),
    MOCK_SCENARIO: 'source_failure',
  });
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /source/i);
  assert.ok(before.equals(fs.readFileSync(good.outputPath)), 'last good file was kept');
  // Five minutes later the data is still fresh enough to show...
  await withPage(granted(good, { pageNow: new Date(NOW.getTime() + minutes(7)) }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.equal(await card(page, 'CLINIC_01').getAttribute('data-kind'), 'wait');
  });
  // ...and once it is more than 15 minutes old the page says why and gives the phone number.
  await withPage(granted(good, { pageNow: new Date(NOW.getTime() + minutes(20)) }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const c = card(page, 'CLINIC_01');
    assert.ok((await c.innerText()).includes('Wait time unavailable'));
    assert.match(await c.locator('.card__phone').innerText(), /555-0101/);
  });
});

test('AT9b: a clinic written as status error shows the descriptive message and phone', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=source_failure' });
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.ok((await card(page, 'CLINIC_01').innerText()).includes(NO_REACH));
    assert.match(await card(page, 'CLINIC_01').locator('.card__phone').innerText(), /555-0101/);
  });
});

test('page refreshes waits.json every 5 minutes while open', async () => {
  const waits = produceWaits();
  await withPage(granted(waits, { pageNow: undefined, installClockAt: PAGE_NOW }), async ({ page, requests }) => {
    await card(page, 'CLINIC_01').waitFor();
    const count = () => requests.filter((r) => r.url.includes('/data/waits.json')).length;
    assert.equal(count(), 1);
    await page.clock.fastForward('04:30');
    assert.equal(count(), 1, 'no refresh before 5 minutes');
    await page.clock.fastForward('00:40');
    for (let i = 0; i < 50 && count() < 2; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(count(), 2);
  });
});

test('AT10: privacy. No request carries coordinates or the zip; no third-party host; no cookies', async () => {
  const waits = produceWaits();
  const SECRETS = ['42.3601', '71.0589', '42.36', '71.05', '02108'];
  const check = async ({ requests, ctx, site }) => {
    const origin = new URL(site.url).origin;
    for (const r of requests) {
      assert.ok(r.url.startsWith(origin), `third-party request: ${r.url}`);
      assert.equal(r.method, 'GET');
      assert.equal(r.body, null);
      for (const s of SECRETS) assert.ok(!r.url.includes(s), `${s} leaked in ${r.url}`);
    }
    assert.deepEqual(await ctx.cookies(), []);
  };
  await withPage(granted(waits), async (h) => {
    await cards(h.page).first().waitFor();
    await check(h);
  });
  await withPage(denied(waits), async (h) => {
    await h.page.getByLabel('Zip code').fill('02108');
    await h.page.getByRole('button', { name: 'Show clinics' }).click();
    await cards(h.page).first().waitFor();
    await check(h);
  });
  for (const f of ['index.html', 'js/app.js', 'js/logic.js', 'js/config.js', 'theme.css', 'styles.css']) {
    // The only absolute URL allowed is the Google Maps directions link (a link the patient taps, never a page request).
    const src = fs.readFileSync(path.join(ROOT, 'web', f), 'utf8').split(MAPS_PREFIX).join('');
    assert.doesNotMatch(src, /https?:\/\//, `${f} references an absolute URL`);
    assert.doesNotMatch(src, /document\.cookie|localStorage|sessionStorage|sendBeacon|XMLHttpRequest/, f);
  }
});

test('AT11a: page weight is under 200 KB (everything it loads, and everything in web/)', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page, responses }) => {
    await card(page, 'CLINIC_01').waitFor();
    const loaded = responses.reduce((n, r) => n + r.bytes, 0);
    assert.ok(loaded < 200 * 1024, `loaded ${loaded} bytes`);
  });
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [fs.statSync(path.join(d, e.name)).size]);
  assert.ok(walk(path.join(ROOT, 'web')).reduce((a, b) => a + b, 0) < 200 * 1024);
});

test('AT11b: usable at 360 px: no sideways scroll, thumb-sized controls', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=no_data' });
  await withPage(granted(waits, { viewport: { width: 360, height: 740 } }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const m = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll('button, a[href], input')]
        .filter((e) => e.offsetParent !== null && !e.closest('.visually-hidden'))
        .map((e) => ({ t: e.tagName + ':' + (e.textContent || e.id).trim().slice(0, 20), h: e.getBoundingClientRect().height }))
        .filter((x) => x.h < 44),
    }));
    assert.ok(m.overflow <= 0, `horizontal overflow ${m.overflow}px`);
    assert.deepEqual(m.small, []);
  });
  await withPage(denied(waits, { viewport: { width: 360, height: 740 } }), async ({ page }) => {
    await page.locator('#zip-form').waitFor();
    const h = await page.evaluate(() => [...document.querySelectorAll('#zip-form input, #zip-form button')].map((e) => e.getBoundingClientRect().height));
    assert.ok(h.every((x) => x >= 44), String(h));
  });
});

const contrastScan = () => {
  const parse = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c.length === 3 || c[3] > 0) return c;
    }
    return [255, 255, 255];
  };
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    const fg = parse(cs.color);
    const L1 = lum(fg), L2 = lum(bgOf(el));
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(cs.fontSize);
    const large = px >= 24 || (px >= 18.66 && Number(cs.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) bad.push(`${el.className || el.tagName}: ${ratio.toFixed(2)}`);
  }
  return bad;
};

test('AT11c: text meets WCAG AA contrast in every state', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=closed,CLINIC_02=long_wait,CLINIC_03=source_failure' });
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.deepEqual(await page.evaluate(contrastScan), []);
  });
  const w2 = produceWaits({ overrides: 'CLINIC_01=no_data,CLINIC_02=zero_wait' });
  await withPage(granted(w2, { pageNow: new Date(NOW.getTime() + minutes(20)) }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.deepEqual(await page.evaluate(contrastScan), []);
  });
  await withPage(denied(waits), async ({ page }) => {
    await page.getByLabel('Zip code').fill('99999');
    await page.getByRole('button', { name: 'Show clinics' }).click();
    await page.getByText("We couldn't find that zip code. Check it and try again.").waitFor();
    assert.deepEqual(await page.evaluate(contrastScan), []);
  });
});

test('AT11d: reduced motion respected; all colours and fonts live in theme.css', () => {
  const styles = fs.readFileSync(path.join(ROOT, 'web/styles.css'), 'utf8');
  const theme = fs.readFileSync(path.join(ROOT, 'web/theme.css'), 'utf8');
  assert.match(styles, /prefers-reduced-motion:\s*reduce/);
  assert.doesNotMatch(styles, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, 'styles.css has a literal colour');
  assert.doesNotMatch(styles, /font-family\s*:(?!\s*var\()/, 'styles.css has a literal font');
  assert.match(theme, /--color-/);
  assert.match(theme, /--font-/);
  // Fonts are named in a stack only: no proprietary font files are bundled or downloaded.
  assert.match(theme, /"Avant Garde for Salesforce"/);
  assert.match(theme, /"Salesforce Sans"/);
  assert.doesNotMatch(styles + theme, /@font-face|url\(/);
  const files = fs.readdirSync(path.join(ROOT, 'web'), { recursive: true });
  assert.deepEqual(files.filter((f) => /\.(woff2?|ttf|otf|eot)$/i.test(f)), []);
});

test('AT12: Directions opens Google Maps in a new tab, destination only, with the clinic in its accessible name', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page, requests }) => {
    await card(page, 'CLINIC_01').waitFor();
    const clinics = readJson(path.join(ROOT, 'web/data/clinics.json'));
    for (const id of await ids(page)) {
      const a = card(page, id).locator('a.card__directions');
      const href = new URL(await a.getAttribute('href'));
      const clinic = clinics.find((c) => c.id === id);
      assert.equal(href.origin + href.pathname, 'https://www.google.com/maps/dir/');
      assert.equal(href.searchParams.get('destination'), `${clinic.lat},${clinic.lon}`);
      assert.equal([...href.searchParams.keys()].some((k) => /origin|start|saddr/i.test(k)), false, 'no starting point');
      assert.equal(await a.getAttribute('target'), '_blank');
      assert.match(await a.getAttribute('rel'), /noopener/);
      assert.match(await a.getAttribute('aria-label'), new RegExp(`Directions.*${id}`));
      assert.ok((await a.boundingBox()).height >= 44);
    }
    assert.equal(requests.some((r) => r.url.includes('google.com')), false, 'rendering the link makes no request');
  });
});

test('AT13: loading state, then the list-unavailable state when waits.json cannot load, then recovery', async () => {
  const waits = produceWaits();
  // Loading: waits.json is held back.
  let release;
  const gate = new Promise((r) => { release = r; });
  await withPage(granted(waits, { setup: (p) => p.route('**/data/waits.json', async (route) => { await gate; await route.continue(); }) }), async ({ page }) => {
    await page.locator('#status').waitFor();
    assert.equal(await page.locator('#status').innerText(), 'Finding clinics near you');
    assert.equal(await cards(page).count(), 0);
    release();
    await card(page, 'CLINIC_01').waitFor();
  });
  // Unavailable, then recovered by the next 5-minute refresh.
  await withPage(granted(waits, {
    pageNow: undefined, installClockAt: PAGE_NOW,
    setup: (p) => p.route('**/data/waits.json', (route) => route.abort()),
  }), async ({ page }) => {
    await page.getByText(UNAVAILABLE, { exact: true }).waitFor();
    assert.equal(await cards(page).count(), 0);
    assert.equal(await page.locator('#sort').isVisible(), false);
    await page.unroute('**/data/waits.json');
    await page.clock.fastForward('05:10');
    await card(page, 'CLINIC_01').waitFor();
    assert.equal(await page.getByText(UNAVAILABLE, { exact: true }).isVisible(), false, 'message clears once data loads');
  });
});

test('AT14: a refresh updates cards in place: same elements, scroll position and chosen sort kept, change announced politely', async () => {
  const waits = produceWaits();
  await withPage(granted(waits, { pageNow: undefined, installClockAt: PAGE_NOW, viewport: { width: 360, height: 360 } }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    await sortBtn(page, 'Distance').click();
    await page.evaluate(() => {
      window.scrollTo(0, 120);
      window.__kept = [...document.querySelectorAll('[data-clinic-id]')];
      window.__y = window.scrollY;
    });
    assert.ok(await page.evaluate(() => window.__y) > 0, 'page is scrollable');
    const live = page.locator('[aria-live=polite]:not(#status)');
    assert.equal(await live.count(), 1);
    // A fresher file in which CLINIC_01 now has a long wait.
    produceWaits({ now: new Date(NOW.getTime() + minutes(5)), outDir: path.dirname(waits.outputPath), overrides: 'CLINIC_01=long_wait' });
    await page.clock.fastForward('05:10');
    await page.waitForFunction(() => document.getElementById('live').textContent.includes('CLINIC_01'));
    const after = await page.evaluate(() => ({
      same: [...document.querySelectorAll('[data-clinic-id]')].every((el, i) => el === window.__kept[i]),
      y: window.scrollY, kept: window.__y,
      pressed: document.querySelector('#sort [aria-pressed=true]').textContent.trim(),
    }));
    assert.deepEqual(after, { same: true, y: after.kept, kept: 120, pressed: 'Distance' });
  });
});

test('AT14b: the updated time recalculates every minute', async () => {
  const waits = produceWaits();
  await withPage(granted(waits, { pageNow: undefined, installClockAt: PAGE_NOW }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const updated = () => card(page, 'CLINIC_01').locator('.card__updated').innerText();
    assert.equal(await updated(), 'Updated 2 min ago');
    await page.clock.fastForward('01:05');
    assert.equal(await updated(), 'Updated 3 min ago');
  });
});

test('AT15: keyboard and focus: sort, zip field and every Directions link are reachable; focus ring is 3px', async () => {
  const waits = produceWaits();
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const seen = new Set();
    let ring = null;
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const e = document.activeElement;
        return { label: e.getAttribute('aria-label') || e.textContent.trim(), ring: getComputedStyle(e).outlineWidth, style: getComputedStyle(e).outlineStyle };
      });
      seen.add(info.label);
      ring ??= info;
    }
    for (const want of ['Wait time', 'Distance']) assert.ok(seen.has(want), `${want} not reachable`);
    for (const id of await ids(page)) assert.ok(seen.has(`Directions to ${id}`), `Directions to ${id} not reachable`);
    assert.equal(ring.ring, '3px');
    assert.notEqual(ring.style, 'none');
    // The sort control works from the keyboard.
    await sortBtn(page, 'Distance').focus();
    await page.keyboard.press('Enter');
    assert.equal(await sortBtn(page, 'Distance').getAttribute('aria-pressed'), 'true');
  });
  await withPage(denied(waits), async ({ page }) => {
    await page.locator('#zip-form').waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'zip');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Show clinics');
  });
});

test('AT16: compliance text is exact and always shown; nothing renders below 14 px; works at 200% zoom', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=no_data' });
  const smallText = () => [...document.querySelectorAll('body *')]
    .filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
    .map((e) => ({ t: (e.className || e.tagName) + ':' + e.textContent.trim().slice(0, 24), px: parseFloat(getComputedStyle(e).fontSize) }))
    .filter((x) => x.px < 14);
  for (const [opts, wait] of [[granted(waits), (p) => card(p, 'CLINIC_01').waitFor()], [denied(waits), (p) => p.locator('#zip-form').waitFor()]]) {
    await withPage(opts, async ({ page }) => {
      await wait(page);
      assert.equal(await page.locator('footer').innerText(), COMPLIANCE);
      assert.deepEqual(await page.evaluate(smallText), []);
    });
  }
  // 200% zoom of a 360 px phone is a 180 px layout viewport.
  await withPage(granted(waits, { viewport: { width: 180, height: 740 } }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0);
  });
  await withPage(denied(waits, { viewport: { width: 180, height: 740 } }), async ({ page }) => {
    await page.locator('#zip-form').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0);
  });
});

test('AT17: closed and distance-sort states match the design: Closed shows hours, N waiting shows for No wait', async () => {
  const waits = produceWaits({ overrides: 'CLINIC_01=closed,CLINIC_02=no_data,CLINIC_03=zero_wait' });
  await withPage(granted(waits), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    await sortBtn(page, 'Distance').click();
    assert.deepEqual(await ids(page), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
    assert.match(await card(page, 'CLINIC_01').innerText(), /Closed[\s\S]*8:00 AM/);
    assert.match(await card(page, 'CLINIC_02').innerText(), /No recent data[\s\S]*Please call the clinic[\s\S]*555-0102/);
    assert.match(await card(page, 'CLINIC_03').innerText(), /No wait[\s\S]*Updated[\s\S]*0 waiting/);
  });
});
