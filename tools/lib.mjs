import { adjustSplits, isFund, stitchRenames } from '../engine/corpactions.js';
// Day-keyed history store <-> per-symbol bars. Store: { v:1, days: { 'YYYY-MM-DD': [[sym,o,h,l,c,v,turnover,deliv], ...] } }
export function storeToStocks(store, { tail } = {}) {
  const dates = Object.keys(store.days).sort(), by = new Map();
  const sec = store.sectors ?? {};
  for (const d of dates) { const t = Date.parse(d + 'T00:00:00Z'); for (const [sym, o, h, l, c, v, turn, dl] of store.days[d]) { let e = by.get(sym); if (!e) by.set(sym, e = { symbol: sym, name: sym, sector: sec[sym] ?? 'NA', daily: [] }); e.daily.push({ t, o, h, l, c, v }); e.turnover = turn; e.delivPct = dl == null ? undefined : dl; } }
  // Drop symbols that stopped trading (delisted / suspended): last bar more than 7 days before the newest session.
  const newest = dates.length ? Date.parse(dates.at(-1) + 'T00:00:00Z') : 0;
  const st = stitchRenames([...by.values()], dates.map(d => Date.parse(d + 'T00:00:00Z'))).stocks;
  return st.filter(s => !isFund(s.symbol) && s.daily.length >= 60 && newest - s.daily.at(-1).t <= 7 * 864e5).map(s => { adjustSplits(s.daily); for (const b of s.daily) for (const k of ['o', 'h', 'l', 'c']) b[k] = +b[k].toFixed(4); return tail ? { ...s, daily: s.daily.slice(-tail) } : s; });
}
export const rowOf = x => [x.symbol, x.o, x.h, x.l, x.c, x.v, x.turnover, Number.isFinite(x.deliv) ? x.deliv : null];
// Full-history variant for validation: keeps delisted/suspended symbols (no staleness filter), attaches per-bar delivery % as b.d (null allowed)
// and sector from store.sectors (null when unknown).
export function storeToStocksFull(store) {
  const dates = Object.keys(store.days).sort(), by = new Map(), sec = store.sectors ?? {};
  for (const d of dates) { const t = Date.parse(d + 'T00:00:00Z'); for (const row of store.days[d]) { const sym = row[0]; let e = by.get(sym); if (!e) by.set(sym, e = { symbol: sym, name: sym, sector: sec[sym] ?? null, daily: [] }); e.daily.push({ t, o: row[1], h: row[2], l: row[3], c: row[4], v: row[5], d: row[7] ?? null }); } }
  const st = stitchRenames([...by.values()], dates.map(d => Date.parse(d + 'T00:00:00Z'))), out = st.stocks.filter(s => s.daily.length >= 60);
  for (const s of out) s.splits = adjustSplits(s.daily); // prices are adjusted from here on
  out.renames = st.pairs; return out;
}
