// Finds the airports for a place you type: an airport code ("JFK"), a city ("Lisbon"),
// a state or region ("Hawaii"), a country ("Croatia") or any town ("Hoboken, NJ").
// Uses the airport list in data/airports.json. For towns without an airport it asks a free
// place search where the town is: Open-Meteo's (GeoNames data), then OpenStreetMap's.
(function (root) {
  const SIZE_NAME = ['major airport', 'airport', 'small airport'];

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function toObjects(list) {
    return (list || []).map((a) => ({ code: a[0], name: a[1], city: a[2], region: a[3], country: a[4], lat: a[5], lon: a[6], size: a[7] }));
  }

  function miles(a, b) {
    const r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
  }

  // Bigger airports first, then the closest. Picks the ones to tick by default:
  // every major airport in range (at most 5); where there are few, mid-size ones within 40 miles too.
  function rank(list, center) {
    const withDist = list.map((a) => ({ ...a, miles: center ? Math.round(miles(center, a)) : null }));
    withDist.sort((x, y) => x.size - y.size || (x.miles ?? 0) - (y.miles ?? 0) || x.code.localeCompare(y.code));
    let picked = 0;
    for (const a of withDist) {
      a.selected = picked < 5 && a.size === 0;
      if (a.selected) picked++;
    }
    // Few big airports around: also tick the nearby mid-size ones.
    if (picked < 2) for (const a of withDist) {
      if (picked < 4 && !a.selected && a.size === 1 && a.miles != null && a.miles <= 40) { a.selected = true; picked++; }
    }
    if (!picked) for (const a of withDist.slice(0, 2)) a.selected = true;
    return withDist.slice(0, 10);
  }

  function nearby(airports, center, radiusMiles) {
    const inRange = airports.filter((a) => miles(center, a) <= radiusMiles);
    return rank(inRange.length ? inRange : airports.slice().sort((x, y) => miles(center, x) - miles(center, y)).slice(0, 3), center);
  }

  function within(airports, box) {
    const [s, n, w, e] = box.map(Number);
    return airports.filter((a) => a.lat >= s && a.lat <= n && (w <= e ? a.lon >= w && a.lon <= e : a.lon >= w || a.lon <= e));
  }

  function byArea(airports, matches) {
    const big = matches.filter((a) => a.size <= 1);
    const pool = (big.length ? big : matches).slice().sort((x, y) => x.size - y.size || x.code.localeCompare(y.code));
    return pool.slice(0, 8).map((a, i) => ({ ...a, miles: null, selected: i < 6 }));
  }

  // Returns { label, how, airports: [{ code, name, city, miles, selected }] } or null.
  async function resolve(text, airportsRaw, { radiusMiles = 100, geocode = null } = {}) {
    const airports = Array.isArray(airportsRaw?.[0]) ? toObjects(airportsRaw) : airportsRaw || [];
    const raw = String(text || '').trim();
    if (!raw) return null;
    const byCode = new Map(airports.map((a) => [a.code, a]));

    // 1) Airport codes, like "JFK" or "JFK, LGA".
    const tokens = raw.toUpperCase().split(/[\s,/]+/).filter(Boolean);
    if (tokens.length && tokens.every((t) => /^[A-Z]{3}$/.test(t))) {
      const found = tokens.map((t) => byCode.get(t) || (airports.length ? null : { code: t, name: t, city: '', size: 1 })).filter(Boolean);
      if (found.length === tokens.length) return { label: raw.toUpperCase(), how: 'codes', airports: found.map((a) => ({ ...a, miles: null, selected: true })) };
    }

    const full = norm(raw);
    const first = norm(raw.split(',')[0]);
    // 2) A city that has its own airport: that airport plus others around it.
    const second = raw.includes(',') ? norm(raw.split(',').slice(1).join(' ')) : '';
    let city = airports.filter((a) => norm(a.city) === first);
    // "Portland, Maine": keep only the Portland in Maine; if nothing fits, look the place up.
    if (second) city = city.filter((a) => norm(a.region) === second || norm(a.country) === second);
    if (city.length) {
      const c = city.slice().sort((x, y) => x.size - y.size)[0];
      return { label: raw, how: 'city', airports: nearby(airports, c, radiusMiles) };
    }
    // 3) A country or a state/region: its main airports.
    const country = airports.filter((a) => norm(a.country) === full || norm(a.country) === first);
    if (country.length) return { label: raw, how: 'country', airports: byArea(airports, country) };
    const region = airports.filter((a) => norm(a.region) === full || norm(a.region) === first);
    if (region.length) return { label: raw, how: 'region', airports: byArea(airports, region) };
    // 4) An airport named after the place, like "Bradley".
    const named = airports.filter((a) => norm(a.name).includes(first) && first.length >= 4);
    if (named.length && !geocode) return { label: raw, how: 'name', airports: rank(named, null) };

    // 5) Anywhere else: look the place up, then take the airports around it.
    if (!geocode || !airports.length) return null;
    const place = await geocode(raw);
    if (!place) return named.length ? { label: raw, how: 'name', airports: rank(named, null) } : null;
    const center = { lat: Number(place.lat), lon: Number(place.lon) };
    const box = place.boundingbox;
    if (box && miles({ lat: Number(box[0]), lon: Number(box[2]) }, { lat: Number(box[1]), lon: Number(box[3]) }) > 250) {
      const inside = within(airports, box);
      if (inside.length) return { label: place.name || raw, how: 'area', airports: byArea(airports, inside) };
    }
    return { label: place.name || raw, how: 'nearby', airports: nearby(airports, center, radiusMiles) };
  }

  const US_STATES = { AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california', CO: 'colorado', CT: 'connecticut',
    DE: 'delaware', DC: 'district of columbia', FL: 'florida', GA: 'georgia', HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana',
    IA: 'iowa', KS: 'kansas', KY: 'kentucky', LA: 'louisiana', ME: 'maine', MD: 'maryland', MA: 'massachusetts', MI: 'michigan',
    MN: 'minnesota', MS: 'mississippi', MO: 'missouri', MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new hampshire', NJ: 'new jersey',
    NM: 'new mexico', NY: 'new york', NC: 'north carolina', ND: 'north dakota', OH: 'ohio', OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania',
    RI: 'rhode island', SC: 'south carolina', SD: 'south dakota', TN: 'tennessee', TX: 'texas', UT: 'utah', VT: 'vermont', VA: 'virginia',
    WA: 'washington', WV: 'west virginia', WI: 'wisconsin', WY: 'wyoming', PR: 'puerto rico' };

  // Open-Meteo's free place search (GeoNames data). Tried first when you tap Find airports.
  async function openMeteoGeocode(q, fetchImpl = root.fetch?.bind(root)) {
    const [namePart, ...rest] = String(q).split(',');
    let want = norm(rest.join(' '));
    if (US_STATES[want.toUpperCase()]) want = US_STATES[want.toUpperCase()];
    const url = `https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&format=json&name=${encodeURIComponent(namePart.trim())}`;
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`place search answered ${res.status}`);
    const list = (await res.json())?.results || [];
    const fits = (p) => !want || [p.admin1, p.country, p.country_code, p.admin2].some((x) => norm(x) === want || (want.length > 3 && norm(x).includes(want)));
    const p = list.find(fits) || (want ? null : list[0]);
    if (!p) return null;
    const area = /^(PCL|ADM1)/.test(p.feature_code || '');
    const d = area ? 3 : 0; // a country or state: look at a wider box around its middle
    return {
      lat: p.latitude, lon: p.longitude, name: p.name,
      boundingbox: area ? [p.latitude - d, p.latitude + d, p.longitude - d * 1.3, p.longitude + d * 1.3] : null,
    };
  }

  // Tries each free place search in turn, so one being down or busy doesn't stop you.
  async function geocode(q, fetchImpl) {
    for (const fn of [openMeteoGeocode, osmGeocode]) {
      try {
        const p = await fn(q, fetchImpl);
        if (p) return p;
      } catch { /* try the next one */ }
    }
    return null;
  }

  // OpenStreetMap's free place search. Only called when you tap Find airports.
  async function osmGeocode(q, fetchImpl = root.fetch?.bind(root)) {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=${encodeURIComponent(q)}`;
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`place search answered ${res.status}`);
    const list = await res.json();
    const p = list?.[0];
    return p ? { lat: p.lat, lon: p.lon, boundingbox: p.boundingbox, name: p.name || p.display_name?.split(',')[0] } : null;
  }

  function describe(a) {
    const where = [a.city, a.miles != null ? `${a.miles} mi` : null].filter(Boolean).join(', ');
    return `${a.code} · ${where || SIZE_NAME[a.size] || ''}`;
  }

  root.FarePlaces = { resolve, geocode, openMeteoGeocode, osmGeocode, toObjects, miles, describe, norm };
})(typeof window !== 'undefined' ? window : globalThis);
