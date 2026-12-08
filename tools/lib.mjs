// Day-keyed history store <-> per-symbol bars. Store: { v:1, days: { 'YYYY-MM-DD': [[sym,o,h,l,c,v,turnover,deliv], ...] } }
export function storeToStocks(store, { tail } = {}) {
  const dates = Object.keys(store.days).sort(), by = new Map();
  const sec = store.sectors ?? {};
  for (const d of dates) { const t = Date.parse(d + 'T00:00:00Z'); for (const [sym, o, h, l, c, v, turn, dl] of store.days[d]) { let e = by.get(sym); if (!e) by.set(sym, e = { symbol: sym, name: sym, sector: sec[sym] ?? 'NA', daily: [] }); e.daily.push({ t, o, h, l, c, v }); e.turnover = turn; e.delivPct = dl == null ? undefined : dl; } }
  // Drop symbols that stopped trading (delisted / suspended): last bar more than 7 days before the newest session.
  const newest = dates.length ? Date.parse(dates.at(-1) + 'T00:00:00Z') : 0;
  return [...by.values()].filter(s => s.daily.length >= 60 && newest - s.daily.at(-1).t <= 7 * 864e5).map(s => tail ? { ...s, daily: s.daily.slice(-tail) } : s);
}
export const rowOf = x => [x.symbol, x.o, x.h, x.l, x.c, x.v, x.turnover, Number.isFinite(x.deliv) ? x.deliv : null];
