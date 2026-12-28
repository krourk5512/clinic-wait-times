// Page controller: location, data loading, rendering. Decision logic lives in logic.js.
import { config } from './config.js';
import { nearestClinics, lookupZip, isZipFormat, buildCard, orderCards } from './logic.js';

const $ = (id) => document.getElementById(id);
const state = { clinics: [], waits: new Map(), zips: null, origin: null, originLabel: '', sort: 'distance' };

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function refreshWaits() {
  try {
    const rows = await getJson('data/waits.json');
    state.waits = new Map(rows.map((r) => [r.clinicId, r]));
  } catch {
    // Keep whatever we had; cards go stale and then show the phone number by themselves.
  }
  render();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== '') node.textContent = text;
  return node;
}

function renderCard(c) {
  const li = el('li', 'card');
  li.dataset.clinicId = c.id;
  li.dataset.kind = c.kind;
  const top = el('div', 'card__top');
  top.append(el('h2', 'card__name', c.name), el('p', 'card__distance', c.distanceText));
  li.append(top, el('p', `card__headline card__headline--${c.kind}`, c.headline));
  if (c.longWait) li.append(el('p', 'card__flag', 'Longer than usual'));
  if (c.detail) li.append(el('p', 'card__detail', c.detail));
  if (c.phone) {
    const a = el('a', 'card__phone', `Call ${c.phone}`);
    a.href = `tel:${c.phone.replace(/[^\d+]/g, '')}`;
    li.append(a);
  }
  const foot = el('div', 'card__foot');
  if (c.updatedText) foot.append(el('p', 'card__updated', c.updatedText));
  if (c.diagnostic) foot.append(el('p', 'card__diag', c.diagnostic));
  if (foot.childNodes.length) li.append(foot);
  return li;
}

function render() {
  const list = $('list');
  list.replaceChildren();
  $('sort').hidden = !state.origin;
  if (!state.origin) return;
  const now = new Date();
  const near = nearestClinics(state.origin, state.clinics, config.clinicCount);
  const built = near.map((n) => buildCard(n, state.waits.get(n.clinic.id), now, config));
  list.append(...orderCards(built, state.sort).map(renderCard));
}

function setOrigin(origin, label) {
  state.origin = origin;
  $('status').textContent = `Showing the ${config.clinicCount} clinics closest to ${label}.`;
  $('use-zip').hidden = true;
  render();
}

function showZipForm(message) {
  $('zip-form').hidden = false;
  $('use-zip').hidden = true;
  if (!state.origin) $('status').textContent = message;
}

function locate() {
  if (!('geolocation' in navigator)) return showZipForm('Location is not available on this device. Enter a zip code to find clinics near you.');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (state.origin) return; // the patient already chose a zip code
      setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude }, 'you');
    },
    () => showZipForm('We could not get your location. Enter a zip code to find clinics near you.'),
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
  );
}

async function onZipSubmit(event) {
  event.preventDefault();
  const value = $('zip').value;
  const error = $('zip-error');
  error.textContent = '';
  if (!isZipFormat(value)) return fail('Enter a 5-digit zip code.');
  try {
    state.zips ??= (await getJson('data/zips.json')).zips;
  } catch {
    return fail('We could not load the zip code list. Please try again.');
  }
  const origin = lookupZip(state.zips, value);
  if (!origin) return fail("We couldn't find that zip code");
  setOrigin(origin, `zip ${value.trim().slice(0, 5)}`);

  function fail(message) {
    error.textContent = message;
    state.origin = null;
    $('status').textContent = '';
    render();
  }
}

async function init() {
  const notice = $('notice');
  if (config.demoNotice) { notice.textContent = config.demoNotice; notice.hidden = false; }
  $('zip-form').addEventListener('submit', onZipSubmit);
  $('use-zip').addEventListener('click', () => { $('zip-form').hidden = false; $('use-zip').hidden = true; $('zip').focus(); });
  for (const r of document.querySelectorAll('input[name=sort]')) {
    r.addEventListener('change', () => { state.sort = r.value; render(); });
  }
  try {
    state.clinics = await getJson('data/clinics.json');
  } catch {
    $('status').textContent = 'We could not load the clinic list. Please try again later.';
    return;
  }
  $('use-zip').hidden = false;
  await refreshWaits();
  locate();
  setInterval(refreshWaits, config.refreshMinutes * 60_000);
  setInterval(render, 60_000); // keep "updated N min ago" and the 15-minute rule current
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWaits(); });
}

init();
