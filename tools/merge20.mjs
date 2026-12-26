// Joins the 2004-2009 and 2010-2021 archives into one file for the 20-year tests. Never published.
import { readFileSync, writeFileSync } from 'node:fs'; import { gzipSync, gunzipSync } from 'node:zlib';
const rd = p => JSON.parse(gunzipSync(readFileSync(p))), a = rd('data/old04.json.gz'), b = rd('data/long.json.gz'), ra = rd('data/old04ref.json.gz'), rb = rd('data/longref.json.gz'), seen = new Set(rb.ca.map(x => x.join('|')));
writeFileSync('data/all20.json.gz', gzipSync(JSON.stringify({ ...b, days: { ...a.days, ...b.days } }), { level: 1 })); writeFileSync('data/all20ref.json.gz', gzipSync(JSON.stringify({ ...rb, index: { ...ra.index, ...rb.index }, ca: [...ra.ca.filter(x => !seen.has(x.join('|'))), ...rb.ca] })));
