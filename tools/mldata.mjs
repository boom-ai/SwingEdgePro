// Loads the app's price history (and, for the long tests, the 2010-2021 archive in front of it) in one piece: adjusted bars per stock, the Nifty 500, and a few ETFs.
import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { storeToStocksFull, dropCopies } from './lib.mjs'; import { prepare } from '../engine/backtest.js'; import { indexDates } from '../engine/rotation.js'; import { adjustSplits } from '../engine/corpactions.js';
export const ETFS = { nifty: ['NIFTYBEES'], gold: ['GOLDBEES'], nasdaq: ['MON100', 'N100'], silver: ['SILVERBEES'] };
export function loadAll(H = 'data/history.json.gz', RF = 'data/ref.json.gz', H0 = null, RF0 = null) {
  const rd = p => JSON.parse(gunzipSync(readFileSync(p))), iso = t => new Date(t).toISOString().slice(0, 10), store = rd(H), ref = rd(RF);
  if (H0) { const a = rd(H0), r = rd(RF0); store.days = { ...a.days, ...store.days }; ref.index = { ...r.index, ...ref.index }; const seen = new Set(ref.ca.map(x => x.join('|'))); ref.ca = [...r.ca.filter(x => !seen.has(x.join('|'))), ...ref.ca]; }
  const copies = dropCopies(store); console.log('copied holidays removed:', copies.length, copies.filter(d => d < '2021-12-24').length, 'of them before 24 Dec 2021'); // see dropCopies
  const etf = {}; for (const [n, syms] of Object.entries(ETFS)) { const b = []; for (const d of Object.keys(store.days).sort()) { const r = store.days[d].find(x => syms.includes(x[0])); if (r) b.push({ t: Date.parse(d + 'T00:00:00Z'), o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }); } if (b.length) adjustSplits(b); etf[n] = b; }
  const D = prepare(storeToStocksFull(store, ref)), { S, N, dates } = D; indexDates(S, N); store.days = null; const day = dates.map(iso);
  const fill = f => { let l = NaN; return dates.map((t, i) => { const v = f(t, i); if (v > 0) l = v; return l; }); }, rets = s => Float64Array.from(s, (v, i) => (i && s[i - 1] > 0 && v > 0 ? v / s[i - 1] - 1 : 0));
  const ix = fill((t, i) => ref.index?.[day[i]]?.['Nifty 500']?.[3]), series = {}; for (const [n, b] of Object.entries(etf)) { const m = new Map(b.map(x => [x.t, x.c])), v = new Map(b.map(x => [x.t, x.c * x.v])); series[n] = { px: fill(t => m.get(t)), first: b.length ? day.findIndex(x => x >= iso(b[0].t)) : N, tv: dates.map(t => v.get(t) ?? 0) }; series[n].r = rets(series[n].px); }
  { const nb = series.nifty; const f = ix.findIndex(v => v > 0); if (nb && f > 0) for (let i = f - 1; i >= nb.first; i--) ix[i] = ix[i + 1] / (1 + nb.r[i + 1]); } // before the index files begin (Feb 2012): the Nifty ETF
  return { S, N, dates, day, ix, mr: rets(ix), etf: series, D, ref };
}
