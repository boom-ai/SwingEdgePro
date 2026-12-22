// Nightly momentum portfolio: re-tests the fixed monthly rotation (engine/rotation.js) on the full repaired history and advances its paper portfolio.
// The paper portfolio is recomputed from its start date every night with the same simulator as the test, so splits and renames need no special handling.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { pathToFileURL } from 'node:url';
import { storeToStocksFull, loadRef } from './lib.mjs'; import { prepare } from '../engine/backtest.js'; import { indexDates, rankMomentum, runRotation, stats, ROT } from '../engine/rotation.js'; import { neweyWestSE } from '../engine/stats.js';
export const START = process.env.ROT_START || '2026-12-22', DIV = 0.012; // first ranking day of the paper portfolio; DIV: rough yearly dividend yield added to the index so the comparison is fair
const iso = t => new Date(t).toISOString().slice(0, 10), J = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d), r2 = x => +x.toFixed(2), r4 = x => +x.toFixed(4);
// Test over all start days of the review cycle, averaged, against the index. on requires: beats it by a real margin, evidence >= 1.65, positive excess in both halves, and from at least 80% of start days.
export function testRotation(S, N, idx, rank, a0 = 253) {
  const b = N - 1, L = ROT.every, runs = [], avg = new Float64Array(b - a0 - L + 1), tr = [];
  for (let k = 0; k < L; k++) { const r = runRotation(S, { a: a0 + k, b, pick: rank }), e = r.eq.slice(L - k); runs.push(stats(e).cagr); for (let i = 0; i < avg.length; i++) avg[i] += e[i] / e[0] / L; tr.push(...r.trades); }
  const A = stats([...avg]), I = stats(idx.slice(b + 1 - avg.length, b + 1)), act = A.r.map((x, i) => x - I.r[i] - DIV / 248), mean = v => v.reduce((x, y) => x + y, 0) / v.length, t = mean(act) / neweyWestSE(act, 10), h = act.length >> 1, idxCagr = I.cagr + DIV, beats = runs.filter(x => x > idxCagr).length / L;
  const why = []; if (!(A.cagr > idxCagr + 0.03)) why.push('no longer clearly ahead of the Nifty 500'); if (!(t >= 1.65)) why.push(`evidence score ${t.toFixed(2)}, needs 1.65`); if (!(mean(act.slice(0, h)) > 0 && mean(act.slice(h)) > 0)) why.push('ahead of the index in only one half of the test'); if (beats < 0.8) why.push('result depends on the start day');
  return { from: a0 + L, cagr: r4(A.cagr), dd: r4(A.dd), low: r4(Math.min(...runs)), high: r4(Math.max(...runs)), idxCagr: r4(idxCagr), idxDd: r4(I.dd), t: r2(t), beats: r2(beats), win: r4(tr.filter(x => x.ret > 0).length / tr.length), perYear: Math.round(tr.length / L / (avg.length / 248)), why };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ref = loadRef(), D = prepare(storeToStocksFull(JSON.parse(gunzipSync(readFileSync('data/history.json.gz'))), ref)), { S, N, dates } = D; indexDates(S, N); if (!ref?.index) throw new Error('no index data');
  let l = NaN; const idx = dates.map(t => { const v = ref.index[iso(t)]?.['Nifty 500']?.[3]; if (v > 0) l = v; return l; }), memo = new Map(), rank = (s, d, c) => { if (!memo.has(d)) memo.set(d, rankMomentum(s, d, c)); return memo.get(d); };
  const b = N - 1, T = testRotation(S, N, idx, rank), nm = k => S[k].symbol, last = k => S[k].bars.at(-1).c, R = rank(S, b, ROT), rk = new Map(R.map((x, i) => [x.k, i + 1])), a = dates.findIndex(t => iso(t) >= START);
  const plan = { v: 1, day: iso(dates[b]), on: !T.why.length, why: T.why, start: START, n: ROT.n, every: ROT.every, test: { ...T, from: iso(dates[T.from]) } };
  const buys = xs => xs.map(x => ({ symbol: nm(x.k), last: r2(last(x.k)), rank: rk.get(x.k) }));
  if (a < 0) Object.assign(plan, { waiting: true, hold: [], buy: buys(R.slice(0, ROT.n)), sell: [], next: 0 });
  else { const r = runRotation(S, { a, b, pick: rank }), at = b - a, due = at % ROT.every === 0, keep = new Set(R.slice(0, ROT.n * ROT.keep).map(x => x.k)), H = [...r.hold];
    const sell = due ? H.filter(([k]) => !keep.has(k)) : [], stay = H.length - sell.length;
    Object.assign(plan, { waiting: false, hold: H.map(([k, h]) => ({ symbol: nm(k), entry: r2(S[k].bars[S[k].at[h.d]].o), last: r2(h.last), pct: r4(h.last / h.cost - 1), since: iso(dates[h.d]), rank: rk.get(k) ?? null })).sort((x, y) => y.pct - x.pct), sell: sell.map(([k]) => nm(k)),
      buy: due ? buys(R.filter(x => !r.hold.has(x.k)).slice(0, Math.max(0, ROT.n - stay))) : [], next: due ? ROT.every : ROT.every - at % ROT.every, ret: r4(r.eq.at(-1) - 1), idxRet: r4(idx[b] / idx[a] - 1), days: at, done: r.trades.slice(-40).reverse().map(x => ({ symbol: nm(x.k), in: iso(dates[x.in]), out: iso(dates[x.out]), pct: r4(x.ret) })) }); }
  mkdirSync('state', { recursive: true }); writeFileSync('state/rotation.json', JSON.stringify(plan, null, 1)); for (const p of ['state/brain.json', 'data/brain.json']) { const x = J(p, {}); x.rotation = plan; writeFileSync(p, JSON.stringify(x)); }
  console.log(`rotation ${plan.day}: ${plan.on ? 'ON' : 'off ' + plan.why.join('; ')} test ${JSON.stringify(plan.test)} hold=${plan.hold.length} buy=${plan.buy.map(x => x.symbol).join(',')} sell=${plan.sell.join(',')}`);
}
