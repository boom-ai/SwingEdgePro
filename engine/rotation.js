// Monthly momentum rotation. Design fixed on 2026-12-22 before the first run, modelled on NSE's own momentum index method:
// universe = 300 most-traded stocks on the date; score = z(6-month return / volatility) + z(12-month return / volatility), both skipping the latest month;
// hold the top 15 equally weighted; every 21 sessions sell only what dropped out of the top 30 and refill. Orders at the next open, costs per side, -20% haircut if a holding stops trading.
import { roundTripCost } from './backtest.js';
export const ROT = { uni: 300, n: 15, every: 21, keep: 2, minPrice: 20 };
const med = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }, z = a => { const m = a.reduce((x, y) => x + y, 0) / a.length, s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) || 1; return a.map(x => Math.max(-3, Math.min(3, (x - m) / s))); };
// Never buy a share that is crashing: 15% or more below its close of a week earlier. It may be kept if already held. A safety rule: kept as long as it costs no more than 1 point a year in either period of tools/nightfinal.mjs, not because it earns more.
export const steady = (b, p) => p < 5 || b[p].c / b[p - 5].c > 0.85;
// S: [{symbol, bars, di}] from prepare(). Returns pos lookup per date.
export function indexDates(S, N) { for (const s of S) { if (s.at) continue; s.at = new Int32Array(N).fill(-1); for (let i = 0; i < s.di.length; i++) s.at[s.di[i]] = i; } return S; }
export function rankMomentum(S, d, cfg = ROT) {
  const c = []; for (let k = 0; k < S.length; k++) { const s = S[k], p = s.at[d]; if (p < 252 || (s.bars[p].rc ?? s.bars[p].c) < cfg.minPrice) continue; /* rc: the price as it traded that day, before later splits */ const t = []; for (let i = p - 62; i <= p; i++) t.push(s.bars[i].c * s.bars[i].v); c.push([k, p, med(t)]); }
  const u = c.sort((a, b) => b[2] - a[2]).slice(0, cfg.uni), f6 = [], f12 = [];
  for (const [k, p] of u) { const b = S[k].bars; let m = 0, q = 0; for (let i = p - 251; i <= p; i++) { const r = Math.log(b[i].c / b[i - 1].c); m += r; q += r * r; } const v = Math.sqrt(Math.max(1e-8, q / 252 - (m / 252) ** 2)) * Math.sqrt(252); f6.push((b[p - 21].c / b[p - 126 - 21 >= 0 ? p - 147 : 0].c - 1) / v); f12.push((b[p - 21].c / b[p - 252].c - 1) / v); }
  if (!u.length) return []; const a = z(f6), e = z(f12); return u.map(([k, p, to], i) => ({ k, p, to, score: a[i] + e[i], ...(steady(S[k].bars, p) ? {} : { no: true }) })).sort((x, y) => y.score - x.score); // no: may be kept, never bought
}
// filter(d) -> false = go to cash at the review. pick: optional override of the ranking (random null). Returns daily equity from a to b and trades.
export function runRotation(S, { a, b, cfg = ROT, filter = null, pick = rankMomentum, mult = 1, buyAt = 'open', stay = null }) {
  let cash = 1, hold = new Map(), pend = null, turn = 0; const eq = [], trades = [], // A one-price day is a circuit lock. Locked UP: no sellers, so it cannot be bought. Locked DOWN: no buyers, so it cannot be sold (but can be bought).
    shutUp = (k, d) => { const p = S[k].at[d], b = S[k].bars; return p > 0 && b[p].c === b[p].h && b[p].c / b[p - 1].c - 1 > 0.045; }, /* closing at the upper limit: no sellers at the close */
    lockUp = (k, d) => { const p = S[k].at[d], b = S[k].bars; return p > 0 && b[p].h === b[p].l && b[p].c > b[p - 1].c; }, lockDown = (k, d) => { const p = S[k].at[d], b = S[k].bars; return p > 0 && b[p].h === b[p].l && b[p].c < b[p - 1].c; }, exits = new Set(), px = (k, d) => { const p = S[k].at[d]; return p >= 0 ? S[k].bars[p] : null; };
  const val = h => h.q * h.last;
  for (let d = a; d <= b; d++) {
    if (pend) { exits.clear(); for (const k of hold.keys()) if (!pend.keep.has(k)) exits.add(k); }
    { for (const k of [...exits]) { const h = hold.get(k), x = px(k, d); if (!h) { exits.delete(k); continue; } if (!x || lockDown(k, d)) continue; /* tried again every day until it can be sold */ const c = roundTripCost(h.to, mult) / 2, v = h.q * x.o * (1 - c); cash += v; turn += v; trades.push({ k, in: h.d, out: d, ret: x.o * (1 - c) / h.cost - 1, w: h.w, gain: v - h.q * h.cost }); hold.delete(k); exits.delete(k); } }
    if (pend) { // next open
      let E = cash; for (const [k, h] of hold) { const x = px(k, d); E += h.q * (x ? (buyAt === 'close' ? x.c : x.o) : h.last); }
      const slots = cfg.n - hold.size; let left = Math.max(0, slots); for (const r of pend.buy) { if (!left || cash <= 0.001 * E) break; if (hold.has(r.k)) continue; const x = px(r.k, d); if (!x || (buyAt === 'close' ? shutUp(r.k, d) : lockUp(r.k, d))) continue; const P = buyAt === 'close' ? x.c : x.o, c = roundTripCost(r.to, mult) / 2, amt = Math.min(E / cfg.n, cash / left), q = amt * (1 - c) / P; cash -= amt; turn += amt; hold.set(r.k, { q, last: P, cost: P / (1 - c), w: amt / E, d, to: r.to, seen: d }); left--; }
      pend = null; }
    for (const [k, h] of [...hold]) { const x = px(k, d); if (x) { h.last = x.c; h.seen = d; } else if (d - h.seen > 20) { cash += h.q * h.last * 0.8; trades.push({ k, in: h.d, out: d, ret: h.last * 0.8 / h.cost - 1, gain: h.q * (h.last * 0.8 - h.cost) }); hold.delete(k); } }
    let E = cash; for (const h of hold.values()) E += val(h); eq.push(E);
    if ((d - a) % cfg.every === 0 && d < b) { if (filter && !filter(d)) pend = { keep: new Set(), buy: [] }; else { const R = pick(S, d, cfg), ok = new Set(R.slice(0, cfg.n * cfg.keep).map(r => r.k)); const keep = new Set([...hold.keys()].filter(k => ok.has(k) || stay?.(hold.get(k), d, R.findIndex(r => r.k === k)))); pend = { keep, buy: R.filter(r => !r.no).slice(0, cfg.n * cfg.keep) }; } }
  }
  return { eq, trades, turn, hold, pend, cash };
}
export function stats(eq) { const y = (eq.length - 1) / 248, r = []; let pk = 0, dd = 0; for (let i = 0; i < eq.length; i++) { pk = Math.max(pk, eq[i]); dd = Math.max(dd, 1 - eq[i] / pk); if (i) r.push(eq[i] / eq[i - 1] - 1); } const m = r.reduce((a, b) => a + b, 0) / r.length, s = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length); return { cagr: (eq.at(-1) / eq[0]) ** (1 / y) - 1, dd, sharpe: m / s * Math.sqrt(248), r }; }
// Two sleeves held at fixed weights, reset every `every` sessions (0.3% cost on what is moved). x, g: daily returns. Returns the mixed daily returns.
export const GOLD = { symbol: 'GOLDBEES', w: 0.3 };
export function mixSleeves(x, g, w = GOLD.w, every = ROT.every, cost = 0.003) {
  let u = 1 - w, v = w; return x.map((r, i) => { const s = u + v; let c = 0; if (i && i % every === 0) { const t = (1 - w) * s; c = cost * Math.abs(t - u); u = t; v = w * s; } u *= 1 + r; v *= 1 + (g[i] || 0); const o = (u + v - c) / s - 1; const k = (u + v - c) / (u + v); u *= k; v *= k; return o; });
}
