#!/usr/bin/env node
// Flight deals scanner. Runs once a day (GitHub Actions), reads fares for your trips
// from free sources, compares them to typical prices, and writes docs/data/deals.json.
// Your trips live in docs/trips.json, which the phone app can edit.
//
//   node scanner/scan.mjs          real run (needs TRAVELPAYOUTS_TOKEN and/or SERPAPI_KEY)
//   node scanner/scan.mjs --demo   sample data from test/fixtures, no keys, no alerts

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tp from './sources/travelpayouts.mjs';
import * as serp from './sources/serpapi.mjs';
import {
  typicalPrice, isDeal, discountPercent, recordObservation, budgetLeft, spend,
  googleFlightsLink, dealId, daysBetween, todayISO, normalizeTrip, monthsInWindow, inWindow,
} from './lib.mjs';

function nightsBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}
function addDays(iso, n) {
  return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
}
function nightsOk(trip, out, back) {
  const n = nightsBetween(out, back);
  return n >= trip.nights.min && n <= trip.nights.max;
}

// Finds the cheapest fare for one trip. Returns { best, monthPrices }.
async function scanTrip(trip, { client, currency, errors }) {
  const months = monthsInWindow(trip.earliest, trip.latest);
  const monthPrices = [];
  const candidates = [];

  if (!trip.openJaw) {
    for (const o of trip.from) {
      for (const d of trip.to) {
        let fares;
        try {
          fares = await tp.monthlyFares(client, { origin: o, destination: d, currency, nightsRange: trip.nights });
        } catch (e) {
          errors.push(`${trip.name} (${o} to ${d}): ${e.message}`);
          continue;
        }
        monthPrices.push(...fares.map((f) => f.price));
        let inWin = fares.filter((f) => inWindow(f.departureAt, trip) && f.returnAt && nightsOk(trip, f.departureAt, f.returnAt));
        // The month's cheapest may fall outside a short date window; look closer.
        if (!inWin.length && months.length <= 4) {
          const more = await tp.roundTripsByMonth(client, { origin: o, destination: d, currency, nightsRange: trip.nights, months });
          inWin = more.filter((f) => inWindow(f.departureAt, trip));
        }
        candidates.push(...inWin.map((f) => ({ ...f, returnAirport: f.originAirport, twoTickets: false })));
      }
    }
  } else {
    // Leave from one airport, come back to another: priced as two one-way tickets.
    const backMonths = monthsInWindow(trip.earliest, addDays(trip.latest, trip.nights.max));
    const outs = [];
    const backs = [];
    for (const o of trip.from) for (const d of trip.to) {
      outs.push(...(await tp.oneWays(client, { origin: o, destination: d, currency, months })).filter((f) => inWindow(f.departureAt, trip)));
    }
    for (const d of trip.to) for (const r of trip.returnTo) {
      backs.push(...(await tp.oneWays(client, { origin: d, destination: r, currency, months: backMonths })));
    }
    // A round trip's usual price is the yardstick for what this trip usually costs.
    for (const d of trip.to) {
      try {
        const rt = await tp.monthlyFares(client, { origin: trip.from[0], destination: d, currency, nightsRange: trip.nights });
        monthPrices.push(...rt.map((f) => f.price));
      } catch (e) {
        errors.push(`${trip.name} (${trip.from[0]} to ${d}): ${e.message}`);
      }
    }
    const cheapestOuts = outs.sort((a, b) => a.price - b.price).slice(0, 60);
    const cheapestBacks = backs.sort((a, b) => a.price - b.price).slice(0, 200);
    for (const out of cheapestOuts) {
      for (const back of cheapestBacks) {
        if (back.originAirport !== out.destAirport || !nightsOk(trip, out.departureAt, back.departureAt)) continue;
        candidates.push({
          price: out.price + back.price,
          departureAt: out.departureAt,
          returnAt: back.departureAt,
          originAirport: out.originAirport,
          destAirport: out.destAirport,
          returnAirport: back.destAirport,
          airline: [out.airline, back.airline].filter(Boolean).join(' / ') || null,
          transfers: Math.max(out.transfers ?? 0, back.transfers ?? 0),
          link: out.link,
          twoTickets: true,
        });
        break; // backs are sorted by price, so the first match is the cheapest for this outbound
      }
    }
  }
  const best = candidates.sort((a, b) => a.price - b.price)[0] || null;
  return { best, monthPrices };
}

export async function runScan({ config, trips: tripsFile, state, env = {}, fetchImpl = fetch, now = new Date() }) {
  const history = structuredClone(state.history || {});
  const seen = structuredClone(state.seen || {});
  const usage = structuredClone(state.usage || {});
  const errors = [];
  const sources = { travelpayouts: 'off', google: 'off' };
  const currency = config.currency || 'USD';
  const threshold = config.dealThreshold ?? 0.75;
  const trips = (tripsFile?.trips || []).map((t) => normalizeTrip(t, config, now)).filter((t) => t.to.length);

  const deals = [];
  const tripResults = [];

  // 1) Trip fares from Travelpayouts (free, cached).
  const tpToken = env.TRAVELPAYOUTS_TOKEN;
  const tpc = config.travelpayouts || {};
  let client = null;
  if (tpc.enabled !== false && tpToken) {
    sources.travelpayouts = 'ok';
    client = tp.makeClient({ token: tpToken, fetchImpl, pauseMs: tpc.pauseMs ?? 0, maxCalls: tpc.maxCallsPerRun ?? 1500 });
    for (const trip of trips) {
      const base = { ...trip };
      if (trip.paused) { tripResults.push({ ...base, status: 'paused' }); continue; }
      if (trip.expired) { tripResults.push({ ...base, status: 'dates-passed' }); continue; }
      const before = errors.length;
      const { best, monthPrices } = await scanTrip(trip, { client, currency, errors });
      if (errors.length > before) sources.travelpayouts = 'partial';
      if (!best) { tripResults.push({ ...base, status: 'no-data' }); continue; }
      const key = `trip:${trip.id}:${trip.from.join('')}-${trip.to.join('')}-${trip.returnTo.join('')}`;
      const typical = typicalPrice({ history: history[key] || [], monthPrices });
      recordObservation(history, key, best.price, now);
      const deal = isDeal(best.price, typical, threshold) || (trip.maxPrice != null && best.price <= trip.maxPrice);
      const summary = {
        ...base,
        status: deal ? 'deal' : 'normal',
        bestPrice: best.price,
        typicalPrice: typical,
        discountPercent: discountPercent(best.price, typical),
        underYourPrice: trip.maxPrice != null && best.price <= trip.maxPrice,
        originAirport: best.originAirport,
        destAirport: best.destAirport,
        returnAirport: best.returnAirport,
        outboundDate: best.departureAt,
        returnDate: best.returnAt,
        stops: best.transfers,
        airline: best.airline,
        twoTickets: best.twoTickets,
        link: googleFlightsLink(best.originAirport, best.destAirport, best.departureAt, best.returnAt, best.returnAirport),
        bookLink: best.link,
      };
      tripResults.push(summary);
      if (deal) {
        deals.push({
          source: 'travelpayouts', tripId: trip.id, tripName: trip.name, destinationName: trip.name, country: null,
          destAirport: summary.destAirport, originAirport: summary.originAirport, returnAirport: summary.returnAirport,
          price: summary.bestPrice, typicalPrice: typical, discountPercent: summary.discountPercent,
          underYourPrice: summary.underYourPrice, outboundDate: summary.outboundDate, returnDate: summary.returnDate,
          stops: summary.stops, airline: summary.airline, twoTickets: summary.twoTickets,
          link: summary.link, bookLink: summary.bookLink, onTrip: true, openJaw: trip.openJaw,
        });
      }
    }
  } else {
    for (const trip of trips) tripResults.push({ ...trip, status: trip.paused ? 'paused' : trip.expired ? 'dates-passed' : 'no-data' });
  }

  // 2) Google Flights via SerpApi: the daily deals feed, then confirm trip deals.
  const serpKey = env.SERPAPI_KEY;
  const sc = config.serpapi || {};
  const budget = sc.monthlyBudget ?? 200;
  if (sc.enabled !== false && serpKey) {
    sources.google = 'ok';
    for (let i = 0; i < (sc.dealsFeedPerRun ?? 1) && budgetLeft(usage, budget, now) > 0; i++) {
      try {
        spend(usage, 1, now);
        const feed = await serp.dealsFeed({ homeAirports: config.homeAirports, currency, apiKey: serpKey, fetchImpl });
        for (const d of feed) {
          const trip = trips.find((t) => !t.paused && !t.expired
            && t.to.includes(d.destAirport) && t.from.includes(d.originAirport) && t.returnTo.includes(d.originAirport)
            && inWindow(d.outboundDate, t) && (!d.returnDate || nightsOk(t, d.outboundDate, d.returnDate)));
          if (trip || (d.discountPercent ?? 0) >= (config.minDiscountPercent ?? 25)) {
            deals.push({ ...d, returnAirport: d.originAirport, onTrip: Boolean(trip), tripId: trip?.id || null, tripName: trip?.name || null });
          }
        }
      } catch (e) {
        errors.push(`Google deals feed: ${e.message}`);
        sources.google = 'partial';
      }
    }
    const toConfirm = deals
      .filter((d) => d.source === 'travelpayouts')
      .sort((a, b) => (b.discountPercent ?? 0) - (a.discountPercent ?? 0))
      .slice(0, sc.confirmPerRun ?? 2);
    for (const d of toConfirm) {
      if (budgetLeft(usage, budget, now) <= 0) break;
      try {
        spend(usage, 1, now);
        const pi = d.openJaw
          ? await serp.multiCityPrice({
            legs: [{ from: d.originAirport, to: d.destAirport, date: d.outboundDate }, { from: d.destAirport, to: d.returnAirport, date: d.returnDate }],
            currency, apiKey: serpKey, fetchImpl,
          })
          : await serp.priceInsight({ from: d.originAirport, to: d.destAirport, outboundDate: d.outboundDate, returnDate: d.returnDate, currency, apiKey: serpKey, fetchImpl });
        d.google = pi;
        if (pi.typicalRange && pi.lowestPrice != null) d.confirmed = pi.lowestPrice < pi.typicalRange[0];
        if (pi.link) d.link = pi.link;
      } catch (e) {
        errors.push(`Google check for ${d.tripName}: ${e.message}`);
      }
    }
  }

  // A Google deal that matches a trip also lights up that trip.
  for (const d of deals.filter((x) => x.source === 'google' && x.onTrip)) {
    const t = tripResults.find((x) => x.id === d.tripId);
    if (!t) continue;
    if (t.status !== 'deal' || d.price < t.bestPrice) {
      Object.assign(t, {
        status: 'deal', bestPrice: d.price, typicalPrice: d.typicalPrice, discountPercent: d.discountPercent,
        originAirport: d.originAirport, destAirport: d.destAirport, returnAirport: d.originAirport,
        outboundDate: d.outboundDate, returnDate: d.returnDate, stops: d.stops, airline: d.airline,
        twoTickets: false, link: d.link, bookLink: null,
      });
    }
  }

  // 3) New-deal bookkeeping, sorting and alerts.
  const today = todayISO(now);
  for (const d of deals) {
    d.id = dealId(d);
    if (!seen[d.id]) seen[d.id] = today;
    d.firstSeen = seen[d.id];
    d.isNew = d.firstSeen === today;
  }
  for (const [id, day] of Object.entries(seen)) if (daysBetween(day, today) > 60) delete seen[id];

  // Same trip from both sources: keep the Google one.
  const byKey = new Map();
  for (const d of deals) {
    const k = `${d.originAirport}|${d.destAirport}|${d.returnAirport || ''}|${d.outboundDate}|${d.returnDate || ''}`;
    const prev = byKey.get(k);
    if (!prev || (prev.source !== 'google' && d.source === 'google') || (prev.source === d.source && d.price < prev.price)) byKey.set(k, d);
  }
  const finalDeals = [...byKey.values()].sort(
    (a, b) => Number(b.onTrip) - Number(a.onTrip) || (b.discountPercent ?? 0) - (a.discountPercent ?? 0) || a.price - b.price,
  );

  const notifications = finalDeals
    .filter((d) => d.isNew && d.confirmed !== false)
    .slice(0, config.notify?.maxPerRun ?? 5)
    .map((d) => ({
      title: `${d.tripName || d.destinationName}: $${d.price}${d.twoTickets ? ' (2 one-ways)' : ' round trip'}`,
      message: [
        `${d.originAirport} to ${d.destAirport}, ${d.outboundDate}${d.returnDate ? ' to ' + d.returnDate : ''}${d.returnAirport && d.returnAirport !== d.originAirport ? `, back to ${d.returnAirport}` : ''}`,
        d.typicalPrice ? `Usually about $${d.typicalPrice}${d.discountPercent ? ` (${d.discountPercent}% off)` : ''}` : null,
        d.stops === 0 ? 'Nonstop' : d.stops ? `${d.stops} stop${d.stops > 1 ? 's' : ''}` : null,
      ].filter(Boolean).join('. '),
      click: d.link,
    }));

  if (sources.travelpayouts === 'off' && sources.google === 'off') {
    errors.push('No price source is set up yet. Add TRAVELPAYOUTS_TOKEN and/or SERPAPI_KEY as repository secrets.');
  }
  const output = {
    generatedAt: now.toISOString(),
    demo: false,
    homeAirports: config.homeAirports,
    currency,
    threshold,
    sources,
    googleSearchesThisMonth: usage[today.slice(0, 7)] || 0,
    googleMonthlyBudget: budget,
    travelpayoutsCalls: client ? client.calls() : 0,
    deals: finalDeals,
    trips: tripResults,
    errors,
  };
  return { output, state: { history, seen, usage }, notifications };
}

export async function sendNotifications(notifications, { topic, server = 'https://ntfy.sh', fetchImpl = fetch }) {
  const sent = [];
  for (const n of notifications) {
    const res = await fetchImpl(server.replace(/\/$/, '') + '/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, title: n.title, message: n.message, click: n.click || undefined, tags: ['airplane'] }),
    });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
    sent.push(n.title);
  }
  return sent;
}

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const demo = process.argv.includes('--demo');
  const config = await readJSON(path.join(root, 'config.json'), null);
  if (!config) throw new Error('config.json is missing or not valid JSON');
  const trips = await readJSON(path.join(root, 'docs/trips.json'), null);
  if (!trips) console.log('Note: docs/trips.json is missing or not valid JSON, so only the Google deals feed runs.');

  let env = process.env;
  let fetchImpl = fetch;
  let state = {
    history: await readJSON(path.join(root, 'state/history.json'), {}),
    seen: await readJSON(path.join(root, 'state/seen.json'), {}),
    usage: await readJSON(path.join(root, 'state/usage.json'), {}),
  };
  let runConfig = config;
  if (demo) {
    const { fixtureFetch } = await import('../test/fixture-fetch.mjs');
    fetchImpl = fixtureFetch(path.join(root, 'test/fixtures'));
    env = { TRAVELPAYOUTS_TOKEN: 'demo', SERPAPI_KEY: 'demo' };
    state = { history: {}, seen: {}, usage: {} };
    runConfig = { ...config, travelpayouts: { ...config.travelpayouts, pauseMs: 0 } };
  }

  const { output, state: next, notifications } = await runScan({ config: runConfig, trips: trips || { trips: [] }, state, env, fetchImpl });
  output.demo = demo;
  await mkdir(path.join(root, 'docs/data'), { recursive: true });
  await writeFile(path.join(root, 'docs/data/deals.json'), JSON.stringify(output, null, 2) + '\n');

  if (!demo) {
    await mkdir(path.join(root, 'state'), { recursive: true });
    await writeFile(path.join(root, 'state/history.json'), JSON.stringify(next.history) + '\n');
    await writeFile(path.join(root, 'state/seen.json'), JSON.stringify(next.seen) + '\n');
    await writeFile(path.join(root, 'state/usage.json'), JSON.stringify(next.usage) + '\n');
    if (process.env.NTFY_TOPIC && notifications.length) {
      try {
        await sendNotifications(notifications, { topic: process.env.NTFY_TOPIC, server: process.env.NTFY_SERVER || undefined });
      } catch (e) {
        console.error('Alert failed:', e.message);
      }
    }
  }
  console.log(`${output.deals.length} deals, ${output.trips.length} trips, ${notifications.length} new alerts${demo ? ' (demo)' : ''}.`);
  for (const e of output.errors) console.log('Note:', e);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
