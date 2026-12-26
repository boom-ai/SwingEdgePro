import { existsSync, readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { adjustSplits, isFund, stitchRenames, joinRenames, actionMap } from '../engine/corpactions.js';
// NSE reference data (tools/refdata.mjs): official actions, renames and ETF list. Optional: without it the price-based repair is used alone.
export const loadRef = (p = 'data/ref.json.gz') => { try { return existsSync(p) ? JSON.parse(gunzipSync(readFileSync(p))) : null; } catch { return null; } };
// Removes days that are a copy of the session before (same prices and volumes for most shares): holidays saved by mistake. Returns the removed dates.
export function dropCopies(store) {
  const gone = []; let prev = null; for (const d of Object.keys(store.days).sort()) { const rows = store.days[d]; if (prev) { let n = 0, same = 0; for (const r of rows) { const q = prev.get(r[0]); if (!q) continue; n++; if (q[1] === r[1] && q[2] === r[2] && q[3] === r[3] && q[4] === r[4] && q[5] === r[5]) same++; } if (n > 20 && same / n > 0.5) { delete store.days[d]; gone.push(d); continue; } } prev = new Map(rows.map(r => [r[0], r])); } return gone;
}
function repair(list, dates, ref) { // renames (official first, then price-matched), fund filter, corporate actions
  const j = ref?.renames?.length ? joinRenames(list, ref.renames) : { stocks: list, pairs: [] }, s = stitchRenames(j.stocks, dates.map(d => Date.parse(d + 'T00:00:00Z'))), etf = new Set(ref?.etf ?? []), acts = ref?.ca?.length ? actionMap(ref.ca) : null;
  const out = s.stocks.filter(x => !etf.has(x.symbol) && !isFund(x.symbol)); for (const x of out) x.splits = adjustSplits(x.daily, acts ? acts.get(x.symbol) ?? [] : null); return { stocks: out, pairs: [...j.pairs, ...s.pairs] };
}
// Day-keyed history store <-> per-symbol bars. Store: { v:1, days: { 'YYYY-MM-DD': [[sym,o,h,l,c,v,turnover,deliv], ...] } }
export function storeToStocks(store, { tail, ref = null } = {}) {
  dropCopies(store);
  const dates = Object.keys(store.days).sort(), by = new Map();
  const sec = store.sectors ?? {};
  for (const d of dates) { const t = Date.parse(d + 'T00:00:00Z'); for (const [sym, o, h, l, c, v, turn, dl] of store.days[d]) { let e = by.get(sym); if (!e) by.set(sym, e = { symbol: sym, name: sym, sector: sec[sym] ?? 'NA', daily: [] }); e.daily.push({ t, o, h, l, c, v }); e.turnover = turn; e.delivPct = dl == null ? undefined : dl; } }
  // Drop symbols that stopped trading (delisted / suspended): last bar more than 7 days before the newest session.
  const newest = dates.length ? Date.parse(dates.at(-1) + 'T00:00:00Z') : 0;
  return repair([...by.values()], dates, ref).stocks.filter(s => s.daily.length >= 60 && newest - s.daily.at(-1).t <= 7 * 864e5).map(({ splits, ...s }) => { for (const b of s.daily) for (const k of ['o', 'h', 'l', 'c']) b[k] = +b[k].toFixed(4); return tail ? { ...s, daily: s.daily.slice(-tail) } : s; });
}
export const rowOf = x => [x.symbol, x.o, x.h, x.l, x.c, x.v, x.turnover, Number.isFinite(x.deliv) ? x.deliv : null];
// Full-history variant for validation: keeps delisted/suspended symbols (no staleness filter), attaches per-bar delivery % as b.d (null allowed)
// and sector from store.sectors (null when unknown).
export function storeToStocksFull(store, ref = null) {
  dropCopies(store);
  const dates = Object.keys(store.days).sort(), by = new Map(), sec = store.sectors ?? {};
  for (const d of dates) { const t = Date.parse(d + 'T00:00:00Z'); for (const row of store.days[d]) { const sym = row[0]; let e = by.get(sym); if (!e) by.set(sym, e = { symbol: sym, name: sym, sector: sec[sym] ?? null, daily: [] }); e.daily.push({ t, o: row[1], h: row[2], l: row[3], c: row[4], v: row[5], d: row[7] ?? null, rc: row[4] }); } }
  const r = repair([...by.values()], dates, ref), out = r.stocks.filter(s => s.daily.length >= 60); out.renames = r.pairs; return out; // prices are adjusted from here on
}
