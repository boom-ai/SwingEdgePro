// Overnight holding (tools/nighttest*.mjs). Shares rise on average between the close and the next open and slip during the day. Someone who already owns a share sells it in the opening auction and buys the same number back at the close.
// Both orders cancel out within the day, so nothing is delivered and only intraday charges apply. The list is reviewed about once a month, like the held portfolio.
import { roundTripCost } from './backtest.js';
import { ROT } from './rotation.js';
export const NIGHT = { ...ROT, daily: 0.0006 }; // 0.035% charges + slippage per share per day
const z = a => { const m = a.reduce((x, y) => x + y, 0) / (a.length || 1), s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length || 1)) || 1; return a.map(x => Math.max(-3, Math.min(3, (x - m) / s))); };
export const nightAvg = (b, p) => { let q = 0; for (let i = p - 251; i <= p; i++) q += Math.log(b[i].o / b[i - 1].c); return q / 252; }; // average move from close to next open over a year
export function nightScore(S, R) { const A = z(R.map(r => r.score)), B = z(R.map(r => nightAvg(S[r.k].bars, r.p))); return R.map((r, i) => ({ ...r, trend: A[i], night: B[i], score: A[i] + B[i] })).sort((x, y) => y.score - x.score); }
export const lockDown = (B, p) => B[p].h === B[p].l && B[p].c < B[p - 1].c, shutUp = (B, p) => B[p].c === B[p].h && B[p].c / B[p - 1].c - 1 > 0.045;
// Daily returns of the stock part. gate(bars, p) gives the price the morning order was sold at, or null when it was not sold that day.
export function runNight(S, { a, b, N, pick, daily = NIGHT.daily, cfg = NIGHT, gate = null, mult = 1, log = null, trace = null }) { let cash = 1, hold = new Map(), pend = null, E0 = 1; const x = new Float64Array(N), px = (k, d) => { const p = S[k].at[d]; return p > 0 ? p : -1; };
  for (let d = a; d <= b; d++) { const day = trace ? { d, sold: [], out: [], in: [] } : null;
    for (const [k, h] of [...hold]) { const p = px(k, d), B = S[k].bars; if (p < 0) { if (d - h.seen > 20) { cash += h.q * h.last * 0.8; hold.delete(k); } continue; } const c = roundTripCost(h.to, mult) / 2;
      if ((pend && !pend.keep.has(k)) || h.exit) { h.exit = true; if (!h.q) hold.delete(k); else if (!lockDown(B, p)) { cash += h.q * B[p].o * (1 - c); hold.delete(k); day?.out.push({ k, at: B[p].o, cost: h.cost }); } else { h.last = B[p].c; h.seen = d; } continue; }
      h.seen = d; if (h.back) { if (!shutUp(B, p)) { cash -= h.back * B[p].c * (1 + c); h.q = h.back; h.back = 0; } h.last = B[p].c; continue; }
      if (log) log.all++; const at = lockDown(B, p) ? null : gate ? gate(B, p) : B[p].o; if (at == null) { h.last = B[p].c; continue; }
      if (log) log.sold++; if (shutUp(B, p)) { cash += h.q * at * (1 - c); h.back = h.q; h.q = 0; h.last = B[p].c; continue; } // cannot be bought back today
      cash += h.q * (at - B[p].c) - h.q * at * daily; day?.sold.push({ k, at, back: B[p].c, prev: h.last }); h.last = B[p].c; }
    if (pend) { let E = cash; for (const h of hold.values()) E += (h.q || h.back) * h.last; let left = Math.max(0, cfg.n - hold.size); for (const r of pend.buy) { if (!left) break; if (hold.has(r.k)) continue; const p = px(r.k, d); if (p < 0 || shutUp(S[r.k].bars, p)) continue; const c = roundTripCost(r.to, mult) / 2, P = S[r.k].bars[p].c, amt = Math.min(E / cfg.n, Math.max(0, cash) / left); if (amt < E / cfg.n / 4) break; cash -= amt; hold.set(r.k, { q: amt * (1 - c) / P, last: P, cost: P, since: d, to: r.to, seen: d }); left--; day?.in.push({ k: r.k, at: P }); } pend = null; }
    let E = cash; for (const h of hold.values()) E += h.q * h.last; x[d] = E / E0 - 1; E0 = E; if (day) trace.push(day);
    if ((d - a) % cfg.every === 0 && (trace || d < b)) { const R = pick(S, d), ok = new Set(R.slice(0, cfg.n * cfg.keep).map(r => r.k)); pend = { keep: new Set([...hold.keys()].filter(k => ok.has(k))), buy: R.slice(0, cfg.n * cfg.keep) }; } }
  x.state = { hold, pend, cash }; return x; }
