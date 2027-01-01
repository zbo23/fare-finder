// A stand-in for fetch() that answers Travelpayouts and SerpApi requests with
// made-up but realistic sample data. Used by `scan.mjs --demo` and the tests.
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Typical round-trip prices from the New York area (made up for the demo, roughly realistic).
const BASE = { CPH: 720, TQO: 480, CUN: 390, HNL: 760, OGG: 820, KOA: 840, LIH: 880, CNS: 1650, BGR: 330, BHB: 520, DBV: 980, SPU: 940, MLA: 1050, TIV: 1100, TGD: 1080, LIS: 700 };
const HOME = { EWR: 1, JFK: 1, LGA: 1.04, PHL: 0.97 };
// Sample "deals" baked in: cheap months for a few places.
const DIP = { CPH: { '06': 0.6 }, OGG: { '02': 0.62 }, DBV: { '05': 0.68 } };

function season(month) {
  const m = Number(month.slice(5, 7));
  return 1 + 0.18 * Math.sin((m / 12) * Math.PI * 2);
}
function priceFor(home, away, month) {
  const base = BASE[away];
  if (!base) return null;
  return Math.round(base * season(month) * (DIP[away]?.[month.slice(5, 7)] ?? 1) * (HOME[home] ?? 1));
}
function addDays(iso, n) {
  return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
}
function row(origin, destination, dep, ret, price, i) {
  return {
    origin, destination, origin_airport: origin, destination_airport: destination, price,
    airline: ['UA', 'DL', 'B6', 'AA', 'SK'][i % 5], flight_number: String(100 + i),
    departure_at: `${dep}T18:00:00-05:00`, return_at: ret ? `${ret}T10:00:00+01:00` : undefined,
    transfers: destination === 'CNS' || origin === 'CNS' ? 2 : i % 2, return_transfers: i % 2, duration: 600,
    link: `/search/${origin}${dep.slice(8, 10)}${dep.slice(5, 7)}${destination}1?t=demo`,
  };
}
function monthsAhead(now, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1 + i, 1)).toISOString().slice(0, 7));
  return out;
}

function groupedPrices(url, now) {
  const o = url.searchParams.get('origin');
  const d = url.searchParams.get('destination');
  const minN = Number(url.searchParams.get('min_trip_duration') || 7);
  const data = {};
  monthsAhead(now, 11).forEach((m, i) => {
    const price = priceFor(o, d, m);
    if (!price) return;
    const dep = `${m}-1${(i % 8) + 1}`;
    data[`${m}-01`] = row(o, d, dep, addDays(dep, Math.max(minN, 7)), price, i);
  });
  return { success: true, data };
}

function pricesForDates(url) {
  const o = url.searchParams.get('origin');
  const d = url.searchParams.get('destination');
  const m = url.searchParams.get('departure_at').slice(0, 7);
  const oneWay = url.searchParams.get('one_way') === 'true';
  const homeSide = HOME[o] ? o : d;
  const awaySide = HOME[o] ? d : o;
  const rt = priceFor(homeSide, awaySide, m);
  if (!rt) return { success: true, data: [] };
  const rows = [];
  for (let day = 3; day <= 27; day += 4) {
    const dep = `${m}-${String(day).padStart(2, '0')}`;
    const wiggle = 1 + ((day * 7) % 11) / 100;
    const price = Math.round(rt * wiggle * (oneWay ? 0.55 : 1));
    rows.push(row(o, d, dep, oneWay ? null : addDays(dep, 7), price, day));
  }
  return { success: true, data: rows.sort((a, b) => a.price - b.price) };
}

export function fixtureFetch(fixturesDir, now = new Date()) {
  return async (input) => {
    const url = new URL(String(input));
    let body;
    if (url.hostname === 'api.travelpayouts.com' && url.pathname.endsWith('/grouped_prices')) {
      body = groupedPrices(url, now);
    } else if (url.hostname === 'api.travelpayouts.com' && url.pathname.endsWith('/prices_for_dates')) {
      body = pricesForDates(url);
    } else if (url.hostname === 'serpapi.com' && url.searchParams.get('engine') === 'google_flights_deals') {
      body = JSON.parse(readFileSync(path.join(fixturesDir, 'serpapi-deals.json'), 'utf8'));
    } else if (url.hostname === 'serpapi.com' && url.searchParams.get('engine') === 'google_flights') {
      const legs = url.searchParams.get('multi_city_json');
      const to = legs ? JSON.parse(legs)[0].arrival_id : url.searchParams.get('arrival_id');
      const base = BASE[to] || 600;
      body = {
        search_metadata: { google_flights_url: `https://www.google.com/travel/flights?hl=en&q=demo-${to}` },
        best_flights: [{ price: Math.round(base * 0.66) }],
        price_insights: { lowest_price: Math.round(base * 0.63), price_level: 'low', typical_price_range: [Math.round(base * 0.85), Math.round(base * 1.2)] },
      };
    } else if (url.hostname === 'ntfy.sh') {
      body = { id: 'demo' };
    } else {
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}
