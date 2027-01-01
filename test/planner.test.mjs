import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { runScan } from '../scanner/scan.mjs';
import { normalizeTrip } from '../scanner/lib.mjs';
import { volatility, checkInterval, googleAllowance, chooseAirports, recordFull, tripSignature } from '../scanner/planner.mjs';
import { buildAirports, parseCSV } from '../scanner/build-airports.mjs';
import { fixtureFetch } from './fixture-fetch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (f) => readFileSync(path.join(root, 'test/fixtures', f), 'utf8');
const config = { ...JSON.parse(fixture('config.json')), travelpayouts: { enabled: true, pauseMs: 0 } };
const trips = JSON.parse(fixture('trips.json'));
const NOW = new Date('2027-01-01T11:00:00Z');
const keys = { TRAVELPAYOUTS_TOKEN: 't', SERPAPI_KEY: 's' };
const fx = () => fixtureFetch(path.join(root, 'test/fixtures'), NOW);
const obs = (prices) => prices.map((p, i) => ({ d: `2026-12-${String(i + 1).padStart(2, '0')}`, p }));

test('volatility: steady vs jumpy prices', () => {
  assert.equal(volatility(obs([500, 500])), null, 'too few checks to tell');
  assert.ok(volatility(obs([500, 505, 498, 502, 500])) < 0.03);
  assert.ok(volatility(obs([400, 650, 480, 700, 420])) > 0.08);
});

test('check interval: jumpy, soon and deal trips every check; steady far trips every 3 days', () => {
  const cfg = config.planner;
  const far = normalizeTrip({ to: ['CPH'], earliest: '2027-08-01', latest: '2027-08-31' }, config, NOW);
  const soon = normalizeTrip({ to: ['CPH'], earliest: '2027-01-20', latest: '2027-02-20' }, config, NOW);
  const last = { status: 'normal', discountPercent: 0 };
  assert.equal(checkInterval({ trip: far, obs: [], last: null, now: NOW, cfg }).hours, 12, 'new trips every check');
  assert.equal(checkInterval({ trip: far, obs: obs([500, 505, 498, 502, 500]), last, now: NOW, cfg }).hours, 72);
  assert.equal(checkInterval({ trip: far, obs: obs([400, 650, 480, 700, 420]), last, now: NOW, cfg }).hours, 12);
  assert.equal(checkInterval({ trip: soon, obs: obs([500, 505, 498, 502, 500]), last, now: NOW, cfg }).hours, 12);
  assert.equal(checkInterval({ trip: far, obs: obs([500, 505, 498, 502, 500]), last: { status: 'deal' }, now: NOW, cfg }).hours, 12);
});

test('Google allowance spreads what is left over the month', () => {
  const cfg = config.planner;
  assert.equal(googleAllowance({ used: 0, budget: 200, now: NOW, cfg }), 3);
  assert.equal(googleAllowance({ used: 200, budget: 200, now: NOW, cfg }), 0);
  assert.equal(googleAllowance({ used: 199, budget: 200, now: new Date('2027-01-31T23:00:00Z'), cfg }), 1);
  assert.equal(googleAllowance({ used: 100, budget: 200, now: new Date('2027-01-31T23:00:00Z'), cfg }), 6, 'capped per check');
  // A whole month of checks never goes over the budget.
  let used = 0;
  for (let day = 1; day <= 31; day++) for (const h of [11, 23]) {
    used += googleAllowance({ used, budget: 200, now: new Date(Date.UTC(2027, 0, day, h)), cfg });
  }
  assert.ok(used <= 200, `used ${used}`);
});

test('airports that never win are skipped, then tried again after a week', () => {
  const trip = normalizeTrip({ id: 'cph', to: ['CPH'] }, config, NOW);
  const entry = { sig: tripSignature(trip), full: [] };
  for (const day of ['2026-12-29', '2026-12-30', '2026-12-31']) {
    recordFull(entry, [
      { originAirport: 'EWR', destAirport: 'CPH', price: 500 },
      { originAirport: 'JFK', destAirport: 'CPH', price: 505 }, // within 3%: too close to drop
      { originAirport: 'LGA', destAirport: 'CPH', price: 620 },
      { originAirport: 'PHL', destAirport: 'CPH', price: 640 },
    ], new Date(day + 'T12:00:00Z'));
  }
  const pick = chooseAirports({ trip, entry, now: NOW, cfg: config.planner });
  assert.deepEqual(pick.from, ['EWR', 'JFK']);
  assert.deepEqual(pick.skipped.from, ['LGA', 'PHL']);
  assert.deepEqual(pick.to, ['CPH'], 'always keeps at least one airport');
  const weekLater = chooseAirports({ trip, entry, now: new Date('2027-01-08T11:00:00Z'), cfg: config.planner });
  assert.equal(weekLater.full, true);
  assert.deepEqual(weekLater.from, trip.from);
  const edited = chooseAirports({ trip: { ...trip, earliest: '2027-03-01' }, entry, now: NOW, cfg: config.planner });
  assert.equal(edited.full, true, 'an edited trip gets a full check');
});

test('second check the same day: nothing repeats, no extra Google feed search', async () => {
  const first = await runScan({ config, trips, state: {}, env: keys, fetchImpl: fx(), now: NOW });
  const evening = new Date('2027-01-01T23:00:00Z');
  const second = await runScan({ config, trips, state: first.state, env: keys, fetchImpl: fx(), now: evening });
  const firstTitles = first.notifications.map((n) => n.title);
  assert.ok(second.notifications.every((n) => !firstTitles.includes(n.title)), 'no repeat alerts');
  assert.equal(second.output.plan.googleUse.feed, 0, 'deals list is fetched once a day');
  assert.equal(second.output.plan.googleUse.confirm, 0, 'deals checked this morning are not checked again');
  assert.ok(second.output.deals.some((d) => d.source === 'google'), "this morning's Google deals still show");
  assert.ok(second.state.usage['2027-01'] <= first.state.usage['2027-01'] + googleAllowance({ used: first.state.usage['2027-01'], budget: 200, now: evening, cfg: config.planner }));
  assert.equal(second.output.trips.length, first.output.trips.length);
  assert.ok(second.output.plan.trips.every((t) => t.every && t.reason));
});

test('a steady trip months away is not checked every time, but still shows its last price', async () => {
  const one = { trips: [{ id: 'cph', name: 'Copenhagen', to: ['CPH'], earliest: '2027-08-01', latest: '2027-08-31', minNights: 5, maxNights: 10 }] };
  const trip = normalizeTrip(one.trips[0], config, NOW);
  const key = `trip:cph:${trip.from.join('')}-${trip.to.join('')}-${trip.returnTo.join('')}`;
  const state = {
    history: { [key]: obs([700, 702, 699, 701, 700, 700]) },
    plan: { trips: { cph: { sig: tripSignature(trip), lastChecked: '2027-01-01T00:00:00Z', lastSummary: { ...trip, status: 'normal', bestPrice: 700, discountPercent: 0 }, full: [] } } },
  };
  const { output } = await runScan({ config, trips: one, state, env: { TRAVELPAYOUTS_TOKEN: 't' }, fetchImpl: fx(), now: NOW });
  assert.equal(output.travelpayoutsCalls, 0, 'not due yet');
  assert.equal(output.trips[0].bestPrice, 700);
  assert.match(output.plan.trips[0].every, /every 3 days/);
});

test('a key with a stray space or line break still works', async () => {
  let sent = null;
  const spy = async (u) => { const url = new URL(String(u)); if (url.hostname === 'serpapi.com') sent = url.searchParams.get('api_key'); return fx()(u); };
  await runScan({ config, trips, state: {}, env: { SERPAPI_KEY: ' s\n' }, fetchImpl: spy, now: NOW });
  assert.equal(sent, 's');
});

test('airport list from OurAirports keeps airports with scheduled flights and a code', () => {
  assert.deepEqual(parseCSV('a,b\n"x, ""y""",2\n'), [{ a: 'x, "y"', b: '2' }]);
  const list = buildAirports({ airportsCsv: fixture('ourairports-airports.csv'), regionsCsv: fixture('ourairports-regions.csv'), countriesCsv: fixture('ourairports-countries.csv') });
  const codes = list.map((a) => a[0]);
  assert.ok(codes.includes('EWR') && codes.includes('BHB'));
  assert.ok(!codes.includes('TEB'), 'no scheduled flights');
  assert.ok(!codes.includes('JRA'), 'heliports are left out');
  const jfk = list.find((a) => a[0] === 'JFK');
  assert.deepEqual(jfk.slice(2, 5), ['New York', 'New York', 'United States']);
});

test('places: towns, cities, states, countries and codes become airports', async () => {
  const sandbox = { fetch: null };
  vm.runInNewContext(readFileSync(path.join(root, 'docs/places.js'), 'utf8'), sandbox);
  const P = sandbox.FarePlaces;
  const list = buildAirports({ airportsCsv: fixture('ourairports-airports.csv'), regionsCsv: fixture('ourairports-regions.csv'), countriesCsv: fixture('ourairports-countries.csv') });
  const geocode = async (q) => ({
    'Hoboken, NJ': { lat: 40.744, lon: -74.032, boundingbox: ['40.73', '40.76', '-74.05', '-74.02'], name: 'Hoboken' },
    'Portland, Maine': { lat: 43.66, lon: -70.26, boundingbox: ['43.6', '43.7', '-70.3', '-70.2'], name: 'Portland' },
  })[q] || null;
  const sel = (r) => JSON.parse(JSON.stringify(r.airports.filter((a) => a.selected).map((a) => a.code)));

  const hob = await P.resolve('Hoboken, NJ', list, { radiusMiles: 100, geocode });
  assert.deepEqual(sel(hob).slice().sort(), ['EWR', 'JFK', 'LGA', 'PHL'], 'the big four are ticked');
  assert.ok(JSON.parse(JSON.stringify(hob.airports)).some((a) => a.code === 'HPN' && !a.selected), 'smaller ones are offered, not ticked');
  assert.ok(!hob.airports.some((a) => a.code === 'TEB'));

  const ny = await P.resolve('New York', list, { geocode });
  assert.equal(ny.how, 'city');
  assert.ok(sel(ny).includes('JFK') && sel(ny).includes('EWR'));

  assert.deepEqual(sel(await P.resolve('Hawaii', list, { geocode })).sort(), ['HNL', 'OGG']);
  assert.deepEqual(sel(await P.resolve('Croatia', list, { geocode })).sort(), ['DBV', 'SPU', 'ZAG']);
  assert.deepEqual(sel(await P.resolve('hnl, ogg', list, { geocode })), ['HNL', 'OGG']);
  const bar = await P.resolve('Bar Harbor', list, { geocode, radiusMiles: 60 });
  assert.ok(bar.airports.some((a) => a.code === 'BHB') && bar.airports.some((a) => a.code === 'BGR'));
  const pwm = await P.resolve('Portland, Maine', list, { geocode, radiusMiles: 60 });
  assert.equal(sel(pwm)[0], 'PWM', 'not Portland, Oregon');
  assert.equal(await P.resolve('Nowhereville', list, { geocode }), null);
});

test('a trip with no fares yet is checked once a day, not twice', () => {
  const far = normalizeTrip({ to: ['CNS'] }, config, NOW);
  assert.equal(checkInterval({ trip: far, obs: [], last: { status: 'no-data' }, now: NOW, cfg: config.planner }).hours, 24);
});

test('town lookup: Open-Meteo first, matching the state, then OpenStreetMap', async () => {
  const sandbox = { fetch: null };
  vm.runInNewContext(readFileSync(path.join(root, 'docs/places.js'), 'utf8'), sandbox);
  const P = sandbox.FarePlaces;
  const om = { results: [
    { name: 'Hoboken', latitude: 51.17, longitude: 4.35, feature_code: 'PPL', country: 'Belgium', country_code: 'BE', admin1: 'Flanders' },
    { name: 'Hoboken', latitude: 40.744, longitude: -74.032, feature_code: 'PPL', country: 'United States', country_code: 'US', admin1: 'New Jersey' },
  ] };
  const calls = [];
  const fake = async (u) => {
    calls.push(new URL(String(u)).hostname);
    if (String(u).includes('open-meteo')) return new Response(JSON.stringify(om));
    return new Response('[]');
  };
  const p = await P.geocode('Hoboken, NJ', fake);
  assert.equal(Math.round(p.lat), 41);
  assert.deepEqual(calls, ['geocoding-api.open-meteo.com']);
  const broken = async (u) => {
    calls.push(new URL(String(u)).hostname);
    if (String(u).includes('open-meteo')) return new Response('busy', { status: 503 });
    return new Response(JSON.stringify([{ lat: '40.7', lon: '-74.0', name: 'Hoboken' }]));
  };
  const q = await P.geocode('Hoboken', broken);
  assert.equal(q.name, 'Hoboken');
  assert.ok(calls.includes('nominatim.openstreetmap.org'));
});
