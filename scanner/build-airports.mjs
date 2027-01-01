#!/usr/bin/env node
// Builds docs/data/airports.json, the list the app uses to find the airports near a place
// you type. Source: OurAirports (ourairports.com/data), which is public domain.
// Keeps only airports with a 3-letter code and scheduled passenger flights.
// Runs in the daily GitHub job; it only downloads again when the file is a month old.
//
//   node scanner/build-airports.mjs           rebuild if missing or older than 30 days
//   node scanner/build-airports.mjs --force   rebuild now

import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://davidmegginson.github.io/ourairports-data/';
const SIZE = { large_airport: 0, medium_airport: 1, small_airport: 2 };

// Small CSV reader that handles quoted fields with commas and doubled quotes.
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

// Each airport: [code, name, city, region name, country name, lat, lon, size (0 large, 1 medium, 2 small)]
export function buildAirports({ airportsCsv, regionsCsv, countriesCsv }) {
  const regions = Object.fromEntries(parseCSV(regionsCsv).map((r) => [r.code, r.name]));
  const countries = Object.fromEntries(parseCSV(countriesCsv).map((c) => [c.code, c.name]));
  const seen = new Set();
  const out = [];
  for (const a of parseCSV(airportsCsv)) {
    const code = (a.iata_code || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || a.scheduled_service !== 'yes' || !(a.type in SIZE) || seen.has(code)) continue;
    const lat = Number(a.latitude_deg), lon = Number(a.longitude_deg);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    seen.add(code);
    out.push([
      code, a.name, a.municipality || '', regions[a.iso_region] || '', countries[a.iso_country] || a.iso_country,
      Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000, SIZE[a.type],
    ]);
  }
  return out.sort((x, y) => x[7] - y[7] || x[0].localeCompare(y[0]));
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = path.join(root, 'docs/data/airports.json');
  const force = process.argv.includes('--force');
  try {
    const s = await stat(file);
    if (!force && Date.now() - s.mtimeMs < 30 * 86400000) {
      const json = JSON.parse(await readFile(file, 'utf8'));
      if (json.airports?.length > 1000 && Date.now() - Date.parse(json.builtAt) < 30 * 86400000) {
        console.log(`Airport list is recent (${json.airports.length} airports), nothing to do.`);
        return;
      }
    }
  } catch { /* missing: build it */ }
  const get = async (name) => {
    const res = await fetch(BASE + name);
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return res.text();
  };
  const [airportsCsv, regionsCsv, countriesCsv] = await Promise.all([get('airports.csv'), get('regions.csv'), get('countries.csv')]);
  const airports = buildAirports({ airportsCsv, regionsCsv, countriesCsv });
  if (airports.length < 1000) throw new Error(`only ${airports.length} airports found, keeping the old list`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ builtAt: new Date().toISOString(), source: 'OurAirports (public domain)', airports }) + '\n');
  console.log(`Airport list rebuilt: ${airports.length} airports with scheduled flights.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('Airport list not rebuilt:', e.message); process.exitCode = 0; });
}
