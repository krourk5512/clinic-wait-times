// Page controller: location, data loading, rendering. Decision logic lives in logic.js.
import { config } from './config.js';
import { nearestClinics, lookupZip, isZipFormat, buildCard, orderCards } from './logic.js';

const $ = (id) => document.getElementById(id);
const LOCATION_PROMPT = "We couldn't get your location. Enter your zip code to see clinics near you.";
const state = {
  clinics: [], waits: new Map(), waitsLoaded: false, failed: false,
  zips: null, origin: null, needZip: false, sort: 'wait',
};
const cardEls = new Map(); // clinic id -> { li, refs }: cards are updated in place, never rebuilt
const lastHeadline = new Map(); // clinic id -> headline, to announce changes

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function refreshWaits() {
  try {
    const rows = await getJson('data/waits.json');
    state.waits = new Map(rows.map((r) => [r.clinicId, r]));
    state.waitsLoaded = true;
    state.failed = false;
  } catch {
    // Keep whatever we had: cards go stale and then show the phone number by themselves.
    // Only when we have never had data is the whole list unavailable.
    state.failed = !state.waitsLoaded;
  }
  render();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function setText(node, text) {
  const value = text || '';
  if (node.textContent !== value) node.textContent = value;
  node.hidden = !value;
}

function setAttr(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function createCard(id) {
  const li = el('li', 'card');
  li.dataset.clinicId = id;
  const refs = {
    name: el('h2', 'card__name'), distance: el('p', 'card__distance'), headline: el('p', 'card__headline'),
    detail: el('p', 'card__detail'), phone: el('a', 'card__phone'), updated: el('p', 'card__updated'),
    waiting: el('p', 'card__waiting'), directions: el('a', 'card__directions', 'Directions'),
  };
  refs.directions.target = '_blank';
  refs.directions.rel = 'noopener noreferrer';
  const top = el('div', 'card__top');
  top.append(refs.name, refs.distance);
  const info = el('div', 'card__info');
  info.append(refs.detail, refs.phone, refs.updated, refs.waiting);
  const foot = el('div', 'card__foot');
  foot.append(info, refs.directions);
  li.append(top, refs.headline, foot);
  return { li, refs };
}

/** Bring one card up to date, touching only what changed (keeps focus, scroll and screen-reader position). */
function patchCard({ li, refs }, c) {
  li.dataset.kind = c.kind;
  setText(refs.name, c.name);
  setText(refs.distance, c.distanceText);
  setText(refs.headline, c.headline);
  const headlineClass = `card__headline card__headline--${c.kind}`;
  if (refs.headline.className !== headlineClass) refs.headline.className = headlineClass;
  setText(refs.detail, c.detail);
  setText(refs.updated, c.updatedText);
  setText(refs.waiting, c.waitingText);
  setText(refs.phone, c.phone);
  if (c.phone) {
    setAttr(refs.phone, 'href', `tel:${c.phone.replace(/[^\d+]/g, '')}`);
    setAttr(refs.phone, 'aria-label', `Call ${c.name} at ${c.phone}`);
  }
  setAttr(refs.directions, 'href', c.directionsUrl);
  setAttr(refs.directions, 'aria-label', `Directions to ${c.name}`);
}

function render() {
  const list = $('list');
  const unavailable = state.failed;
  $('unavailable').hidden = !unavailable;
  $('status').hidden = unavailable;
  $('zip-form').hidden = unavailable || !state.needZip;
  $('use-zip').hidden = unavailable || state.needZip;
  $('sort').hidden = unavailable || !state.origin;
  $('status').classList.toggle('status--prompt', state.needZip && !state.origin);
  if (unavailable || !state.origin) {
    list.replaceChildren();
    cardEls.clear();
    lastHeadline.clear();
    return;
  }

  const now = new Date();
  const near = nearestClinics(state.origin, state.clinics, config.clinicCount);
  const built = near.map((n) => buildCard(n, state.waits.get(n.clinic.id), now, config));
  const ordered = orderCards(built, state.sort);

  const changed = [];
  for (const c of ordered) {
    if (!cardEls.has(c.id)) cardEls.set(c.id, createCard(c.id));
    patchCard(cardEls.get(c.id), c);
    const before = lastHeadline.get(c.id);
    if (before !== undefined && before !== c.headline) changed.push(`${c.name}: ${c.headline}`);
    lastHeadline.set(c.id, c.headline);
  }
  const wanted = new Set(ordered.map((c) => c.id));
  for (const [id, entry] of cardEls) {
    if (wanted.has(id)) continue;
    entry.li.remove();
    cardEls.delete(id);
    lastHeadline.delete(id);
  }
  ordered.forEach((c, i) => {
    const li = cardEls.get(c.id).li;
    if (list.children[i] !== li) list.insertBefore(li, list.children[i] ?? null);
  });
  // Polite announcement of refreshed wait times (only what changed, not every minute's "updated" text).
  if (changed.length) $('live').textContent = changed.join('. ');
}

function setOrigin(origin, label) {
  state.origin = origin; // an open zip form stays open so the patient can try another zip
  $('status').textContent = `Showing the ${config.clinicCount} clinics closest to ${label}.`;
  render();
}

function showZipForm() {
  state.needZip = true;
  if (!state.origin) $('status').textContent = LOCATION_PROMPT;
  render();
}

function locate() {
  if (!('geolocation' in navigator)) return showZipForm();
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (state.origin) return; // the patient already chose a zip code
      setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude }, 'you');
    },
    showZipForm,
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
  if (!origin) return fail("We couldn't find that zip code. Check it and try again.");
  setOrigin(origin, `zip ${value.trim().slice(0, 5)}`);

  function fail(message) {
    error.textContent = message;
    state.origin = null;
    $('status').textContent = LOCATION_PROMPT;
    render();
  }
}

function setSort(value) {
  state.sort = value;
  for (const b of document.querySelectorAll('#sort button')) b.setAttribute('aria-pressed', String(b.dataset.sort === value));
  render();
}

async function init() {
  const notice = $('notice');
  if (config.demoNotice) { notice.textContent = config.demoNotice; notice.hidden = false; }
  $('zip-form').addEventListener('submit', onZipSubmit);
  $('use-zip').addEventListener('click', () => { showZipForm(); $('zip').focus(); });
  for (const b of document.querySelectorAll('#sort button')) b.addEventListener('click', () => setSort(b.dataset.sort));
  try {
    state.clinics = await getJson('data/clinics.json');
  } catch {
    state.failed = true;
    render();
    return;
  }
  await refreshWaits();
  locate();
  setInterval(refreshWaits, config.refreshMinutes * 60_000);
  setInterval(render, 60_000); // keep "updated N min ago" and the 15-minute rule current
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshWaits(); });
}

init();
