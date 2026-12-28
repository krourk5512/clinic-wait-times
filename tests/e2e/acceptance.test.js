// Browser acceptance tests. They run the real job (mock adapter) and the real page.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NOW, BOSTON, minutes, ROOT, produceWaits, runJobCli, withPage, cards } from '../helpers/harness.js';

const PAGE_NOW = new Date(NOW.getTime() + minutes(2));
const PHONE_01 = '(617) 555-0101';
const NO_REACH = "We can't reach this clinic's system right now";

before(async () => {
  try { await import('playwright'); } catch { throw new Error('Playwright is not installed: run npm install && npx playwright install chromium'); }
});

const granted = (waits, extra = {}) => ({ geolocation: BOSTON, waitsPath: waits.outputPath, pageNow: PAGE_NOW, ...extra });
const denied = (waits, extra = {}) => ({ waitsPath: waits.outputPath, pageNow: PAGE_NOW, ...extra });
const card = (page, id) => page.locator(`[data-clinic-id="${id}"]`);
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
    assert.deepEqual(await ids(page), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
    for (const id of await ids(page)) {
      const c = card(page, id);
      assert.equal(await c.locator('.card__name').innerText(), id);
      assert.match(await c.locator('.card__distance').innerText(), /^\d+(\.\d)? mi$/);
      assert.match(await c.locator('.card__headline').innerText(), /min|No wait/);
      assert.match(await c.locator('.card__updated').innerText(), /^Updated (just now|\d+ min ago)$/);
    }
  });
});

test('AT3: a valid zip shows the 3 closest; an unknown zip shows the message and no list', async () => {
  const waits = produceWaits();
  await withPage(denied(waits), async ({ page }) => {
    await page.getByLabel('Zip code').fill('03101'); // Manchester NH
    await page.getByRole('button', { name: 'Show clinics' }).click();
    await card(page, 'CLINIC_12').waitFor();
    assert.equal(await cards(page).count(), 3);
    assert.equal((await ids(page))[0], 'CLINIC_12');
    await page.getByLabel('Zip code').fill('99999');
    await page.getByRole('button', { name: 'Show clinics' }).click();
    await page.getByText("We couldn't find that zip code").waitFor();
    assert.equal(await cards(page).count(), 0);
  });
});

test('AT4: default is distance; sort control orders by wait with closed, no_data, error last', async () => {
  const a = produceWaits({ overrides: 'CLINIC_01=closed,CLINIC_02=long_wait,CLINIC_03=zero_wait' });
  await withPage(granted(a), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    assert.deepEqual(await ids(page), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
    assert.equal(await page.locator('input[name=sort]:checked').getAttribute('value'), 'distance');
    await page.locator('label', { hasText: 'Wait time' }).click();
    assert.deepEqual(await ids(page), ['CLINIC_03', 'CLINIC_02', 'CLINIC_01']);
    await page.locator('label', { hasText: 'Distance' }).click();
    assert.deepEqual(await ids(page), ['CLINIC_01', 'CLINIC_02', 'CLINIC_03']);
  });
  const b = produceWaits({ overrides: 'CLINIC_01=no_data,CLINIC_02=source_failure' });
  await withPage(granted(b), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    await page.locator('label', { hasText: 'Wait time' }).click();
    assert.deepEqual(await ids(page), ['CLINIC_03', 'CLINIC_01', 'CLINIC_02']);
  });
});

test('AT5: data older than 15 minutes shows the phone number instead of a wait time', async () => {
  const waits = produceWaits();
  await withPage(granted(waits, { pageNow: new Date(NOW.getTime() + minutes(16)) }), async ({ page }) => {
    await card(page, 'CLINIC_01').waitFor();
    const c = card(page, 'CLINIC_01');
    assert.equal(await c.getAttribute('data-kind'), 'stale');
    assert.match(await c.locator('.card__phone').innerText(), /555-0101/);
    assert.doesNotMatch(await c.innerText(), /\d+–\d+ min|Under 10 min/);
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
    assert.match(await c.innerText(), /No recent data, call the clinic/);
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
    assert.ok((await c.innerText()).includes(NO_REACH));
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
    const src = fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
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
      small: [...document.querySelectorAll('button, a[href], input, label.segment')]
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
    await page.getByText("We couldn't find that zip code").waitFor();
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
});
