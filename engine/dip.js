// "Big-drop days": the one same-day buying rule that held up in testing (tools/intratest*.mjs, tools/dipplan.mjs). Used by the app at the open and by the nightly paper record, so both follow the same code.
// If the 200 most traded stocks open 1%+ down on average, buy up to 5 of them that opened 3%+ down (biggest drops first): limit order at the opening price, sell by 3 pm.
export const DIP = { uni: 200, minPrice: 50, market: -0.01, stock: -0.03, n: 5, stopAtr: 2, cost: 0.0015 };
export const atr14 = (b, end = b.length) => { if (end < 15) return NaN; let s = 0; for (let i = end - 14; i < end; i++) s += Math.max(b[i].h, b[i - 1].c) - Math.min(b[i].l, b[i - 1].c); return s / 14; };
export const turnover20 = (b, end = b.length) => { let s = 0; for (let i = Math.max(0, end - 20); i < end; i++) s += b[i].c * b[i].v; return s / 20; };
export const dipUniverse = rows => rows.filter(r => r.pc >= DIP.minPrice && r.atr > 0).sort((a, b) => b.to - a.to).slice(0, DIP.uni); // rows: {symbol, pc, to, atr}
export function dipPicks(rows) { // rows of the universe with the day's opening price o
  const m = rows.reduce((s, r) => s + r.o / r.pc - 1, 0) / (rows.length || 1), act = m <= DIP.market;
  return { market: m, act, picks: act ? rows.filter(r => r.o / r.pc - 1 <= DIP.stock).sort((a, b) => a.o / a.pc - b.o / b.pc).slice(0, DIP.n) : [] };
}
// Opened at its lower limit (5, 10 or 20%) and has not moved: no buyers, so a purchase could not be sold by 3 pm. The test never counted these either: it needs a trade below the opening price.
export const stuckLow = (q, pc) => q.h === q.l && q.c === q.o && [0.05, 0.1, 0.2].some(b => Math.abs(1 - q.o / pc - b) < 0.0015);
// Which previous close to trust. The quote's own "close" catches splits, ex-dates and out-of-date nightly data; a stock where the two disagree is left out.
// If the quote's close just repeats the last price, it is not a previous close and is ignored.
export function trustedRows(uni, quotes) {
  const all = uni.map(u => ({ ...u, q: quotes.get(u.symbol) })).filter(r => r.q?.o > 0), has = all.filter(r => r.q.pc > 0), same = has.filter(r => Math.abs(r.q.pc / r.q.c - 1) < 1e-6).length;
  const usePc = has.length > all.length / 2 && same < has.length / 2;
  const fresh = r => !(r.last && Math.abs(r.q.o / r.last.o - 1) < 5e-4 && Math.abs(r.q.h / r.last.h - 1) < 5e-4 && Math.abs(r.q.l / r.last.l - 1) < 5e-4); // still yesterday's bar: this stock has not opened yet
  return { usePc, rows: all.filter(r => fresh(r) && Math.abs(r.q.o / r.pc - 1) < 0.25 && (!usePc || (r.q.pc > 0 && Math.abs(r.q.pc / r.pc - 1) < 0.005))).map(r => ({ ...r, o: r.q.o })) };
}
// Result of one paper trade from a daily bar. Not filled unless the price later traded BELOW the limit. A close locked at the lower limit is sold at the next open.
export function dipOutcome(b, next, pc, atr, { stopAtr = DIP.stopAtr, cost = DIP.cost } = {}) {
  if (!(b.l < b.o)) return null; const sd = stopAtr * atr;
  if (stopAtr && b.l <= b.o - sd) return -sd / b.o - cost - 0.001; // stop order: 0.1% extra slippage
  if (b.c === b.l && b.c / pc - 1 <= -0.048) return (next ? next.o : b.c * 0.95) / b.o - 1 - cost;
  return b.c / b.o - 1 - cost;
}
