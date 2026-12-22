// Writes the app's snapshot (last 260 repaired sessions per stock). Run by ingest, and again after refdata so official corporate actions are applied the same night.
import { readFileSync, writeFileSync } from 'node:fs'; import { gzipSync, gunzipSync } from 'node:zlib'; import { pathToFileURL } from 'node:url'; import { storeToStocks, loadRef } from './lib.mjs';
export function writeSnapshot(store, latest = Object.keys(store.days).sort().at(-1)) {
  const snap = storeToStocks(store, { tail: 260, ref: loadRef() }), asOf = Date.now(), body = JSON.stringify({ asOf, latest, stocks: snap });
  writeFileSync('data/snapshot.json', body); writeFileSync('data/snapshot.json.gz', gzipSync(body, { level: 9 })); writeFileSync('data/meta.json', JSON.stringify({ asOf, latest, symbols: snap.length })); return snap.length; // meta.json: tiny file the app checks before downloading the big one
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log('snapshot', writeSnapshot(JSON.parse(gunzipSync(readFileSync('data/history.json.gz')))), 'stocks');
