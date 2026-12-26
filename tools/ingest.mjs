// Incremental NSE history: fetches only missing sessions into data/history.json.gz, then writes data/snapshot.json (last 260 bars).
// Written from the documented sec_bhavdata_full format; NOT yet run against live NSE (blocked from the authoring sandbox).
import { parseBhav, bhavDate } from '../engine/bhav.js'; import { rowOf, dropCopies } from './lib.mjs'; import { writeSnapshot } from './snapshot.mjs';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'; import { gzipSync, gunzipSync } from 'node:zlib';
const DAYS = +process.env.DAYS || 1250, H = 'data/history.json.gz', iso = d => d.toISOString().slice(0, 10), fmt = d => iso(d).split('-').reverse().join('');
mkdirSync('data', { recursive: true });
const store = existsSync(H) ? JSON.parse(gunzipSync(readFileSync(H))) : { v: 1, days: {}, none: [] }; store.none ??= [];
const copies = dropCopies(store); for (const d of copies) if (!store.none.includes(d)) store.none.push(d); // holidays that were saved as a copy of the day before (until 26 Dec 2026)
// A 404 for a recent date usually means "not published yet" (NSE posts ~18:00 IST), not a holiday: forget recent misses so they are retried.
const recentCut = iso(new Date(Date.now() - 10 * 864e5)); store.none = store.none.filter(k => k < recentCut);
// Always look at the last 30 calendar days for new/missed sessions; backfill older days only while the store is short of DAYS.
// (Previously the loop stopped as soon as the store was full, so new sessions were never fetched.)
const todo = []; for (let i = 0, d = new Date(); i < DAYS * 1.5; i++, d = new Date(d.getTime() - 864e5)) {
  const k = iso(d), recent = i < 30; if (!recent && todo.length + Object.keys(store.days).length >= DAYS + 40) break;
  if ([0, 6].includes(d.getUTCDay()) || store.days[k] || store.none.includes(k)) continue; todo.push(new Date(d)); }
let ok = 0, fail = 0, pending = 0;
for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(async d => {
  const k = iso(d), r = await fetch(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${fmt(d)}.csv`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
  if (r?.status === 404) { if (k < iso(new Date(Date.now() - 5 * 864e5))) store.none.push(k); else pending++; return; } if (!r?.ok) { fail++; return; }
  const text = await r.text(), real = bhavDate(text); if (real && real !== k) { if (k < iso(new Date(Date.now() - 5 * 864e5))) store.none.push(k); else pending++; return; } // the previous session's file: a holiday, or not published yet
  store.days[k] = parseBhav(text).map(rowOf); ok++;
}));
for (const d of dropCopies(store)) { copies.push(d); ok--; pending++; } // second check, in case a file carries no date
const keep = Object.keys(store.days).sort().slice(-DAYS - 40); store.days = Object.fromEntries(keep.map(k => [k, store.days[k]]));
if (keep.length < 80) { console.error(`only ${keep.length} sessions available (fetched ${ok}, failed ${fail}); aborting`); process.exit(1); }
// Sector / industry map from the Nifty 500 constituents list (columns: Company Name, Industry, Symbol, ...). Kept from the last good fetch.
try {
  const r = await fetch('https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv', { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (r.ok) { const rows = (await r.text()).trim().split(/\r?\n/), h = rows[0].split(',').map(s => s.trim().toLowerCase()), si = h.indexOf('symbol'), ii = h.indexOf('industry'), m = {};
    for (const line of rows.slice(1)) { const c = line.split(','); if (c[si] && c[ii]) m[c[si].trim()] = c[ii].trim(); } if (Object.keys(m).length > 300) store.sectors = m; }
} catch { /* keep previous map */ }
writeFileSync(H, gzipSync(JSON.stringify(store)));
const latest = keep.at(-1), snap = writeSnapshot(store, latest);
mkdirSync('state', { recursive: true }); writeFileSync('state/ingest.json', JSON.stringify({ at: new Date().toISOString(), sessions: keep.length, latest, fetched: ok, failed: fail, pendingRecent: pending, copiesRemoved: copies.length, symbols: snap, sectors: Object.keys(store.sectors ?? {}).length }));
console.log(`history: ${keep.length} sessions (latest ${latest}) | snapshot: ${snap} symbols | fetched ${ok}, failed ${fail}, not yet published ${pending}`);
