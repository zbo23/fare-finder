// SerpApi Google Flights. Free plan: 250 searches a month (serpapi.com/pricing).
// - dealsFeed(): Google Flights "deals" from your home airports, with Google's own
//   average price and discount, much like Going's deal emails. 1 search per call.
// - priceInsight(): Google's typical price range for one route and set of dates. 1 search.

const BASE = 'https://serpapi.com/search.json';

async function search(params, apiKey, fetchImpl) {
  const url = new URL(BASE);
  for (const [k, v] of Object.entries({ ...params, api_key: apiKey })) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(45000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`SerpApi ${params.engine}: ${body.error || res.status}`);
  return body;
}

export async function dealsFeed({ homeAirports, currency, apiKey, fetchImpl = fetch }) {
  const body = await search(
    { engine: 'google_flights_deals', departure_id: homeAirports.join(','), currency, hl: 'en', gl: 'us', type: 1 },
    apiKey,
    fetchImpl,
  );
  return (body.deals || [])
    .map((d) => ({
      source: 'google',
      destinationName: d.name,
      country: d.country || null,
      destAirport: d.arrival_airport_code,
      originAirport: d.departure_airport_code,
      price: Number(d.price),
      typicalPrice: Number.isFinite(d.average_price) ? d.average_price : null,
      discountPercent: Number.isFinite(d.discount_percentage) ? d.discount_percentage : null,
      outboundDate: d.outbound_date,
      returnDate: d.return_date || null,
      stops: Number.isFinite(d.stops) ? d.stops : null,
      airline: d.airline || null,
      durationMin: d.flight_duration || null,
      link: d.flight_link || null,
      thumbnail: d.thumbnail || null,
    }))
    .filter((d) => Number.isFinite(d.price) && d.destAirport);
}

export async function priceInsight({ from, to, outboundDate, returnDate, currency, apiKey, fetchImpl = fetch }) {
  const body = await search(
    {
      engine: 'google_flights',
      departure_id: from,
      arrival_id: to,
      outbound_date: outboundDate,
      return_date: returnDate || undefined,
      type: returnDate ? 1 : 2,
      currency,
      hl: 'en',
      gl: 'us',
    },
    apiKey,
    fetchImpl,
  );
  const pi = body.price_insights || {};
  return {
    lowestPrice: Number.isFinite(pi.lowest_price) ? pi.lowest_price : null,
    priceLevel: pi.price_level || null,
    typicalRange: Array.isArray(pi.typical_price_range) ? pi.typical_price_range : null,
    link: body.search_metadata?.google_flights_url || null,
  };
}

// Leave from one airport and come back to another: Google Flights multi-city search.
// legs: [{ from, to, date }, { from, to, date }]. 1 search.
export async function multiCityPrice({ legs, currency, apiKey, fetchImpl = fetch }) {
  const body = await search(
    {
      engine: 'google_flights',
      type: 3,
      multi_city_json: JSON.stringify(legs.map((l) => ({ departure_id: l.from, arrival_id: l.to, date: l.date }))),
      currency,
      hl: 'en',
      gl: 'us',
    },
    apiKey,
    fetchImpl,
  );
  const prices = [...(body.best_flights || []), ...(body.other_flights || [])].map((f) => f.price).filter(Number.isFinite);
  const pi = body.price_insights || {};
  return {
    lowestPrice: Number.isFinite(pi.lowest_price) ? pi.lowest_price : prices.length ? Math.min(...prices) : null,
    priceLevel: pi.price_level || null,
    typicalRange: Array.isArray(pi.typical_price_range) ? pi.typical_price_range : null,
    link: body.search_metadata?.google_flights_url || null,
  };
}
