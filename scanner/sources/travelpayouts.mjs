// Travelpayouts (Aviasales) Data API. Free token after signing up at travelpayouts.com.
// Prices are cached from real searches in the last few days, so they are a guide,
// not a live quote. Docs: support.travelpayouts.com/hc/en-us/articles/203956163
// Limits: 300-600 requests a minute depending on the endpoint.

const BASE = 'https://api.travelpayouts.com';

export function makeClient({ token, fetchImpl = fetch, pauseMs = 0, maxCalls = Infinity }) {
  let calls = 0;
  async function get(path, params) {
    if (calls >= maxCalls) throw new Error('Travelpayouts call limit for this run reached');
    calls++;
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const res = await fetchImpl(url, { headers: { 'X-Access-Token': token, 'Accept-Encoding': 'gzip, deflate' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Travelpayouts ${path} answered ${res.status}`);
    const body = await res.json();
    if (body.success === false) throw new Error(`Travelpayouts ${path}: ${body.error || 'request failed'}`);
    return body.data;
  }
  return { get, calls: () => calls };
}

function toFare(key, f, origin, destination) {
  return {
    month: String(key).slice(0, 7),
    price: Number(f.price),
    departureAt: f.departure_at?.slice(0, 10),
    returnAt: f.return_at ? f.return_at.slice(0, 10) : null,
    originAirport: f.origin_airport || origin,
    destAirport: f.destination_airport || destination,
    airline: f.airline || null,
    transfers: Number.isFinite(f.transfers) ? f.transfers : null,
    link: f.link ? 'https://www.aviasales.com' + (f.link.startsWith('/') ? f.link : '/' + f.link) : null,
  };
}

function valid(f) {
  return Number.isFinite(f.price) && f.price > 0 && f.departureAt;
}

export function nights(f) {
  return f.returnAt ? Math.round((Date.parse(f.returnAt) - Date.parse(f.departureAt)) / 86400000) : null;
}

export function nextMonths(n, now = new Date()) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
  return out;
}

// Cheapest round trip departing in each of the next ~12 months (one call).
// Falls back to month-by-month calls if the grouped call has no round trips.
export async function monthlyFares(client, { origin, destination, currency, nightsRange }) {
  const data = await client.get('/aviasales/v3/grouped_prices', {
    origin, destination, group_by: 'month', currency: currency.toLowerCase(), market: 'us',
    min_trip_duration: nightsRange?.min, max_trip_duration: nightsRange?.max,
  });
  const grouped = Object.entries(data || {}).map(([k, f]) => toFare(k, f, origin, destination)).filter(valid);
  if (grouped.some((f) => f.returnAt)) return grouped;
  return roundTripsByMonth(client, { origin, destination, currency, nightsRange, months: nextMonths(12) });
}

// Cheapest round trip departing in each listed month (prices_for_dates, one_way=false).
export async function roundTripsByMonth(client, { origin, destination, currency, nightsRange, months }) {
  const out = [];
  for (const m of months) {
    let rows;
    try {
      rows = await client.get('/aviasales/v3/prices_for_dates', {
        origin, destination, departure_at: m, one_way: false, sorting: 'price', limit: 30,
        currency: currency.toLowerCase(), market: 'us',
      });
    } catch {
      continue;
    }
    const fares = (rows || [])
      .map((f) => toFare(m, f, origin, destination))
      .filter((f) => valid(f) && f.returnAt)
      .filter((f) => !nightsRange || (nights(f) >= (nightsRange.min ?? 0) && nights(f) <= (nightsRange.max ?? 365)))
      .sort((a, b) => a.price - b.price);
    if (fares[0]) out.push(fares[0]);
  }
  return out;
}

// All one-way fares found for departures in the listed months (used for trips that
// leave from one airport and come back to another).
export async function oneWays(client, { origin, destination, currency, months }) {
  const out = [];
  for (const m of months) {
    let rows;
    try {
      rows = await client.get('/aviasales/v3/prices_for_dates', {
        origin, destination, departure_at: m, one_way: true, sorting: 'price', limit: 100,
        currency: currency.toLowerCase(), market: 'us',
      });
    } catch {
      continue;
    }
    out.push(...(rows || []).map((f) => ({ ...toFare(m, f, origin, destination), returnAt: null })).filter(valid));
  }
  return out;
}
