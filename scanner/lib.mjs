// Shared helpers: medians, baselines, history and usage bookkeeping.

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : Math.round((v[mid - 1] + v[mid]) / 2);
}

export function todayISO(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function monthKey(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

export function daysBetween(a, b) {
  return Math.round((new Date(b) - new Date(a)) / 86400000);
}

// history: { "NYC-CPH": [{ d: "2027-01-01", p: 612 }, ...] }
// Keeps one observation per route per day (the cheapest) and drops anything older than keepDays.
export function recordObservation(history, routeKey, price, now = new Date(), keepDays = 180) {
  const day = todayISO(now);
  const list = (history[routeKey] ||= []);
  const existing = list.find((o) => o.d === day);
  if (existing) existing.p = Math.min(existing.p, price);
  else list.push({ d: day, p: price });
  history[routeKey] = list.filter((o) => daysBetween(o.d, day) <= keepDays);
  return history;
}

// Typical price for a route: the median of what we have seen over time plus
// the cheapest fare in each upcoming month. Months are a stand-in for history
// until the app has a few weeks of its own observations.
export function typicalPrice({ history = [], monthPrices = [] }) {
  const observed = history.map((o) => o.p);
  // Once we have 14+ days of our own data, weight it by counting it twice.
  const pool = observed.length >= 14 ? [...observed, ...observed, ...monthPrices] : [...observed, ...monthPrices];
  return median(pool);
}

export function isDeal(price, typical, threshold) {
  if (!Number.isFinite(price) || !Number.isFinite(typical) || typical <= 0) return false;
  return price <= typical * threshold;
}

export function discountPercent(price, typical) {
  if (!Number.isFinite(price) || !Number.isFinite(typical) || typical <= 0) return null;
  return Math.max(0, Math.round((1 - price / typical) * 100));
}

// SerpApi free plan is 250 searches a month. usage: { "2027-01": 12 }
export function budgetLeft(usage, monthlyBudget, now = new Date()) {
  return Math.max(0, monthlyBudget - (usage[monthKey(now)] || 0));
}

export function spend(usage, n = 1, now = new Date()) {
  const k = monthKey(now);
  usage[k] = (usage[k] || 0) + n;
  // keep only the last 3 months
  for (const key of Object.keys(usage).sort().slice(0, -3)) delete usage[key];
  return usage;
}

export function googleFlightsLink(from, to, outbound, inbound, backTo) {
  let q;
  if (inbound && backTo && backTo !== from) q = `Flights from ${from} to ${to} on ${outbound} and from ${to} to ${backTo} on ${inbound}`;
  else if (inbound) q = `Flights from ${from} to ${to} on ${outbound} through ${inbound}`;
  else q = `Flights from ${from} to ${to} on ${outbound} one way`;
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`;
}

const CODE = /^[A-Z]{3}$/;
function codes(list) {
  return [...new Set((Array.isArray(list) ? list : String(list || '').split(/[\s,]+/)).map((c) => String(c).trim().toUpperCase()).filter((c) => CODE.test(c)))];
}
function isoDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}
function addDays(iso, n) {
  return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
}

// Cleans up a trip from trips.json (it may have been edited by hand or in the app).
// Empty "from" means all home airports; empty "returnTo" means the same airports as "from".
export function normalizeTrip(t, config, now = new Date()) {
  const home = config.homeAirports;
  const today = todayISO(now);
  const from = codes(t.from).length ? codes(t.from) : home;
  const returnTo = codes(t.returnTo);
  let earliest = isoDate(t.earliest) || addDays(today, 1);
  if (earliest <= today) earliest = addDays(today, 1);
  const latest = isoDate(t.latest) || addDays(today, 330);
  const min = Number.isFinite(Number(t.minNights)) && t.minNights !== null && t.minNights !== '' ? Number(t.minNights) : config.defaultNights?.min ?? 4;
  const max = Number.isFinite(Number(t.maxNights)) && t.maxNights !== null && t.maxNights !== '' ? Number(t.maxNights) : config.defaultNights?.max ?? 14;
  const sameBack = returnTo.length === 0 || (returnTo.length === from.length && returnTo.every((a) => from.includes(a)));
  return {
    id: String(t.id || t.name || codes(t.to).join('-')).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40),
    name: String(t.name || codes(t.to).join(', ')).slice(0, 60),
    to: codes(t.to),
    from,
    returnTo: sameBack ? from : returnTo,
    openJaw: !sameBack,
    earliest,
    latest,
    nights: { min: Math.max(0, Math.min(min, max)), max: Math.max(min, max) },
    maxPrice: Number(t.maxPrice) > 0 ? Number(t.maxPrice) : null,
    paused: Boolean(t.paused),
    expired: latest < addDays(today, 1),
  };
}

export function monthsInWindow(earliest, latest) {
  const out = [];
  let y = Number(earliest.slice(0, 4)), m = Number(earliest.slice(5, 7));
  const endKey = latest.slice(0, 7);
  while (true) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > endKey || out.length > 13) break;
    out.push(key);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function inWindow(date, trip) {
  return Boolean(date) && date >= trip.earliest && date <= trip.latest;
}

export function dealId(d) {
  return [d.tripId || '', d.originAirport || d.origin, d.destAirport, d.returnAirport || '', d.outboundDate, d.returnDate || '', d.price].join('|');
}
