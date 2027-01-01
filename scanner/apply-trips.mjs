// Moves trips sent from the phone into docs/trips.json.
// The app's "Send to GitHub" button opens GitHub's new-file page with
// trips-inbox/update-<time>.json filled in; committing it starts the
// "Save trips from phone" workflow, which runs this. No token is needed.
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return s || null;
}
function codes(v) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((c) => String(c).trim().toUpperCase()).filter((c) => CODE.test(c)))].slice(0, 20);
}
function day(v) {
  return typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}
function int(v, lo, hi) {
  const n = Number(v);
  return v === null || v === '' || !Number.isFinite(n) ? null : Math.min(hi, Math.max(lo, Math.round(n)));
}

// Keeps only the fields the check uses, in the shapes it expects.
// Throws when the file is not a trips list at all.
export function sanitizeTrips(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.trips)) throw new Error('not a trips file: it needs a "trips" list');
  if (doc.trips.length > 50) throw new Error('too many trips (the limit is 50)');
  const seen = new Set();
  const trips = [];
  for (const t of doc.trips) {
    if (!t || typeof t !== 'object') continue;
    const name = text(t.name, 60);
    const to = codes(t.to);
    if (!name || !to.length) continue;
    let id = String(t.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30);
    while (seen.has(id)) id += '-2';
    seen.add(id);
    const trip = {
      id, name, to, from: codes(t.from), returnTo: codes(t.returnTo),
      earliest: day(t.earliest), latest: day(t.latest),
      minNights: int(t.minNights, 0, 60), maxNights: int(t.maxNights, 0, 60),
      maxPrice: int(t.maxPrice, 1, 100000), paused: t.paused === true,
    };
    const toPlace = text(t.toPlace, 60), fromPlace = text(t.fromPlace, 60);
    if (toPlace) trip.toPlace = toPlace;
    if (fromPlace) trip.fromPlace = fromPlace;
    trips.push(trip);
  }
  return { version: 1, trips };
}

export function formatTrips(doc) {
  return '{\n  "version": 1,\n  "trips": [\n' + doc.trips.map((t) => '    ' + JSON.stringify(t).replace(/,"/g, ', "').replace(/":/g, '": ')).join(',\n') + '\n  ]\n}\n';
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const inbox = path.join(root, 'trips-inbox');
  let files = [];
  try { files = (await readdir(inbox)).filter((f) => f.endsWith('.json')).sort(); } catch { /* no inbox */ }
  if (!files.length) { console.log('Nothing in trips-inbox.'); return; }
  // Each file is the phone's whole trip list; the newest one wins.
  const newest = files[files.length - 1];
  let doc;
  try {
    doc = sanitizeTrips(JSON.parse(await readFile(path.join(inbox, newest), 'utf8')));
  } catch (e) {
    console.error(`Could not use ${newest}: ${e.message}`);
    process.exitCode = 1;
  }
  if (doc) {
    await writeFile(path.join(root, 'docs/trips.json'), formatTrips(doc));
    console.log(`Saved ${doc.trips.length} trips from ${newest}: ${doc.trips.map((t) => t.name).join('; ')}`);
  }
  for (const f of files) await rm(path.join(inbox, f));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
