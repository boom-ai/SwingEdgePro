// Big-drop days (engine/dip.js). Two uses:
//   node tools/dipplan.mjs                                   nightly: paper record since START, plus the test table, into state/dip.json and brain.json
//   node tools/dipplan.mjs test <history> <ref> <out> from:to ...   the same rule on past periods, with and without the safety stop
// Decided before the first run: the 2-average-range safety stop is used if the average stays above 0 in all three periods (2011-2013, 2014-2021, 2022-now); otherwise no stop.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { pathToFileURL } from 'node:url';
import { storeToStocksFull } from './lib.mjs'; import { prepare } from '../engine/backtest.js'; import { indexDates } from '../engine/rotation.js'; import { neweyWestSE } from '../engine/stats.js'; import { DIP, atr14, turnover20, dipUniverse, dipPicks, dipOutcome } from '../engine/dip.js';
export const START = '2026-12-24'; const iso = t => new Date(t).toISOString().slice(0, 10), r5 = x => +x.toFixed(5), J = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
export function runDip({ S, N, dates }, from, to, opt) { // every day of the period: market gap, and the picks with their results
  const out = []; for (let d = 25; d < N; d++) { const day = iso(dates[d]); if (day < from || day > to) continue; const rows = [];
    for (let k = 0; k < S.length; k++) { const s = S[k], p = s.at[d]; if (p < 22 || s.at[d - 1] !== p - 1) continue; const pc = s.bars[p - 1].c; if (pc < DIP.minPrice) continue; rows.push({ symbol: s.symbol, k, p, pc, to: turnover20(s.bars, p), atr: atr14(s.bars, p), o: s.bars[p].o }); }
    const U = dipUniverse(rows); if (U.length < 150) continue; const R = dipPicks(U); out.push({ day, market: r5(R.market), picks: R.picks.map(x => { const b = S[x.k].bars, r = dipOutcome(b[x.p], b[x.p + 1], x.pc, x.atr, opt); return { symbol: x.symbol, buy: x.o, exit: b[x.p].c, gap: r5(x.o / x.pc - 1), ret: r == null ? null : r5(r) }; }) }); }
  return out;
}
export function summary(days) { const a = days.map(d => d.picks.filter(p => p.ret != null)).filter(x => x.length), m = a.map(x => x.reduce((s, p) => s + p.ret, 0) / x.length), all = a.flat(); if (!m.length) return { days: 0, trades: 0 };
  const avg = m.reduce((x, y) => x + y, 0) / m.length; return { days: m.length, trades: all.length, net: r5(avg), good: r5(m.filter(x => x > 0).length / m.length), won: r5(all.filter(p => p.ret > 0).length / all.length), worst: r5(Math.min(...m)), worstTrade: r5(Math.min(...all.map(p => p.ret))), t: +(m.length > 6 ? avg / neweyWestSE(m, 5) : 0).toFixed(2) }; }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const test = process.argv[2] === 'test', [H, RF] = test ? process.argv.slice(3) : ['data/history.json.gz', 'data/ref.json.gz'], rd = p => JSON.parse(gunzipSync(readFileSync(p)));
  const D = prepare(storeToStocksFull(rd(H), rd(RF))); indexDates(D.S, D.N);
  if (test) { const o = {}; for (const p of process.argv.slice(6)) { const [a, b] = p.split(':'); o[p] = { stop2: summary(runDip(D, a, b)), stop1: summary(runDip(D, a, b, { stopAtr: 1 })), nostop: summary(runDip(D, a, b, { stopAtr: 0 })) }; } writeFileSync(process.argv[5], JSON.stringify(o, null, 1)); console.log(JSON.stringify(o, null, 1)); }
  else { const end = iso(D.dates.at(-1)), days = runDip(D, '2022-01-01', '2099-12-31'), old = J('state/diptest_2011_2021.json', {}), key = k => old[Object.keys(old).find(x => x.startsWith(k))]?.stop2 ?? null, fwd = days.filter(x => x.day >= START), acted = fwd.filter(x => x.picks.length);
    const plan = { day: end, start: START, test: [['2011 to 2013', key('2011')], ['2014 to 2021', key('2014')], ['2022 to ' + (end < START ? 'now' : 'Dec 2026'), summary(days.filter(x => x.day < START))]].filter(x => x[1]).map(([name, s]) => ({ name, ...s })), fwd: summary(fwd), recent: acted.slice(-8).reverse(), lastDrop: [...days].reverse().find(x => x.picks.length)?.day ?? null, seen: fwd.length };
    writeFileSync('state/dip.json', JSON.stringify(plan, null, 1)); for (const p of ['state/brain.json', 'data/brain.json']) { const x = J(p, {}); x.dip = plan; writeFileSync(p, JSON.stringify(x)); } console.log('big-drop days', JSON.stringify(plan).slice(0, 900)); }
}
