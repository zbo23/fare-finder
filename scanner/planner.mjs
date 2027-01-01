// Search planner. Keeps the app inside the free limits without you having to think about it:
// - decides which trips are due this run (often for trips whose price moves a lot or that
//   are coming up soon, less often for steady trips months away),
// - skips airports that keep coming out pricier than the others on a trip, and tries them
//   again every week in case that changes,
// - paces the Google (SerpApi) searches so the monthly allowance lasts to the end of the month.
// Travelpayouts data is free, so it always does the first pass; Google only double-checks.

import { daysBetween, todayISO, monthKey } from './lib.mjs';

const HOUR = 3600000;

export function tripSignature(t) {
  return JSON.stringify([t.from, t.to, t.returnTo, t.earliest, t.latest, t.nights, t.maxPrice]);
}

// How much a trip's price moves: standard deviation divided by the average, over the
// last 14 checks. 0.08 means prices typically swing about 8% around the average.
export function volatility(obs = []) {
  const v = obs.slice(-14).map((o) => o.p).filter(Number.isFinite);
  if (v.length < 4) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  if (!(mean > 0)) return null;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return sd / mean;
}

export function runHours(cfg = {}) {
  return 24 / Math.max(1, cfg.runsPerDay ?? 2);
}

// How often one trip should be checked, and why (in plain words for the app).
export function checkInterval({ trip, obs = [], last = null, now = new Date(), cfg = {} }) {
  const every = runHours(cfg);
  const days = daysBetween(todayISO(now), trip.earliest);
  if (last?.status === 'no-data') return { hours: 24, reason: 'no fares have turned up for it yet' };
  if (!last || obs.length < 3) return { hours: every, reason: 'new trip, still learning its usual price' };
  if (last.status === 'deal' || (last.discountPercent ?? 0) >= 15) return { hours: every, reason: 'the price is low right now' };
  if (days <= (cfg.soonDays ?? 60)) return { hours: every, reason: 'the trip is coming up soon' };
  const cv = volatility(obs);
  if (cv != null && cv >= (cfg.volatile ?? 0.08)) return { hours: every, reason: 'its price moves a lot' };
  if (cv != null && cv < (cfg.steady ?? 0.03) && days > (cfg.farDays ?? 120)) {
    return { hours: cfg.steadyHours ?? 72, reason: 'its price is steady and the trip is months away' };
  }
  return { hours: 24, reason: 'its price moves a little' };
}

export function everyText(hours, cfg = {}) {
  if (hours <= runHours(cfg)) return (cfg.runsPerDay ?? 2) >= 2 ? 'twice a day' : 'once a day';
  if (hours <= 24) return 'once a day';
  return `every ${Math.round(hours / 24)} days`;
}

export function isDue({ entry, trip, hours, now = new Date() }) {
  if (!entry || !entry.lastChecked) return true;
  if (entry.sig !== tripSignature(trip)) return true;
  return now - new Date(entry.lastChecked) >= hours * HOUR - 90 * 60000; // 90 min slack for late runs
}

// Airports that have not been the cheapest in the last 3 full checks, and were at least a
// few percent pricier each time, are skipped until the next weekly full check.
export function chooseAirports({ trip, entry, now = new Date(), cfg = {} }) {
  const all = { from: trip.from, to: trip.to, skipped: { from: [], to: [] }, full: true };
  if (trip.openJaw || !entry || entry.sig !== tripSignature(trip)) return all;
  const recheckDays = cfg.recheckDays ?? 7;
  if (!entry.lastFull || daysBetween(entry.lastFull, todayISO(now)) >= recheckDays) return all;
  const recent = (entry.full || []).slice(-3);
  if (recent.length < 3) return all;
  const margin = cfg.margin ?? 0.03;
  const keep = (side, list) => {
    if (list.length < 2) return { keep: list, skip: [] };
    const skip = list.filter((code) => recent.every((r) => {
      const prices = r[side] || {};
      const best = Math.min(...Object.values(prices).filter(Number.isFinite));
      const p = prices[code];
      return Number.isFinite(best) && (!Number.isFinite(p) || p >= best * (1 + margin));
    }));
    const kept = list.filter((c) => !skip.includes(c));
    return kept.length ? { keep: kept, skip } : { keep: list, skip: [] };
  };
  const f = keep('byOrigin', trip.from);
  const t = keep('byDest', trip.to);
  if (!f.skip.length && !t.skip.length) return { ...all, full: false };
  return { from: f.keep, to: t.keep, skipped: { from: f.skip, to: t.skip }, full: false };
}

// Google searches this run may use: what is left this month, spread evenly over the
// checks left this month. Always at least 1 while anything is left.
export function googleAllowance({ used = 0, budget = 200, now = new Date(), cfg = {} }) {
  const remaining = budget - used;
  if (remaining <= 0) return 0;
  const perDay = Math.max(1, cfg.runsPerDay ?? 2);
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const daysLeft = daysInMonth - now.getUTCDate() + 1;
  const doneToday = Math.floor(now.getUTCHours() / (24 / perDay));
  const runsLeft = Math.max(1, daysLeft * perDay - doneToday);
  return Math.min(cfg.maxGooglePerRun ?? 6, Math.max(1, Math.round(remaining / runsLeft)));
}

export function feedDueToday(plan, now = new Date()) {
  return plan?.feedDay !== todayISO(now);
}

// After a full check, remember each airport's cheapest fare so later runs can skip the
// ones that never win.
export function recordFull(entry, candidates, now = new Date()) {
  const byOrigin = {}, byDest = {};
  for (const c of candidates) {
    if (!Number.isFinite(c.price)) continue;
    byOrigin[c.originAirport] = Math.min(byOrigin[c.originAirport] ?? Infinity, c.price);
    byDest[c.destAirport] = Math.min(byDest[c.destAirport] ?? Infinity, c.price);
  }
  entry.full = [...(entry.full || []), { d: todayISO(now), byOrigin, byDest }].slice(-4);
  entry.lastFull = todayISO(now);
  return entry;
}

export { monthKey };
