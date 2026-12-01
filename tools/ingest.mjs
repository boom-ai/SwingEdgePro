// Incremental NSE history: fetches only missing sessions into data/history.json.gz, then writes data/snapshot.json (last 260 bars).
// Written from the documented sec_bhavdata_full format; NOT yet run against live NSE (blocked from the authoring sandbox).
import { parseBhav } from '../engine/bhav.js'; import { storeToStocks, rowOf } from './lib.mjs';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'; import { gzipSync, gunzipSync } from 'node:zlib';
const DAYS = +process.env.DAYS || 1250, H = 'data/history.json.gz', iso = d => d.toISOString().slice(0, 10), fmt = d => iso(d).split('-').reverse().join('');
mkdirSync('data', { recursive: true });
const store = existsSync(H) ? JSON.parse(gunzipSync(readFileSync(H))) : { v: 1, days: {}, none: [] }; store.none ??= [];
const todo = []; for (let i = 0, d = new Date(); i < DAYS * 1.5 && todo.length + Object.keys(store.days).length < DAYS + 40; i++, d = new Date(d.getTime() - 864e5)) { const k = iso(d); if ([0, 6].includes(d.getUTCDay()) || store.days[k] || store.none.includes(k)) continue; todo.push(new Date(d)); }
let ok = 0, fail = 0;
for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(async d => {
  const k = iso(d), r = await fetch(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${fmt(d)}.csv`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
  if (r?.status === 404) { store.none.push(k); return; } if (!r?.ok) { fail++; return; }
  store.days[k] = parseBhav(await r.text()).map(rowOf); ok++;
}));
const keep = Object.keys(store.days).sort().slice(-DAYS - 40); store.days = Object.fromEntries(keep.map(k => [k, store.days[k]]));
if (keep.length < 80) { console.error(`only ${keep.length} sessions available (fetched ${ok}, failed ${fail}); aborting`); process.exit(1); }
writeFileSync(H, gzipSync(JSON.stringify(store)));
const snap = storeToStocks(store, { tail: 260 }); writeFileSync('data/snapshot.json', JSON.stringify({ asOf: Date.now(), stocks: snap }));
console.log(`history: ${keep.length} sessions | snapshot: ${snap.length} symbols | fetched ${ok}, failed ${fail}`);
