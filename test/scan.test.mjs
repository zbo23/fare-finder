import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { runScan, sendNotifications } from '../scanner/scan.mjs';
import { median, typicalPrice, isDeal, discountPercent, recordObservation, budgetLeft, spend, normalizeTrip, monthsInWindow } from '../scanner/lib.mjs';
import * as tp from '../scanner/sources/travelpayouts.mjs';
import { fixtureFetch } from './fixture-fetch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = { ...JSON.parse(readFileSync(path.join(root, 'test/fixtures/config.json'), 'utf8')), travelpayouts: { enabled: true, pauseMs: 0 } };
const trips = JSON.parse(readFileSync(path.join(root, 'test/fixtures/trips.json'), 'utf8'));
const NOW = new Date('2027-01-01T11:00:00Z');
const fx = () => fixtureFetch(path.join(root, 'test/fixtures'), NOW);
const keys = { TRAVELPAYOUTS_TOKEN: 't', SERPAPI_KEY: 's' };
const scan = (extra = {}) => runScan({ config, trips, state: {}, env: keys, fetchImpl: fx(), now: NOW, ...extra });

test('median and typical price', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(median([]), null);
  assert.equal(typicalPrice({ history: [], monthPrices: [500, 600, 700] }), 600);
});

test('deal threshold and discount', () => {
  assert.equal(isDeal(450, 600, 0.75), true);
  assert.equal(isDeal(451, 600, 0.75), false);
  assert.equal(isDeal(100, null, 0.75), false);
  assert.equal(discountPercent(300, 600), 50);
});

test('history keeps the cheapest price per day and drops old days', () => {
  const h = {};
  recordObservation(h, 'k', 700, new Date('2026-06-01'));
  recordObservation(h, 'k', 650, new Date('2027-01-01'));
  recordObservation(h, 'k', 600, new Date('2027-01-01'));
  assert.deepEqual(h.k, [{ d: '2027-01-01', p: 600 }]);
});

test('SerpApi budget is counted per month', () => {
  const u = {};
  spend(u, 3, NOW);
  assert.equal(budgetLeft(u, 5, NOW), 2);
  assert.equal(budgetLeft(u, 5, new Date('2027-02-01')), 5);
});

test('trips are cleaned up: defaults, airports, dates', () => {
  const t = normalizeTrip({ name: 'Lisbon', to: 'lis, xx, LIS' }, config, NOW);
  assert.deepEqual(t.to, ['LIS']);
  assert.deepEqual(t.from, ['EWR', 'JFK', 'LGA', 'PHL']);
  assert.deepEqual(t.returnTo, t.from);
  assert.equal(t.openJaw, false);
  assert.equal(t.earliest, '2027-01-02');
  assert.deepEqual(t.nights, { min: 4, max: 14 });
  const oj = normalizeTrip({ name: 'X', to: ['CPH'], from: ['PHL'], returnTo: ['EWR'], minNights: 10, maxNights: 5 }, config, NOW);
  assert.equal(oj.openJaw, true);
  assert.deepEqual(oj.nights, { min: 5, max: 10 });
  const same = normalizeTrip({ name: 'Y', to: ['CPH'], from: ['EWR', 'PHL'], returnTo: ['PHL', 'EWR'] }, config, NOW);
  assert.equal(same.openJaw, false);
  assert.equal(normalizeTrip({ to: ['CPH'], latest: '2026-12-01' }, config, NOW).expired, true);
  assert.deepEqual(monthsInWindow('2027-11-20', '2028-02-03'), ['2027-11', '2027-12', '2028-01', '2028-02']);
});

test('full scan finds trip deals from all four airports and the Google feed', async () => {
  const { output, state, notifications } = await scan();
  assert.deepEqual(output.errors, []);
  const names = output.deals.map((d) => d.tripName || d.destinationName);
  assert.ok(names.includes('Copenhagen in the summer'));
  assert.ok(names.includes('Hawaii'));
  assert.ok(names.includes('Lisbon'), 'Google feed deal should be kept');
  assert.ok(!names.includes('Chicago'), 'an 18% discount is below the 25% bar');
  assert.equal(output.deals[0].onTrip, true, 'trip deals come first');
  const cph = output.trips.find((t) => t.id === 'copenhagen');
  assert.ok(cph.outboundDate >= '2027-06-01' && cph.outboundDate <= '2027-08-31', 'stays inside the trip dates');
  const n = (Date.parse(cph.returnDate) - Date.parse(cph.outboundDate)) / 86400000;
  assert.ok(n >= 5 && n <= 10, 'stays inside the trip length');
  assert.ok(output.deals.some((d) => d.originAirport === 'PHL'), 'Philadelphia is searched');
  assert.equal(output.trips.find((t) => t.id === 'tulum').status, 'deal');
  assert.equal(state.usage['2027-01'], 3, '1 feed search + 2 Google checks');
  assert.ok(notifications.length > 0 && notifications.length <= config.notify.maxPerRun);
});

test('leave from one airport, come back to another', async () => {
  const calls = [];
  const base = fx();
  const spy = async (u) => { calls.push(new URL(String(u))); return base(u); };
  const oj = { trips: [{ id: 'cph-oj', name: 'Copenhagen', to: ['CPH'], from: ['PHL'], returnTo: ['EWR'], earliest: '2027-06-01', latest: '2027-06-30', minNights: 5, maxNights: 9 }] };
  const { output } = await runScan({ config, trips: oj, state: {}, env: keys, fetchImpl: spy, now: NOW });
  const t = output.trips[0];
  assert.equal(t.openJaw, true);
  assert.equal(t.originAirport, 'PHL');
  assert.equal(t.returnAirport, 'EWR');
  assert.equal(t.twoTickets, true);
  const n = (Date.parse(t.returnDate) - Date.parse(t.outboundDate)) / 86400000;
  assert.ok(n >= 5 && n <= 9);
  assert.ok(calls.some((u) => u.searchParams.get('origin') === 'CPH' && u.searchParams.get('destination') === 'EWR' && u.searchParams.get('one_way') === 'true'));
  assert.ok(decodeURIComponent(t.link).includes('to EWR'));
  if (t.status === 'deal') assert.ok(calls.some((u) => u.searchParams.get('multi_city_json')), 'Google check uses a multi-city search');
});

test('your own price limit makes a deal, paused and past trips are skipped', async () => {
  const list = { trips: [
    { id: 'malta', name: 'Malta', to: ['MLA'], maxPrice: 2000 },
    { id: 'p', name: 'Paused', to: ['CPH'], paused: true },
    { id: 'old', name: 'Old', to: ['CPH'], latest: '2026-11-01' },
  ] };
  const { output } = await runScan({ config, trips: list, state: {}, env: { TRAVELPAYOUTS_TOKEN: 't' }, fetchImpl: fx(), now: NOW });
  const malta = output.trips.find((t) => t.id === 'malta');
  assert.equal(malta.status, 'deal');
  assert.equal(malta.underYourPrice, true);
  assert.equal(output.trips.find((t) => t.id === 'p').status, 'paused');
  assert.equal(output.trips.find((t) => t.id === 'old').status, 'dates-passed');
});

test('a Google deal only counts for a trip inside its dates', async () => {
  const june = { trips: [{ id: 'tulum', name: 'Tulum', to: ['CUN'], earliest: '2027-06-01', latest: '2027-06-30' }] };
  const { output } = await runScan({ config, trips: june, state: {}, env: { SERPAPI_KEY: 's' }, fetchImpl: fx(), now: NOW });
  const cun = output.deals.find((d) => d.destAirport === 'CUN');
  assert.equal(cun.onTrip, false, 'the January Cancun fare is outside June');
});

test('a deal seen yesterday does not alert again today', async () => {
  const first = await scan();
  const next = await runScan({ config, trips, state: first.state, env: keys, fetchImpl: fx(), now: new Date('2027-01-02T11:00:00Z') });
  const before = new Set(first.output.deals.map((d) => d.id));
  assert.ok(next.output.deals.filter((d) => before.has(d.id)).every((d) => !d.isNew));
  const titles = first.notifications.map((n) => n.title);
  assert.ok(next.notifications.every((n) => !titles.includes(n.title)));
});

test('SerpApi budget stops Google searches when used up', async () => {
  const { output, state } = await runScan({ config, trips, state: { usage: { '2027-01': 200 } }, env: keys, fetchImpl: fx(), now: NOW });
  assert.equal(state.usage['2027-01'], 200);
  assert.ok(output.deals.every((d) => d.source !== 'google'));
});

test('runs with only one key, and explains when there are none', async () => {
  const onlyTp = await runScan({ config, trips, state: {}, env: { TRAVELPAYOUTS_TOKEN: 't' }, fetchImpl: fx(), now: NOW });
  assert.equal(onlyTp.output.sources.google, 'off');
  assert.ok(onlyTp.output.deals.length > 0);
  assert.ok(onlyTp.output.travelpayoutsCalls < 300, 'stays well inside the per-minute limit');
  const none = await runScan({ config, trips, state: {}, env: {}, fetchImpl: fx(), now: NOW });
  assert.equal(none.output.deals.length, 0);
  assert.match(none.output.errors[0], /No price source/);
});

test('a failing source is reported, not fatal, and keys never appear', async () => {
  const broken = async (u) => {
    const url = new URL(String(u));
    if (url.hostname === 'serpapi.com') return new Response(JSON.stringify({ error: 'Invalid API key.' }), { status: 401 });
    return fx()(u);
  };
  const { output } = await runScan({ config, trips, state: {}, env: { TRAVELPAYOUTS_TOKEN: 'secret-tp', SERPAPI_KEY: 'secret-serp' }, fetchImpl: broken, now: NOW });
  assert.equal(output.sources.google, 'partial');
  assert.ok(output.deals.length > 0);
  const text = JSON.stringify(output);
  assert.ok(!text.includes('secret-tp') && !text.includes('secret-serp'));
});

test('ntfy alerts are posted as JSON', async () => {
  const calls = [];
  const fake = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body) }); return new Response('{}', { status: 200 }); };
  await sendNotifications([{ title: 'Lisbon: $389', message: 'x', click: 'https://example.com' }], { topic: 'abc', fetchImpl: fake });
  assert.equal(calls[0].url, 'https://ntfy.sh/');
  assert.equal(calls[0].body.topic, 'abc');
});

test('Travelpayouts falls back to month-by-month round trips', async () => {
  const fake = async (u) => {
    const url = new URL(String(u));
    if (url.pathname.endsWith('/grouped_prices')) return new Response(JSON.stringify({ success: true, data: {} }));
    const m = url.searchParams.get('departure_at');
    assert.equal(url.searchParams.get('one_way'), 'false');
    return new Response(JSON.stringify({ success: true, data: [
      { origin_airport: 'JFK', destination_airport: 'CPH', price: 900, departure_at: `${m}-10T18:00:00-05:00`, return_at: `${m}-17T10:00:00+01:00`, transfers: 0, link: '/search/x' },
      { origin_airport: 'EWR', destination_airport: 'CPH', price: 400, departure_at: `${m}-10T18:00:00-05:00`, return_at: `${m}-11T10:00:00+01:00`, transfers: 1, link: '/search/y' },
    ] }));
  };
  const client = tp.makeClient({ token: 't', fetchImpl: fake });
  const fares = await tp.monthlyFares(client, { origin: 'JFK', destination: 'CPH', currency: 'USD', nightsRange: { min: 4, max: 14 } });
  assert.equal(fares.length, 12);
  assert.equal(fares[0].price, 900, 'the 1-night trip is outside 4-14 nights');
  assert.equal(fares[0].link, 'https://www.aviasales.com/search/x');
});

test('the call limit protects the free tier', async () => {
  const client = tp.makeClient({ token: 't', fetchImpl: fx(), maxCalls: 1 });
  await client.get('/aviasales/v3/grouped_prices', { origin: 'JFK', destination: 'CPH' });
  await assert.rejects(client.get('/aviasales/v3/grouped_prices', { origin: 'JFK', destination: 'CPH' }), /limit/);
});

test('a trip saved by the phone app is read the same way', async () => {
  const fromApp = { version: 1, trips: [{ id: 'lisbon-in-may-s6nh', name: 'Lisbon in May', to: ['LIS'], from: ['PHL'], returnTo: ['EWR'], earliest: '2027-05-01', latest: '2027-05-31', minNights: 6, maxNights: 9, maxPrice: 600, paused: false },
    { id: 'any', name: 'Anywhere Tulum', to: ['CUN'], from: [], returnTo: [], earliest: null, latest: null, minNights: null, maxNights: null, maxPrice: null, paused: false }] };
  const t = normalizeTrip(fromApp.trips[1], config, NOW);
  assert.deepEqual(t.from, config.homeAirports);
  assert.deepEqual(t.nights, config.defaultNights);
  const { output } = await runScan({ config, trips: fromApp, state: {}, env: { TRAVELPAYOUTS_TOKEN: 't' }, fetchImpl: fx(), now: NOW });
  assert.equal(output.trips.length, 2);
  assert.deepEqual(output.errors, []);
});
