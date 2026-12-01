// Builds data/snapshot.json from NSE's public daily archive (sec_bhavdata_full). Run after market close (see .github/workflows/data.yml).
// NOTE: written from the documented file format and unit-tested on a sample only; NSE blocks some cloud IPs, so first live run needs checking.
import { parseBhav } from '../engine/bhav.js'; import { writeFileSync, mkdirSync } from 'node:fs';
const DAYS = +process.env.DAYS || 130, out = new Map(); let got = 0;
const fmt = d => `${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCMonth() + 1).padStart(2, '0')}${d.getUTCFullYear()}`;
for (let i = 0, d = new Date(); got < DAYS && i < DAYS * 2; i++, d = new Date(d.getTime() - 864e5)) {
  if ([0, 6].includes(d.getUTCDay())) continue;
  const r = await fetch(`https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${fmt(d)}.csv`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
  if (!r?.ok) continue; got++;
  for (const x of parseBhav(await r.text())) { const e = out.get(x.symbol) ?? { symbol: x.symbol, name: x.symbol, sector: 'NA', daily: [] }; e.daily.unshift({ t: d.getTime(), o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }); e.turnover = e.turnover ?? x.turnover; e.delivPct = e.delivPct ?? (Number.isFinite(x.deliv) ? x.deliv : undefined); out.set(x.symbol, e); }
}
const stocks = [...out.values()].filter(s => s.daily.length >= 60);
if (!stocks.length) { console.error('no data fetched'); process.exit(1); }
mkdirSync('data', { recursive: true }); writeFileSync('data/snapshot.json', JSON.stringify({ asOf: Date.now(), stocks }));
console.log(`snapshot: ${stocks.length} symbols, ${got} sessions`);
