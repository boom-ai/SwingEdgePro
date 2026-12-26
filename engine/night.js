// Overnight holding (tools/nighttest*.mjs). Shares rise on average between the close and the next open and slip during the day. Someone who already owns a share sells it in the opening auction and buys the same number back at the close.
// Both orders cancel out within the day, so nothing is delivered and only intraday charges apply. The list is reviewed about once a month, like the held portfolio.
import { roundTripCost } from './backtest.js';
import { ROT } from './rotation.js';
export const NIGHT = { ...ROT, n: 10, invest: 0.8, resize: false, daily: 0.0006 }; // 20% cash: mStock says only 80% of a sale can be spent the same day, and a sold share can be dearer by the close // 0.035% charges + slippage per share per day
const z = a => { const m = a.reduce((x, y) => x + y, 0) / (a.length || 1), s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length || 1)) || 1; return a.map(x => Math.max(-3, Math.min(3, (x - m) / s))); };
export const nightAvg = (b, p) => { let q = 0; for (let i = p - 251; i <= p; i++) q += Math.log(b[i].o / b[i - 1].c); return q / 252; }; // average move from close to next open over a year
export function nightScore(S, R) { const A = z(R.map(r => r.score)), B = z(R.map(r => nightAvg(S[r.k].bars, r.p))); return R.map((r, i) => ({ ...r, trend: A[i], night: B[i], score: A[i] + B[i] })).sort((x, y) => y.score - x.score); }
export const lockDown = (B, p) => B[p].h === B[p].l && B[p].c < B[p - 1].c, shutUp = (B, p) => B[p].c === B[p].h && B[p].c / B[p - 1].c - 1 > 0.045;
// Daily returns of the stock part. gate(bars, p) gives the price the morning order was sold at, or null when it was not sold that day.
export const UP = (B, p) => (B[p].o >= B[p - 1].c ? B[p].o : null); // the morning rule: a limit sell at yesterday's close fills in the opening auction only when the share opens at or above it
export function runNight(S, { a, b, N, pick, daily = NIGHT.daily, cfg = NIGHT, gate = UP, mult = 1, log = null, trace = null }) { let cash = 1, hold = new Map(), pend = null, E0 = 1; const x = new Float64Array(N), px = (k, d) => { const p = S[k].at[d]; return p > 0 ? p : -1; };
  for (let d = a; d <= b; d++) { const day = trace ? { d, sold: [], out: [], in: [], size: [] } : null;
    for (const [k, h] of [...hold]) { const p = px(k, d), B = S[k].bars; if (p < 0) { if (d - h.seen > 20) { cash += h.q * h.last * 0.8; hold.delete(k); } continue; } const c = roundTripCost(h.to, mult) / 2;
      if ((pend && !pend.keep.has(k)) || h.exit) { h.exit = true; if (!h.q) hold.delete(k); else if (!lockDown(B, p)) { cash += h.q * B[p].o * (1 - c); hold.delete(k); day?.out.push({ k, at: B[p].o, cost: h.cost }); } else { h.last = B[p].c; h.seen = d; } continue; }
      h.seen = d; if (h.back) { if (!shutUp(B, p)) { cash -= h.back * B[p].c * (1 + c); h.q = h.back; h.back = 0; h.since = d; } h.last = B[p].c; continue; }
      if (d - h.since < 2) { h.last = B[p].c; continue; } // bought yesterday: not in the demat account yet, and the money from selling it could not be used to buy it back the same day
      if (log) log.all = (log.all ?? 0) + 1; const at = lockDown(B, p) ? null : gate ? gate(B, p, d) : B[p].o; if (at == null) { h.last = B[p].c; continue; }
      if (log) log.sold = (log.sold ?? 0) + 1; if (shutUp(B, p)) { cash += h.q * at * (1 - c); h.back = h.q; h.q = 0; h.last = B[p].c; continue; } // cannot be bought back today
      cash += h.q * (at - B[p].c) - h.q * at * daily; day?.sold.push({ k, at, back: B[p].c, prev: h.last }); h.last = B[p].c; }
    if (pend) { let E = cash; for (const h of hold.values()) E += h.q * h.last; /* a sold share still to be bought back is already in cash */ const inv = cfg.invest ?? 1, aim = inv * E / cfg.n;
      if (cfg.resize) for (const [k, h] of hold) { const p = px(k, d), B = S[k].bars; if (p < 0 || !h.q || h.exit || shutUp(B, p)) continue; const c = roundTripCost(h.to, mult) / 2, P = B[p].c, now = h.q * P, diff = aim - now; if (Math.abs(diff) < 0.15 * aim) continue; const amt = diff > 0 ? Math.min(diff, Math.max(0, cash)) : diff, q = amt / P; cash -= amt + Math.abs(amt) * c; h.q += q; day?.size.push({ k, at: P, by: q }); } // back to equal parts once a month
      let left = Math.max(0, cfg.n - hold.size); for (const r of pend.buy) { if (!left) break; if (hold.has(r.k)) continue; const p = px(r.k, d); if (p < 0 || shutUp(S[r.k].bars, p)) continue; const c = roundTripCost(r.to, mult) / 2, P = S[r.k].bars[p].c, amt = Math.min(aim, Math.max(0, cash) / left); if (amt < aim / 4) break; cash -= amt; hold.set(r.k, { q: amt * (1 - c) / P, last: P, cost: P, w: amt, since: d, first: d, to: r.to, seen: d }); left--; day?.in.push({ k: r.k, at: P }); } pend = null; }
    let E = cash; for (const h of hold.values()) E += h.q * h.last; x[d] = E / E0 - 1; E0 = E; if (day) day.held = [...hold.values()].filter(h => h.since < d).length; if (log && d > a + 1) { log.exp = (log.exp ?? 0) + (E - cash) / E; log.days = (log.days ?? 0) + 1; } if (day) trace.push(day);
    if ((d - a) % cfg.every === 0 && (trace || d < b)) { const R = pick(S, d), ok = new Set(R.slice(0, cfg.n * cfg.keep).map(r => r.k)); pend = { keep: new Set([...hold.keys()].filter(k => ok.has(k))), buy: R.filter(r => !r.no).slice(0, cfg.n * cfg.keep) }; } }
  x.state = { hold, pend, cash }; return x; }

// Trade-for-trade shares must be delivered on every order, so a same-day sale and purchase would not cancel out. In the daily data they show 100% delivery.
export const netted = r => r.d == null || r.d < 99.5;
export const nightList = (S, R) => nightScore(S, R).map(r => (r.no || netted(S[r.k].bars[r.p]) ? r : { ...r, no: true })); // no: may be kept, never bought
// What the app needs for the next trading day, plus the paper record. x: result of runNight with a trace; a: day the first list was made; b: last day with data.
export function nightPlan(S, x, trace, { a, b, day, mr, pick, cfg = NIGHT, keepDays = 40 }) {
  const { hold, pend } = x.state, R = pick(S, b), rank = new Map(R.map((r, i) => [r.k, i + 1])), eq = (() => { let e = 1; for (let d = a + 1; d <= b; d++) e *= 1 + x[d]; return e; })(), r5 = v => +v.toFixed(5), sym = k => S[k].symbol, bar = k => S[k].bars[S[k].at[b] >= 0 ? S[k].at[b] : S[k].bars.length - 1];
  const H = [...hold].map(([k, h]) => { const z = bar(k); return { symbol: sym(k), since: day[h.first], entry: h.cost, last: z.c, bar: [z.o, z.h, z.l], w: r5(h.w), rank: rank.get(k) ?? null, ...(b - h.since < 1 ? { fresh: true } : {}), ...(h.back ? { back: true } : {}) }; }), out = pend ? [...hold.keys()].filter(k => !pend.keep.has(k)).map(sym) : [], free = cfg.n - (hold.size - out.length);
  const add = pend ? pend.buy.filter(r => !hold.has(r.k)).slice(0, free).map(r => ({ symbol: sym(r.k), last: bar(r.k).c, rank: rank.get(r.k), w: r5(cfg.invest * eq / cfg.n) })) : [];
  const days = trace.filter(t => t.d > a && (t.sold.length || t.in.length || t.out.length || x[t.d])).map(t => ({ day: day[t.d], ret: r5(x[t.d]), sold: t.sold.length, held: t.held, list: t.sold.map(q => [sym(q.k), q.at, q.back]), in: t.in.map(q => sym(q.k)), out: t.out.map(q => sym(q.k)) }));
  let ix = 1; const f = trace.find(t => t.in.length)?.d ?? b; for (let d = f + 1; d <= b; d++) ix *= 1 + (mr[d] || 0); const moved = days.filter(v => v.sold || v.held);
  return { v: 1, day: day[b], start: day[a], first: f > a && trace.some(t => t.in.length) ? day[f] : null, n: cfg.n, invest: cfg.invest, waiting: !H.length, hold: H, out, in: add, next: (b - a) % cfg.every === 0 ? 0 : cfg.every - (b - a) % cfg.every, ret: r5(eq - 1), idxRet: r5(ix - 1), good: moved.filter(v => v.ret > 0).length, total: moved.length, days: days.slice(-keepDays).reverse() };
}
