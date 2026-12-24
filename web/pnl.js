// P/L maths shared by the History and P/L tabs. Quantity = floor(amount per trade / buy); closed trades are net of estimated charges.
import { COST } from '../engine/risk.js';
export const CLOSED = new Set(['WON', 'LOST', 'EXPIRED', 'TRAIL']);
export const qtyFor = (buy, amt, lot) => (lot ? Math.max(1, Math.floor(amt / (buy * lot))) * lot : Math.max(1, Math.floor(amt / buy))); // options trade in whole lots
// Whole shares for one portfolio stock: the nearest number, not always rounded down (that left about 14% of a Rs 1.5 lakh portfolio idle). One share if it costs up to 1.5 times the stock's part, none beyond that.
// Depends only on this stock, so counts never change when another stock is sold.
export const sharesFor = (amt, price) => (!(price > 0) || price > 1.5 * amt ? 0 : Math.max(1, Math.round(amt / price)));
export function tradePnl(t, amt) {
  const q = qtyFor(t.buy, amt, t.lot);
  if (CLOSED.has(t.status) && t.exit != null) return { q, pnl: q * (t.exit - t.buy) - q * t.buy * (COST[t.kind] ?? 0), pct: (t.exit - t.buy) / t.buy, open: false };
  if (t.status === 'OPEN' && t.waiting) return null; // limit order not filled yet
  if (t.status === 'OPEN' && t.ltp != null) return { q, pnl: q * (t.ltp - t.buy), pct: (t.ltp - t.buy) / t.buy, open: true };
  return null;
}
export function summarize(history, open, amt, kinds = null) { // kinds: only count these trade types
  if (kinds) { history = history.filter(t => kinds.includes(t.kind)); open = open.filter(t => kinds.includes(t.kind)); }
  const closed = history.filter(t => CLOSED.has(t.status) && t.exit != null).map(t => ({ t, ...tradePnl(t, amt) }));
  const live = open.map(t => ({ t, r: tradePnl({ ...t, status: 'OPEN' }, amt) })).filter(x => x.r);
  const by = k => { const c = closed.filter(x => x.t.kind === k); return { n: c.length, pnl: c.reduce((a, x) => a + x.pnl, 0), wins: c.filter(x => x.pnl > 0).length }; };
  const days = new Map(); for (const x of closed) { const d = x.t.day; const e = days.get(d) ?? { day: d, n: 0, pnl: 0 }; e.n++; e.pnl += x.pnl; days.set(d, e); }
  return { realised: closed.reduce((a, x) => a + x.pnl, 0), unrealised: live.reduce((a, x) => a + x.r.pnl, 0), n: closed.length, wins: closed.filter(x => x.pnl > 0).length,
    best: closed.length ? Math.max(...closed.map(x => x.pnl)) : 0, worst: closed.length ? Math.min(...closed.map(x => x.pnl)) : 0,
    intraday: by('INTRADAY'), swing: by('SWING'), fno: by('FNO'), dip: by('DIP'), days: [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)), openCount: live.length };
}
