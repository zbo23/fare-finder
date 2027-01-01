// Fare Finder app. Shows the deals the daily check found (data/deals.json) and lets you
// add, edit and remove your trips (trips.json). No key is needed to look at deals;
// saving trips from the phone uses a GitHub token you add in Settings.

const $ = (s) => document.querySelector(s);
const GH = window.FareGitHub;
const HIDE_KEY = 'ff-hidden';
const FILTER_KEY = 'ff-filters';
const DRAFT_KEY = 'ff-trips-draft';
const DEFAULT_HOME = ['EWR', 'JFK', 'LGA', 'PHL'];

let data = null;             // deals.json
let tripsDoc = { version: 1, trips: [] };
let tripsSha = null;         // GitHub's id for trips.json, needed to save
let editingId = null;

const hidden = new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]'));
const filters = Object.assign({ trips: false, nonstop: false, max: '' }, JSON.parse(localStorage.getItem(FILTER_KEY) || '{}'));

// ---------- helpers ----------
function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; }
}
function money(n) { return Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '—'; }
function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
}
function ago(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 60) return `${Math.max(0, mins)} min ago`;
  const h = Math.round(mins / 60);
  if (h < 36) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}
function pill(text, good) {
  const s = document.createElement('span');
  s.className = 'pill' + (good ? ' good' : '');
  s.textContent = text;
  return s;
}
function stopsText(n) { return n === 0 ? 'Nonstop' : Number.isFinite(n) && n > 0 ? `${n} stop${n > 1 ? 's' : ''}` : null; }
function codes(text) {
  return [...new Set(String(text || '').toUpperCase().split(/[^A-Z]+/).filter((c) => /^[A-Z]{3}$/.test(c)))];
}
function homeAirports() { return data?.homeAirports?.length ? data.homeAirports : DEFAULT_HOME; }
function slug(name) {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'trip';
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}
function routeText(d) {
  const from = d.originAirport || homeAirports().join('/');
  const back = d.returnAirport && d.returnAirport !== d.originAirport ? `, back to ${d.returnAirport}` : '';
  if (!d.outboundDate) return '';
  return `${from} → ${d.destAirport}${back} · ${shortDate(d.outboundDate)}${d.returnDate ? ' – ' + shortDate(d.returnDate) : ' one way'}`;
}
function tripSettingsText(t) {
  const home = homeAirports();
  const from = t.from?.length ? t.from : home;
  const fromText = from.length === home.length && from.every((a) => home.includes(a)) ? 'any home airport' : from.join(', ');
  const back = t.returnTo?.length ? `back to ${t.returnTo.join(', ')}` : 'back to the same airport';
  const dates = t.earliest || t.latest
    ? `leave ${t.earliest ? shortDate(t.earliest) : 'now'} to ${t.latest ? shortDate(t.latest) : 'later'}`
    : 'any dates in the next 11 months';
  const nights = `${t.minNights ?? 4}–${t.maxNights ?? 14} nights`;
  const price = t.maxPrice ? `, tell me under ${money(Number(t.maxPrice))}` : '';
  return `To ${(t.to || []).join(', ')} from ${fromText}, ${back}. ${dates[0].toUpperCase() + dates.slice(1)}, ${nights}${price}.`;
}

// ---------- cards ----------
function card(d, { trip = null } = {}) {
  const li = $('#deal-tpl').content.firstElementChild.cloneNode(true);
  const r = trip ? (data?.trips || []).find((x) => x.id === trip.id) || null : d;
  const isDeal = trip ? r?.status === 'deal' : true;
  if (isDeal) li.classList.add('is-deal');

  const place = trip
    ? trip.name
    : d.tripName && d.destinationName && d.tripName !== d.destinationName
      ? `${d.destinationName} (for ${d.tripName})`
      : d.tripName || d.destinationName;
  li.querySelector('.dest').textContent = place + (!trip && !d.tripName && d.country && d.country !== 'United States' ? `, ${d.country}` : '');
  li.querySelector('.route').textContent = r && r.outboundDate ? routeText(r) : trip ? 'Checked at the next morning run' : '';
  const price = trip ? r?.bestPrice : d.price;
  li.querySelector('.price').textContent = Number.isFinite(price) ? money(price) : '';
  const was = li.querySelector('.was');
  was.textContent = r?.typicalPrice ? `usually ${money(r.typicalPrice)}` : '';
  was.style.textDecoration = r?.typicalPrice && price < r.typicalPrice ? 'line-through' : 'none';

  const meta = li.querySelector('.meta');
  if (r?.discountPercent) meta.append(pill(`${r.discountPercent}% off`, isDeal));
  if (trip) {
    const label = { deal: 'Deal now', normal: 'Normal price', 'no-data': 'No fares found yet', paused: 'Paused', 'dates-passed': 'Dates have passed' };
    if (trip.paused) meta.append(pill('Paused'));
    else if (r) meta.append(pill(label[r.status] || r.status, r.status === 'deal'));
    else meta.append(pill('New, not checked yet'));
  }
  if (!trip && d.onTrip) meta.append(pill('Your trip', true));
  if (r?.underYourPrice) meta.append(pill('Under your price', true));
  if (!trip && d.isNew) meta.append(pill('New today'));
  if (d.confirmed) meta.append(pill('Google says low', true));
  if (r?.twoTickets) meta.append(pill('2 one-way tickets'));
  const st = stopsText(r?.stops); if (st) meta.append(pill(st));
  if (r?.airline) meta.append(pill(r.airline));

  if (trip) {
    const s = li.querySelector('.settings');
    s.hidden = false;
    s.textContent = tripSettingsText(trip);
  }

  const open = li.querySelector('.open');
  const href = safeUrl(r?.link);
  if (href) open.href = href; else open.hidden = true;
  const book = li.querySelector('.book');
  const bookHref = safeUrl(r?.bookLink);
  if (bookHref) { book.href = bookHref; book.hidden = false; }

  const hideBtn = li.querySelector('.hide');
  const editBtn = li.querySelector('.edit');
  if (trip) {
    hideBtn.remove();
    editBtn.hidden = false;
    editBtn.addEventListener('click', () => openEditor(trip.id));
  } else {
    editBtn.remove();
    hideBtn.addEventListener('click', () => { hidden.add(d.id); localStorage.setItem(HIDE_KEY, JSON.stringify([...hidden])); render(); });
  }
  return li;
}

// ---------- render ----------
function render() {
  const connected = Boolean(GH.settings());
  $('#check-now').hidden = !connected;

  if (data) {
    $('#updated').textContent = `Updated ${ago(data.generatedAt)} · from ${data.homeAirports.join(', ')}`;
    $('#pct').textContent = Math.round((1 - (data.threshold ?? 0.75)) * 100);
    const banner = $('#banner');
    banner.hidden = true; banner.className = 'banner';
    if (data.demo) {
      banner.hidden = false;
      banner.textContent = 'Sample data. Real deals show up after the first morning check runs with your keys.';
    } else if (Date.now() - new Date(data.generatedAt) > 2 * 86400000) {
      banner.hidden = false; banner.classList.add('warn');
      banner.textContent = 'These prices are more than two days old. The daily check may have stopped; see Settings.';
    }

    const max = Number(filters.max);
    const list = (data.deals || []).filter((d) => !hidden.has(d.id)
      && (!filters.trips || d.onTrip)
      && (!filters.nonstop || d.stops === 0)
      && (!max || d.price <= max));
    $('#deals').replaceChildren(...list.map((d) => card(d)));
    $('#deals-empty').hidden = list.length > 0;
    $('#unhide').hidden = hidden.size === 0;

    const label = { ok: 'working', partial: 'working, with some errors', off: 'not set up' };
    const items = [
      `Google Flights (SerpApi): ${label[data.sources.google] || data.sources.google}`,
      `Aviasales data (Travelpayouts): ${label[data.sources.travelpayouts] || data.sources.travelpayouts}`,
      `Google searches used this month: ${data.googleSearchesThisMonth} of ${data.googleMonthlyBudget}`,
      `Last check: ${new Date(data.generatedAt).toLocaleString('en-US')}`,
      ...(data.errors || []).map((e) => `Problem: ${e}`),
    ];
    $('#status').replaceChildren(...items.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  }

  // Trips: those with a deal first, then by name.
  const order = { deal: 0, normal: 1, 'no-data': 2, 'dates-passed': 3, paused: 4 };
  const statusOf = (t) => (t.paused ? 'paused' : (data?.trips || []).find((x) => x.id === t.id)?.status ?? 'no-data');
  const sorted = [...tripsDoc.trips].sort((a, b) => (order[statusOf(a)] ?? 2) - (order[statusOf(b)] ?? 2) || a.name.localeCompare(b.name));
  $('#trips').replaceChildren(...sorted.map((t) => card({}, { trip: t })));
  $('#trips-empty').hidden = tripsDoc.trips.length > 0;

  const draft = localStorage.getItem(DRAFT_KEY);
  $('#sync').hidden = !draft;
  if (draft) {
    $('#sync-text').textContent = connected
      ? 'Your trip changes are on this phone but did not reach GitHub yet.'
      : 'Your trip changes are saved on this phone only. Connect GitHub in Settings so the daily check sees them, or copy them into docs/trips.json on GitHub.';
    $('#sync-retry').hidden = !connected;
  }
}

// ---------- loading ----------
async function loadDeals() {
  try {
    const res = await fetch(`data/deals.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch {
    $('#updated').textContent = 'Could not load deals. Check your connection and reload.';
  }
}

async function loadTrips() {
  const draft = localStorage.getItem(DRAFT_KEY);
  if (draft) {
    try { tripsDoc = JSON.parse(draft); } catch { localStorage.removeItem(DRAFT_KEY); }
  }
  if (GH.settings()) {
    try {
      const { data: doc, sha } = await GH.loadTrips();
      tripsSha = sha;
      if (!draft) tripsDoc = doc;
      return;
    } catch (e) {
      $('#gh-msg').textContent = e.message;
    }
  }
  if (!draft) {
    try {
      const res = await fetch(`trips.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) tripsDoc = await res.json();
    } catch { /* offline: keep what we have */ }
  }
  if (!Array.isArray(tripsDoc.trips)) tripsDoc = { version: 1, trips: [] };
}

async function load() {
  await Promise.all([loadDeals(), loadTrips()]);
  render();
}

// ---------- saving trips ----------
async function persist(message) {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(tripsDoc));
  const msg = $('#check-msg');
  msg.hidden = false;
  if (!GH.settings()) {
    msg.textContent = `${message ? message + ' ' : ''}Saved on this phone.`;
    render();
    return;
  }
  msg.textContent = 'Saving to GitHub…';
  try {
    tripsSha = await GH.saveTrips(tripsDoc, tripsSha);
    localStorage.removeItem(DRAFT_KEY);
    msg.textContent = `${message ? message + ' ' : ''}Saved. The next morning check uses it, or tap Check fares now.`;
  } catch (e) {
    msg.textContent = `Could not save to GitHub: ${e.message}`;
  }
  render();
}

// ---------- editor ----------
const fld = (name) => $('#trip-form').elements.namedItem(name);
function boxes(container, name, selected) {
  container.replaceChildren(...homeAirports().map((code) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox'; input.name = name; input.value = code; input.checked = selected.includes(code);
    label.append(input, ` ${code}`);
    return label;
  }));
}

function openEditor(id) {
  editingId = id;
  const t = tripsDoc.trips.find((x) => x.id === id) || { from: [], returnTo: [] };
  const f = $('#trip-form');
  f.reset();
  $('#form-error').hidden = true;
  $('#editor-title').textContent = id ? 'Edit trip' : 'Add a trip';
  $('#delete-trip').hidden = !id;
  fld('tripName').value = t.name || '';
  fld('to').value = (t.to || []).join(', ');
  const home = homeAirports();
  const from = t.from?.length ? t.from : home;
  boxes($('#from-boxes'), 'from', from);
  fld('fromOther').value = from.filter((a) => !home.includes(a)).join(', ');
  const back = t.returnTo || [];
  fld('backMode').value = back.length ? 'other' : 'same';
  boxes($('#back-boxes'), 'back', back);
  fld('backOther').value = back.filter((a) => !home.includes(a)).join(', ');
  $('#back-wrap').hidden = !back.length;
  fld('earliest').value = t.earliest || '';
  fld('latest').value = t.latest || '';
  fld('minNights').value = t.minNights ?? '';
  fld('maxNights').value = t.maxNights ?? '';
  fld('maxPrice').value = t.maxPrice ?? '';
  fld('paused').checked = Boolean(t.paused);
  $('#editor').showModal();
}

function readForm() {
  const f = $('#trip-form');
  const picked = (name) => [...f.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);
  const home = homeAirports();
  const to = codes(fld('to').value);
  let from = [...new Set([...picked('from'), ...codes(fld('fromOther').value)])];
  let back = fld('backMode').value === 'other' ? [...new Set([...picked('back'), ...codes(fld('backOther').value)])] : [];
  const num = (v) => (v === '' || v === null ? null : Number(v));
  const minNights = num(fld('minNights').value), maxNights = num(fld('maxNights').value);
  const errors = [];
  if (!fld('tripName').value.trim()) errors.push('Give the trip a name.');
  if (!to.length) errors.push('Add at least one 3-letter airport code to fly to, like LIS.');
  if (!from.length) errors.push('Pick at least one airport to leave from.');
  if (fld('backMode').value === 'other' && !back.length) errors.push('Pick the airport you want to come back to.');
  if (fld('earliest').value && fld('latest').value && fld('earliest').value > fld('latest').value) errors.push('The first date is after the last date.');
  if (minNights != null && maxNights != null && minNights > maxNights) errors.push('Fewest nights is more than most nights.');
  if (errors.length) return { errors };
  // All home airports = "any", so new home airports are picked up automatically.
  if (from.length === home.length && from.every((a) => home.includes(a))) from = [];
  const sameBack = back.length && back.length === (from.length || home.length) && back.every((a) => (from.length ? from : home).includes(a));
  if (sameBack) back = [];
  return {
    trip: {
      name: fld('tripName').value.trim().slice(0, 60),
      to, from, returnTo: back,
      earliest: fld('earliest').value || null,
      latest: fld('latest').value || null,
      minNights, maxNights,
      maxPrice: num(fld('maxPrice').value) || null,
      paused: fld('paused').checked,
    },
  };
}

$('#trip-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const { trip, errors } = readForm();
  if (errors) {
    const el = $('#form-error'); el.hidden = false; el.textContent = errors.join(' ');
    return;
  }
  if (editingId) {
    const i = tripsDoc.trips.findIndex((x) => x.id === editingId);
    tripsDoc.trips[i] = { ...tripsDoc.trips[i], ...trip, id: editingId };
  } else {
    tripsDoc.trips.push({ id: slug(trip.name), ...trip });
  }
  $('#editor').close();
  persist(editingId ? `Updated ${trip.name}.` : `Added ${trip.name}.`);
});
$('#delete-trip').addEventListener('click', () => {
  const t = tripsDoc.trips.find((x) => x.id === editingId);
  if (!t || !confirm(`Remove ${t.name}?`)) return;
  tripsDoc.trips = tripsDoc.trips.filter((x) => x.id !== editingId);
  $('#editor').close();
  persist(`Removed ${t.name}.`);
});
$('#cancel-trip').addEventListener('click', () => $('#editor').close());
for (const r of document.querySelectorAll('input[name="backMode"]')) {
  r.addEventListener('change', () => { $('#back-wrap').hidden = fld('backMode').value !== 'other'; });
}
$('#add-trip').addEventListener('click', () => openEditor(null));

// ---------- sync banner ----------
$('#sync-retry').addEventListener('click', () => persist(''));
$('#sync-copy').addEventListener('click', async () => {
  const text = JSON.stringify(tripsDoc, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    $('#sync-text').textContent = 'Copied. On GitHub, open docs/trips.json, tap the pencil, replace everything with what you copied, and commit. Then tap Undo my changes here, since GitHub now has them.';
  } catch {
    $('#sync-text').textContent = 'Could not copy on this phone. Connect GitHub in Settings instead.';
  }
});
$('#sync-discard').addEventListener('click', async () => {
  if (!confirm('Undo the trip changes on this phone and go back to the saved trips?')) return;
  localStorage.removeItem(DRAFT_KEY);
  await loadTrips();
  render();
});

$('#check-now').addEventListener('click', async () => {
  const msg = $('#check-msg');
  msg.hidden = false;
  msg.textContent = 'Starting the fare check…';
  try {
    await GH.runCheck();
    msg.textContent = 'Started. New prices show up in a few minutes; tap Reload data in Settings.';
  } catch (e) {
    msg.textContent = `Could not start the check: ${e.message}`;
  }
});

// ---------- settings ----------
function fillSettings() {
  const s = GH.settings();
  $('#gh-repo').value = s?.repo || GH.guessRepo();
  $('#gh-token').value = '';
  $('#gh-token').placeholder = s?.token ? 'Saved on this phone' : 'github_pat_…';
  $('#gh-msg').textContent = s ? `Connected to ${s.repo}.` : 'Not connected.';
}
$('#gh-save').addEventListener('click', async () => {
  const repo = $('#gh-repo').value.trim();
  const token = $('#gh-token').value.trim() || GH.settings()?.token || '';
  const msg = $('#gh-msg');
  if (!GH.validRepo(repo)) { msg.textContent = 'Type the repository as owner/name, like your-name/fare-finder.'; return; }
  if (!token) { msg.textContent = 'Paste your GitHub token first.'; return; }
  msg.textContent = 'Checking…';
  try {
    const { canWrite } = await GH.test({ repo, token });
    GH.saveSettings({ repo, token });
    msg.textContent = canWrite ? `Connected to ${repo}.` : `Connected to ${repo}, but the token cannot save changes. Give it Contents: read and write.`;
    await loadTrips();
    render();
    fillSettings();
  } catch (e) {
    msg.textContent = e.message;
  }
});
$('#gh-forget').addEventListener('click', () => {
  GH.forget();
  fillSettings();
  render();
});

// ---------- tabs, filters ----------
function setTab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const t of ['deals', 'trips', 'settings']) $(`#tab-${t}`).hidden = t !== name;
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('#f-trips').checked = filters.trips;
$('#f-nonstop').checked = filters.nonstop;
$('#f-max').value = filters.max;
for (const [id, key, prop] of [['#f-trips', 'trips', 'checked'], ['#f-nonstop', 'nonstop', 'checked'], ['#f-max', 'max', 'value']]) {
  $(id).addEventListener('input', (e) => { filters[key] = e.target[prop]; localStorage.setItem(FILTER_KEY, JSON.stringify(filters)); render(); });
}
$('#unhide').addEventListener('click', () => { hidden.clear(); localStorage.removeItem(HIDE_KEY); render(); });
$('#refresh').addEventListener('click', load);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#editor').open) load(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
fillSettings();
load();
