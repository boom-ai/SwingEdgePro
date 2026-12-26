// Other strategy families and combinations against the two present plans. Written on 2026-12-26 BEFORE the first run of any of it; rules are not to be altered after seeing results.
// usage: node tools/bt_new.mjs OUT.json HISTORY REF [ALL20 ALL20REF]
// Already failed, so not repeated: 200-day-average and volatility overlays, calm shares, "calmest of the strongest", results drift, 30% in the strongest ETF, buying opening dips (longtest, momtest, momtest2, mltest, nighttest3).
// ORDER TYPE for each: [D] = daily work, compared with the Daily plan; [M] = by hand, under 20 orders a month, compared with the Monthly plan (15 strongest + 30% gold).
//  R1 [D] Reversal in an uptrend. Reason: forced and impatient selling in a liquid, rising share is often bought back within days. Each close, among the 200 most traded (63-day average turnover, Rs 20+): close above its 200-day average, 12-month return
//         above 20%, 5-day return -5% to -15%. Lowest 5-day return first, 10 equal places, bought at the next open. Sold at the next open after a close above the 10-day average, or after 10 sessions.
//  R2 [M] Base breakout. Reason: a new high out of a long quiet range, on heavy volume, shows new demand that many investors follow slowly. Each close, among the 500 most traded: highest close of 252 sessions, highest high / lowest low of the
//         previous 120 sessions at most 1.40, volume at least 2x its previous 50-day average. Highest volume ratio first, 15 equal places, bought at the next open. Sold at the next open after a close 15% below the highest close since purchase. 70% of the money, 30% gold as in the Monthly plan.
//  R3 [M] ETF rotation. Reason: trends in Indian shares, gold and US shares last for months and rarely fail together. Every 21 sessions: NIFTYBEES, GOLDBEES, Nasdaq 100 ETF ranked by the average of their 63-, 126- and 252-session returns; the best two get half
//         each, but a half goes to cash (4% a year) when its ETF is below its 200-day average. An ETF needs 253 sessions of its own history.
//  R4 [M] Turn of the month. Reason: salaries and monthly investment plans reach funds around the month end. NIFTYBEES from the close of the 5th last session to the close of the 3rd session of the next month, GOLDBEES the rest of the time.
//         The exchange calendar is known in advance, so these orders go in at that close.
//  R5 [M] Half Monthly plan, half R3. Reason: single-share momentum and asset-class trend have different bad periods.
//  R6 [D] Half Daily plan, half Monthly plan, reset every 21 sessions. Reason: the overnight return can fade; the held portfolio does not depend on it.
//  R7 [D] 80% Daily plan, 20% gold, reset every 21 sessions. Reason: gold is nearly unrelated to shares. 30% gold is known (nightfinal) to cost more than 20% of the return, so 20% was chosen knowing that: its result is weaker evidence.
//  R8 [D] The plans' own results decide. Reason: the size of the overnight effect changes slowly. Every 21 sessions the plan with the higher paper return (after costs) of the last 126 sessions gets all the money. Daily until 126 sessions exist.
//  R9 [D] Daily until overnight returns fade. Reason: judges the cause (the whole market's overnight move), not a few shares. Every 21 sessions: Daily if the average log move from close to next open of the 200 most traded shares over the last 63 sessions is above the
//         routine's cost of 0.06% a day, otherwise Monthly.
//  R10 [D] Daily plan, but shares are kept all day on the last session and the first 3 sessions of a month. Reason: the inflow of R4 should lift prices during the day too, so selling at the open then gives something away.
// FILLS: a decision from the close of day d is filled at the next open (shares) or at the NEXT close (ETFs and switches between plans, as the frame keeps only ETF closes). No purchase in a share locked at its upper limit all day, no sale in one locked at the lower limit
//   (tried again daily); a share that does not trade for more than 20 sessions is written off at 80% of its last price. Idle money in R1 and R2 earns nothing.
// COSTS: shares roundTripCost(median 63-day turnover) / 2 per side; overnight routine 0.0006 per share per day (runNight); ETFs 0.10% per side; monthly resets between pots 0.3% of what is moved (as in the frame); a switch between plans 0.6% of what is moved (everything is sold and bought).
// ADOPTION. In BOTH 2011-2021 and 2022-now, averages over 7 start days, and from at least 5 of the 7 start days in both:
//   [D] return above the Daily plan's with a worst fall no deeper; OR a higher Sharpe ratio with a return of at least 80% of the Daily plan's.
//   [M] return at least 3 points a year above the Monthly plan's; OR worst fall at least 5 points smaller with a return no lower.
//   The same route (first or second) must hold in both. Start days counted: those where return is higher and the fall no deeper / Sharpe higher and return at least 80% / return higher / fall smaller. 2005-2010 only confirms or rejects (same mark there), it never selects.
//   Ten tries: one that passes narrowly in both should still be expected to do worse later.
import { writeFileSync } from 'node:fs'; import { frame, OFF, T0 } from './bt20.mjs'; import { roundTripCost } from '../engine/backtest.js'; import { UP } from '../engine/night.js';
const t0 = Date.now(), OUT = process.argv[2], f = frame(process.argv.slice(3)), { S, N, b, day, etf, W } = f, say = m => console.log(`   ${((Date.now() - t0) / 1000).toFixed(0)}s ${m}`);
say(`${day[0]} to ${day[b]}, ${S.length} shares; ` + Object.entries(etf).map(([n, e]) => `${n} from ${day[e.first] ?? 'never'}, largest daily move ${(100 * e.r.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toFixed(1)}%`).join('; '));
// ---- one pass over each share: universe by 63-day average turnover, market overnight move, signals of R1 and R2
const A10 = S.map(s => new Float64Array(s.bars.length)), TV = S.map(s => new Float64Array(s.bars.length)); // 10-day average close; 63-day turnover (0 = not eligible)
for (let k = 0; k < S.length; k++) { const B = S[k].bars; let q = 0, s10 = 0; for (let p = 0; p < B.length; p++) { q += B[p].c * B[p].v - (p >= 63 ? B[p - 63].c * B[p - 63].v : 0); s10 += B[p].c - (p >= 10 ? B[p - 10].c : 0); A10[k][p] = s10 / Math.min(10, p + 1); if (p >= 252 && B[p].c >= 20) TV[k][p] = q; } }
const med = (B, p) => { const t = []; for (let i = p - 62; i <= p; i++) t.push(B[i].c * B[i].v); t.sort((x, y) => x - y); return t[31]; };
const rev = Array(N).fill(null), brk = Array(N).fill(null), on = new Float64Array(N);
for (let d = 0; d < N; d++) { const c0 = []; for (let k = 0; k < S.length; k++) { const p = S[k].at[d]; if (p >= 252 && TV[k][p] > 0) c0.push([TV[k][p], k, p]); } const u = c0.sort((x, y) => y[0] - x[0]).slice(0, 500), r1 = [], r2 = []; let s = 0, n = 0;
  for (let i = 0; i < u.length; i++) { const [, k, p] = u[i], B = S[k].bars, c = B[p].c;
    if (i < 200) { s += Math.log(B[p].o / B[p - 1].c); n++; const w = c / B[p - 5].c - 1; if (w <= -0.05 && w > -0.15 && c / B[p - 252].c > 1.2) { let q = 0; for (let j = p - 199; j <= p; j++) q += B[j].c; if (c > q / 200) r1.push({ k, to: med(B, p), key: -w }); } }
    let v = 0; for (let j = p - 50; j < p; j++) v += B[j].v; const vr = B[p].v / (v / 50 || 1e18); if (vr < 2) continue; let hc = 0; for (let j = p - 252; j < p; j++) if (B[j].c > hc) hc = B[j].c; if (c <= hc) continue;
    let hi = 0, lo = Infinity; for (let j = p - 120; j < p; j++) { if (B[j].h > hi) hi = B[j].h; if (B[j].l < lo) lo = B[j].l; } if (hi / lo <= 1.4) r2.push({ k, to: med(B, p), key: vr }); }
  on[d] = n ? s / n : 0; rev[d] = r1.sort((x, y) => y.key - x.key); brk[d] = r2.sort((x, y) => y.key - x.key); }
say(`signals a day: reversal ${(rev.reduce((a, r) => a + r.length, 0) / N).toFixed(1)}, breakout ${(brk.reduce((a, r) => a + r.length, 0) / N).toFixed(1)}`);
// ---- share portfolio with daily decisions; leave(h, p) is judged at the close and acted on at the next open
function book({ a, n, list, leave, info }) { let cash = 1, E0 = 1, want = []; const hold = new Map(), x = new Float64Array(N);
  for (let d = a; d <= b; d++) {
    for (const [k, h] of hold) { const p = S[k].at[d]; if (p < 0) { if (d - h.seen > 20) { cash += h.q * h.last * 0.8; hold.delete(k); } continue; } const B = S[k].bars; if (!h.exit || (B[p].h === B[p].l && B[p].c < B[p - 1].c)) continue; const v = h.q * B[p].o * (1 - h.c); cash += v; info.orders++; info.trades++; info.sum += v / h.w - 1; if (v > h.w) info.win++; hold.delete(k); }
    let E = cash; for (const [k, h] of hold) { const p = S[k].at[d]; E += h.q * (p >= 0 ? S[k].bars[p].o : h.last); }
    for (const r of want) { if (hold.size >= n || cash < 0.25 * E / n) break; if (hold.has(r.k)) continue; const p = S[r.k].at[d]; if (p < 1) continue; const B = S[r.k].bars; if (B[p].h === B[p].l && B[p].c > B[p - 1].c) continue; const c = roundTripCost(r.to) / 2, w = Math.min(E / n, cash); cash -= w; info.orders++; hold.set(r.k, { q: w * (1 - c) / B[p].o, c, w, top: 0, p0: p, last: B[p].o, seen: d }); }
    E = cash; for (const [k, h] of hold) { const p = S[k].at[d]; if (p >= 0) { h.last = S[k].bars[p].c; h.seen = d; h.top = Math.max(h.top, h.last); if (leave(h, p, k)) h.exit = true; } E += h.q * h.last; }
    x[d] = E / E0 - 1; E0 = E; info.held += hold.size / n; info.days++; want = list[d]; }
  return x; }
const run = (n, list, leave) => { const info = { orders: 0, trades: 0, sum: 0, win: 0, held: 0, days: 0 }, xs = OFF.map(o => book({ a: T0 + o, n, list, leave, info })); return { xs, info: { ordersMonth: +(info.orders / info.days * 21).toFixed(1), avgTrade: +(info.sum / info.trades).toFixed(4), win: +(info.win / info.trades).toFixed(3), invested: +(info.held / info.days).toFixed(3) } }; };
// ---- ETF weights: want(d) is called at the close of d. lag 1: filled at the next close; lag 0: at the same close (calendar rules only). A weight counts from the session after its fill.
const NAMES = ['nifty', 'gold', 'nasdaq'], CASH = 0.04 / 248;
function etfs(a, want, lag) { const x = new Float64Array(N); let w = [0, 0, 0], q = null, moves = 0; for (let d = a; d <= b; d++) { let g = 0, s = 0; NAMES.forEach((n, i) => { g += w[i] * etf[n].r[d]; s += w[i]; }); g += (1 - s) * CASH; w = w.map((v, i) => v * (1 + etf[NAMES[i]].r[d]) / (1 + g));
    const fill = t => { let m = 0; t.forEach((v, i) => { m += Math.abs(v - w[i]); if (Math.abs(v - w[i]) > 0.001) moves++; }); w = t; g = (1 + g) * (1 - 0.001 * m) - 1; }; if (q) { fill(q); q = null; } const t = want(d); if (t) { if (lag) q = t; else fill(t); } x[d] = g; } etfs.moves = moves / (b - a + 1) * 21; return x; }
const trend = a => d => { if ((d - a) % 21) return null; const R = NAMES.map((n, i) => { const e = etf[n], P = e.px; if (d - e.first < 253) return null; let m = 0; for (let j = d - 199; j <= d; j++) m += P[j]; return { i, s: (P[d] / P[d - 63] + P[d] / P[d - 126] + P[d] / P[d - 252]) / 3, up: P[d] > m / 200 }; }).filter(Boolean).sort((x, y) => y.s - x.s).slice(0, 2), w = [0, 0, 0]; for (const r of R) if (r.up) w[r.i] = 0.5; return w; };
// sessions since the start and to the end of each month; the unfinished last month is completed with weekdays
const nth = new Int32Array(N), left = new Int32Array(N); for (let d = 0; d < N; d++) nth[d] = d && day[d].slice(0, 7) === day[d - 1].slice(0, 7) ? nth[d - 1] + 1 : 1;
{ let z = 0; const t = new Date(day[b] + 'T00:00:00Z'), m = t.getUTCMonth(); for (t.setUTCDate(t.getUTCDate() + 1); t.getUTCMonth() === m; t.setUTCDate(t.getUTCDate() + 1)) if (t.getUTCDay() % 6) z++; left[b] = z; for (let d = b - 1; d >= 0; d--) left[d] = day[d].slice(0, 7) === day[d + 1].slice(0, 7) ? left[d + 1] + 1 : 0; } // left = 0 on the last session
const turn = d => (left[d] === 4 || (d && left[d] < 4) || nth[d] < 3 ? [1, 0, 0] : [0, 1, 0]), tom = a => { let l = null; return d => { const t = turn(d), k = t.join(); if (k === l) return null; l = k; return t; }; };
// ---- all money in one of two plans. use(d) -> true for Daily, judged at the close of d every 21 sessions; the switch is made at the close of d+1 and counts from d+2
function either(x, y, a, use, info) { const o = new Float64Array(N); let on = true, q = null; for (let d = a; d <= b; d++) { o[d] = on ? x[d] : y[d]; if (q !== null) { if (q !== on) { o[d] = (1 + o[d]) * (1 - 0.006) - 1; on = q; info.switches++; } q = null; } if ((d - a) % 21 === 0) q = use(d); info.daily += on; info.days++; } return o; }
const sw = use => { const info = { switches: 0, daily: 0, days: 0 }, xs = OFF.map((o, i) => either(D[i], M[i], T0 + o + 1, use(i, T0 + o + 1), info)); return { xs, info: { switchesYear: +(info.switches / info.days * 248).toFixed(2), shareDaily: +(info.daily / info.days).toFixed(3) } }; };
const D = f.daily(), M = f.monthly(); say('present plans done'); const RD = f.row('Daily plan', D), RM = f.row('Monthly plan', M), g = etf.gold.r;
const verdict = (R, type) => { const V = type === 'D' ? RD : RM, one = (r, v) => (type === 'D' ? [r.cagr > v.cagr && r.dd <= v.dd, r.sharpe > v.sharpe && r.cagr >= 0.8 * v.cagr] : [r.cagr >= v.cagr + 0.03, r.dd <= v.dd - 0.05 && r.cagr >= v.cagr]), day1 = (r, v) => (type === 'D' ? one(r, v) : [r.cagr > v.cagr, r.dd < v.dd]);
  R.type = type; R.mark = {}; for (const k of Object.keys(W)) { const m = one(R[k], V[k]), c = [0, 1].map(i => R.T[k].filter((t, j) => day1(t, V.T[k][j])[i]).length); R.mark[k] = { first: m[0] && c[0] >= 5, second: m[1] && c[1] >= 5, days: c.map(v => v + '/7').join(' ') }; }
  const both = k => ['first', 'second'].filter(r => k.every(w => R.mark[w]?.[r])); R.pass = W['2011-2021'] && W['2022-now'] ? both(['2011-2021', '2022-now']) : null; R.confirmed = R.pass?.length && W['2005-2010'] ? both(['2005-2010', '2011-2021', '2022-now']) : null;
  console.log(`      against ${type === 'D' ? 'Daily' : 'Monthly'}: ` + Object.entries(R.mark).map(([k, m]) => `${k} ${m.first ? 'PASS1 ' : ''}${m.second ? 'PASS2 ' : ''}${!m.first && !m.second ? 'no ' : ''}(${m.days})`).join(' | ') + (R.pass ? ` => ${R.pass.length ? 'ADOPTABLE by ' + R.pass.join('+') + (R.confirmed ? (R.confirmed.length ? ', confirmed 2005-2010' : ', REJECTED by 2005-2010') : '') : 'fails'}` : '') + (R.info ? ' ' + JSON.stringify(R.info) : '')); };
const test = (name, type, xs, info) => { const R = f.row(name, xs, type === 'D' ? RD : RM); if (info) R.info = info; verdict(R, type); return R; };
const r1 = run(10, rev, (h, p, k) => S[k].bars[p].c > A10[k][p] || p - h.p0 >= 9), r2 = run(15, brk, h => h.last < 0.85 * h.top);
test('R1 reversal in an uptrend', 'D', r1.xs, r1.info); test('R2 base breakout + 30% gold', 'M', r2.xs.map((x, i) => f.mix(x, g, T0 + OFF[i] + 1)), r2.info);
const E = OFF.map(o => etfs(T0 + o, trend(T0 + o), 1)); test('R3 ETF rotation', 'M', E, { ordersMonth: +etfs.moves.toFixed(1) });
const C = OFF.map(o => etfs(T0 + o, tom(T0 + o), 0)); test('R4 turn of the month Nifty, else gold', 'M', C, { ordersMonth: +etfs.moves.toFixed(1) });
test('R5 half Monthly + half ETF rotation', 'M', M.map((x, i) => f.mix(x, E[i], T0 + OFF[i] + 1, 0.5)));
test('R6 half Daily + half Monthly', 'D', D.map((x, i) => f.mix(x, M[i], T0 + OFF[i] + 1, 0.5))); test('R7 80% Daily + 20% gold', 'D', D.map((x, i) => f.mix(x, g, T0 + OFF[i] + 1, 0.2)));
const grow = (x, d, n) => { let e = 1; for (let j = d - n + 1; j <= d; j++) e *= 1 + x[j]; return e; };
const r8 = sw((i, a) => d => d - a < 126 || grow(D[i], d, 126) > grow(M[i], d, 126)); test('R8 better plan of the last 126 sessions', 'D', r8.xs, r8.info);
const r9 = sw(() => d => { let s = 0; for (let j = d - 62; j <= d; j++) s += on[j]; return s / 63 > 0.0006; }); test('R9 Daily until overnight returns fade', 'D', r9.xs, r9.info);
test('R10 Daily, kept all day at the month turn', 'D', f.daily({}, { gate: (B, p, d) => (left[d] === 0 || nth[d] <= 3 ? null : UP(B, p)) }));
const out = f.save(); out.minutes = +((Date.now() - t0) / 60000).toFixed(1); writeFileSync(OUT, JSON.stringify(out, null, 1)); say('written ' + OUT);
