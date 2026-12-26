// 20-year test of changes to the DAILY PLAN (engine/night.js: 10 strong shares, sold in the opening auction with a limit at yesterday's close, bought back at the close, list reviewed every 21 sessions, 80% invested, 0.06% per day per share sold).
// Everything in this header was written on 2026-12-26 BEFORE the first run and is not changed after seeing results.
// Usage: node tools/bt_daily.mjs OUT.json HISTORY REF [ALL20 ALL20REF]
//
// VARIANTS (each changes ONE thing in the plan; all can be done by hand with 10 shares and at most 80% invested)
//  V1  Market trend: while the Nifty 500 closed below its 200-day average, hold cash: shares are sold at the open and not bought back until it closes above. Reason: large falls start mostly below that average.
//  V2  Market nerves: while the 20-day volatility of the Nifty 500 is above its 80th percentile of the past year, hold half the shares. Reason: volatility persists, so risk can be cut without forecasting direction.
//  V3  Review every 10 sessions. Reason: strength lists go stale.   V4  Review every 42 sessions. Reason: fewer full-cost trades.
//  V5  Third vote: nearness to the 52-week high (George and Hwang). Reason: known to predict separately from 6 and 12-month return.
//  V6  Overnight average over the last 63 sessions instead of 252. Reason: the overnight habit may move from share to share faster than a yearly average shows.
//  V7  Delivery floor: do not buy a share whose 20-day average delivery share is below the median of the 300. Reason: low delivery = day-trader froth, with worse gaps down.
//  V8  Rupees by inverse 126-day volatility (0.5 to 1.5 times the equal part). Reason: equal rupees let the wildest shares set the worst fall.
//  V9  Own selling rule: in the morning sell only a share for which that sale paid more than its cost on average over its own last 252 sessions; else keep it for the day. Reason: the day slip is not the same in every share.
//  V10 Do not buy the 20% most volatile of the 300 (126-day volatility). Reason: wildest shares lose most in falls.
//  V11 Early exit: a share closing 20% below its highest close since purchase is sold at the next open, its place stays empty until the next review. Reason: 21 sessions is long to wait in a crash.
//  V12 Third vote: own average slip from open to close over 252 sessions (more negative is better). Reason: that slip is what the daily sale earns.
// Not repeated, tested before in nighttest2/3 and nightfinal: 5, 8, 15, 20 shares; selling always, all day, or at +0.5%; 50 to 500 most traded (= liquidity floors: fewer is worse); trend-only or night-only list; vote with own past-year result; monthly resizing; gold; 90 and 100% invested.
// Results days are not in the data, so avoiding them cannot be tested.
//
// ADOPTION MARK, against the present plan, same 7 start days, in BOTH 2011-2021 and 2022-now:
//  A  return: +3 points a year or more, better from 5 of 7 start days or more, worst fall no more than 2 points deeper; or
//  B  calmer: worst fall 4 points or more smaller, return no more than 1 point a year lower. (The same letter must hold in both. Worst fall = average over the start days, as the frame prints.)
//  2005-2010 is sealed and only confirms or rejects: A needs a higher return, better from 4 of 7, and a fall no more than 2 points deeper; B needs a fall no deeper and a return no more than 1 point lower.
//  Winners are also printed at double daily cost (0.12%), and with purchases and final sales at double cost as well. With 12 tries one pass by luck is likely enough in one window; that is why both windows and the sealed one are needed.
// CAUTION for 2005-2010: the opening auction started in October 2010 (all shares: April 2013). Before that the "open" is the first trade, which a waiting limit order would not surely get.
//
// NO LOOK-AHEAD: lists use data up to the close of the review day and are bought at the close of the next session, as runNight does. V1, V2: the state on day d uses the Nifty 500 close of d-1. V9: own record up to d-1. V11: close of d, sold at the open of d+1.
// "At the close" is the official NSE close (average price of the last half hour); a person ordering at 3:20 gets something near it, not exactly it. This is the same in every row.
import { writeFileSync } from 'node:fs'; import { frame, OFF, T0, memo } from './bt20.mjs'; import { roundTripCost } from '../engine/backtest.js'; import { NIGHT, UP, nightList, nightAvg, netted, lockDown, shutUp } from '../engine/night.js';
const OUT = process.argv[2], f = frame(process.argv.slice(3)), { S, N, b, day, ix, mr, base } = f;

// Copy of runNight with extra switches. Without them it must return exactly the same numbers (checked below). expo(d): part of the shares to hold on day d. weight(r): size of a purchase against the equal part. drop: fall from the highest close that ends a holding.
function run2({ a, pick = f.pick, daily = NIGHT.daily, cfg = NIGHT, gate = UP, mult = 1, expo = null, weight = null, drop = 0, fix = false, log = null }) {
  let cash = 1, pend = null, E0 = 1; const hold = new Map(), x = new Float64Array(N), px = (k, d) => { const p = S[k].at[d]; return p > 0 ? p : -1; };
  for (let d = a; d <= b; d++) { const F = expo ? expo(d) : 1;
    for (const [k, h] of [...hold]) { const p = px(k, d), B = S[k].bars; if (p < 0) { if (d - h.seen > 20) { cash += h.q * h.last * 0.8; hold.delete(k); } continue; } const c = roundTripCost(h.to, mult) / 2;
      if ((pend && !pend.keep.has(k)) || h.exit) { h.exit = true; if (!h.q) hold.delete(k); else if (!lockDown(B, p)) { cash += h.q * B[p].o * (1 - c); hold.delete(k); } else { h.last = B[p].c; h.seen = d; } continue; }
      h.seen = d; if (drop) { h.top = Math.max(h.top, B[p].c); if (B[p].c < (1 - drop) * h.top) h.exit = true; } // acts from the next session on
      if (h.back) { if (!shutUp(B, p)) { const q = expo ? h.full * F : h.back; cash -= q * B[p].c * (1 + c); h.q = q; h.f = F; h.back = 0; h.since = d; } h.last = B[p].c; continue; }
      if (d - h.since < 2) { h.last = B[p].c; continue; }
      if (expo && F < h.f) { if (lockDown(B, p)) { h.last = B[p].c; continue; } const q = h.q - h.full * F; if (q > 0) cash += q * B[p].o * (1 - c); h.q = Math.min(h.q, h.full * F); h.f = F; }
      const more = () => { if (expo && F > h.f && !shutUp(B, p)) { const P = B[p].c * (1 + c), q = Math.min(h.full * F - h.q, Math.max(0, cash) / P); cash -= q * P; h.q += q; h.f = F; h.since = d; } h.last = B[p].c; };
      if (!h.q) { more(); continue; }
      const at = lockDown(B, p) ? null : gate(B, p, d); if (at == null) { more(); continue; }
      if (log) { const y = day[d].slice(0, 4), g = log[y] ??= [0, 0, 0]; g[0]++; g[1] += at / B[p].c - 1; g[2] += at / B[p - 1].c - 1; }
      if (shutUp(B, p)) { cash += h.q * at * (1 - c); h.back = h.q; h.q = 0; h.last = B[p].c; continue; }
      cash += h.q * (at - B[p].c) - h.q * at * daily; more(); }
    if (pend) { let E = cash; for (const h of hold.values()) E += (fix ? h.q : h.q || h.back || 0) * h.last; const aim = cfg.invest * E / cfg.n;
      let left = Math.max(0, cfg.n - hold.size); for (const r of pend.buy) { if (!left) break; if (hold.has(r.k)) continue; const p = px(r.k, d); if (p < 0 || shutUp(S[r.k].bars, p)) continue; const c = roundTripCost(r.to, mult) / 2, P = S[r.k].bars[p].c, w = weight ? weight(r) : 1, amt = Math.min(aim * w, Math.max(0, cash) / left * w, Math.max(0, cash)); if (amt < aim * w / 4) break; cash -= amt * F; const full = amt * (1 - c) / P; hold.set(r.k, { q: full * F, full, f: F, last: P, top: P, since: d, to: r.to, seen: d }); left--; } pend = null; }
    let E = cash; for (const h of hold.values()) E += h.q * h.last; x[d] = E / E0 - 1; E0 = E;
    if ((d - a) % cfg.every === 0 && d < b) { const R = pick(S, d), ok = new Set(R.slice(0, cfg.n * cfg.keep).map(r => r.k)); pend = { keep: new Set([...hold.keys()].filter(k => ok.has(k))), buy: R.filter(r => !r.no).slice(0, cfg.n * cfg.keep) }; } }
  return x; }
const all = (o = {}) => OFF.map(z => run2({ a: T0 + z, ...o, cfg: { ...NIGHT, ...o.cfg } }));

// ---- ingredients ----
const z = a => { const m = a.reduce((x, y) => x + y, 0) / (a.length || 1), s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length || 1)) || 1; return a.map(x => Math.max(-3, Math.min(3, (x - m) / s))); };
const med = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const lr = (B, p, n, g) => { let q = 0; for (let i = p - n + 1; i <= p; i++) q += g(B[i], B[i - 1]); return q / n; };
const vol = (B, p, n = 126) => { let m = 0, q = 0; for (let i = p - n + 1; i <= p; i++) { const r = Math.log(B[i].c / B[i - 1].c); m += r; q += r * r; } return Math.sqrt(Math.max(1e-10, q / n - (m / n) ** 2)); };
const high = (B, p) => { let h = 0; for (let i = p - 251; i <= p; i++) h = Math.max(h, B[i].h); return B[p].c / h; };
const vote = fs => memo(d => { const R = base(S, d), Z = fs.map(g => z(R.map(r => g(S[r.k].bars, r.p, r)))); return R.map((r, i) => ({ ...r, score: Z.reduce((s, q) => s + q[i], 0), ...(netted(S[r.k].bars[r.p]) ? {} : { no: true }) })).sort((x, y) => y.score - x.score); });
const trend = (B, p, r) => r.score, bar = (mark) => memo(d => { const bad = mark(d); return f.pick(S, d).map(r => (bad(r) ? { ...r, no: true } : r)); });
const deliv = (B, p) => { let s = 0, n = 0; for (let i = p - 19; i <= p; i++) if (B[i].d > 0) { s += B[i].d; n++; } return n >= 10 ? s / n : NaN; };
// state of the market at the close of e; missing index values count as calm
const ma = new Float64Array(N).fill(NaN), v20 = new Float64Array(N).fill(NaN); for (let d = 200; d < N; d++) { let s = 0; for (let i = d - 199; i <= d; i++) s += ix[i]; ma[d] = s / 200; } for (let d = 21; d < N; d++) if (ix[d - 20] > 0) { let m = 0, q = 0; for (let i = d - 19; i <= d; i++) { m += mr[i]; q += mr[i] ** 2; } v20[d] = Math.sqrt(Math.max(0, q / 20 - (m / 20) ** 2)); }
const below = Array.from({ length: N }, (_, e) => ix[e] < ma[e]), wild = Array.from({ length: N }, (_, e) => { if (e < 272 || !(v20[e - 251] > 0)) return false; let n = 0; for (let i = e - 251; i <= e; i++) if (v20[i] < v20[e]) n++; return n / 252 > 0.8; });
const ownGate = (B, p) => { if (UP(B, p) == null) return null; let s = 0, n = 0; for (let i = Math.max(1, p - 252); i < p; i++) if (B[i].o >= B[i - 1].c) { s += B[i].o / B[i].c - 1; n++; } return n < 30 || s / n > NIGHT.daily ? B[p].o : null; };
const pickVol = memo(d => { const L = f.pick(S, d).map(r => ({ ...r, vol: vol(S[r.k].bars, r.p) })), m = med(L.slice(0, 20).map(r => r.vol)); return L.map(r => ({ ...r, w: Math.max(0.5, Math.min(1.5, m / r.vol)) })); });
const VAR = [
  ['V1 cash when Nifty 500 below 200-day avg', { expo: d => (below[d - 1] ? 0 : 1) }], ['V2 half when market volatility is high', { expo: d => (wild[d - 1] ? 0.5 : 1) }], ['V3 review every 10 sessions', { cfg: { every: 10 } }], ['V4 review every 42 sessions', { cfg: { every: 42 } }],
  ['V5 + vote nearness to 52-week high', { pick: vote([trend, nightAvg, high]) }], ['V6 overnight average over 63 sessions', { pick: vote([trend, (B, p) => lr(B, p, 63, (u, v) => Math.log(u.o / v.c))]) }],
  ['V7 delivery share above the median', { pick: bar(d => { const D = new Map(base(S, d).map(r => [r.k, deliv(S[r.k].bars, r.p)])), m = med([...D.values()]); return r => D.get(r.k) < m; }) }], ['V8 rupees by inverse volatility', { pick: pickVol, weight: r => r.w }], ['V9 sell only where it paid in the past year', { gate: ownGate }],
  ['V10 without the 20% wildest shares', { pick: bar(d => { const D = new Map(base(S, d).map(r => [r.k, vol(S[r.k].bars, r.p)])), s = [...D.values()].sort((x, y) => x - y), m = s[Math.floor(0.8 * s.length)]; return r => D.get(r.k) >= m; }) }], ['V11 early exit 20% below the high', { drop: 0.2 }], ['V12 + vote own slip open to close', { pick: vote([trend, nightAvg, (B, p) => -lr(B, p, 252, u => Math.log(u.c / u.o))]) }],
];

// ---- checks ----
{ const p = f.daily(), q = all(); let m = 0; for (let i = 0; i < p.length; i++) for (let d = 0; d < N; d++) m = Math.max(m, Math.abs(p[i][d] - q[i][d])); console.log('copy against engine/night.js, largest difference in a day:', m); if (m > 1e-9) throw Error('the copied routine differs from the engine');
  const w = vote([trend, nightAvg])(S, b), v = f.pick(S, b); if (w.some((r, i) => r.k !== v[i].k || !!r.no !== !!v[i].no)) throw Error('the copied vote differs from nightList'); const n = N - f.a0; console.log('market below average', Math.round(100 * below.slice(f.a0).filter(Boolean).length / n) + '%, high volatility', Math.round(100 * wild.slice(f.a0).filter(Boolean).length / n) + '% of days; index from', day[ix.findIndex(v => v > 0)]); }

// ---- run ----
f.row('Nifty 500 (no dividends)', [mr]); const log = {}, P = f.row('PLAN today', all({ log })), P2 = f.row('PLAN at 0.12%', all({ daily: 0.0012 })), P3 = f.row('PLAN at 0.12%, list trades at double cost too', all({ daily: 0.0012, mult: 2 })), H = f.row('info: list held, morning sale never made', all({ gate: () => null }), P); f.row('info: PLAN, double count in purchase size fixed', all({ fix: true }), P);
const decay = Object.fromEntries(Object.entries(log).map(([y, [n, s, g]]) => [y, [+(100 * s / n).toFixed(3), +(100 * g / n).toFixed(3)]])); console.log('gain per morning sale before cost % (open to close slip | gap over the last close):', Object.entries(decay).map(([y, [s, g]]) => `${y} ${s.toFixed(2)}|${g.toFixed(2)}`).join('  '));
const SEL = ['2011-2021', '2022-now'].filter(k => f.W[k]), HOLD = '2005-2010', nb = s => +s.split('/')[0];
const mark = { A: (v, p) => v.cagr - p.cagr >= 0.03 && nb(v.better) >= 5 && v.dd - p.dd <= 0.02, B: (v, p) => p.dd - v.dd >= 0.04 && v.cagr - p.cagr >= -0.01 }, conf = { A: (v, p) => v.cagr > p.cagr && nb(v.better) >= 4 && v.dd - p.dd <= 0.02, B: (v, p) => v.dd <= p.dd && v.cagr - p.cagr >= -0.01 };
const verdicts = []; for (const [name, o] of VAR) { const R = f.row(name, all(o), P), by = Object.fromEntries(SEL.map(k => [k, ['A', 'B'].filter(m => mark[m](R[k], P[k])).join('')])), won = SEL.length ? ['A', 'B'].filter(m => SEL.every(k => by[k].includes(m))) : [], held = f.W[HOLD] ? won.filter(m => conf[m](R[HOLD], P[HOLD])) : null;
  verdicts.push({ name, by, passed: won.join(''), confirmed: held ? held.join('') : null }); console.log('   ', SEL.map(k => `${k}: ${by[k] ? 'passes ' + by[k] : 'fails'}`).join(', '), won.length ? `=> passes all ${SEL.length} choosing window(s) here${held ? (held.length ? ', CONFIRMED in ' : ', REJECTED by ') + HOLD : ', sealed years not in this data'}` : '');
  if (won.length) { f.row('  same at 0.12%', all({ ...o, daily: 0.0012 }), P2); f.row('  same at 0.12%, list trades double too', all({ ...o, daily: 0.0012, mult: 2 }), P3); } }
console.log('years, plan:', Object.entries(P.years).map(([y, v]) => `${y.slice(2)}:${(100 * v).toFixed(0)}`).join(' ')); console.log('years, held:', Object.entries(H.years).map(([y, v]) => `${y.slice(2)}:${(100 * v).toFixed(0)}`).join(' '));
if (SEL.length < 2) console.log('ONLY PART OF THE DATA: no variant can be adopted from this run.'); writeFileSync(OUT, JSON.stringify({ ...f.save(), verdicts, decay }, null, 1));
