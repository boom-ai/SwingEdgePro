import test from 'node:test'; import assert from 'node:assert/strict';
import { adjustSplits, slipPerSide, roundTripCost, tradeFromSignal, runPortfolio, chooseStrategy, applyHysteresis, guardrails, CFG } from '../backtest.js';
import { stitchRenames, isFund, parseAction, actionMap, joinRenames } from '../corpactions.js';
import { seriesFeatures } from '../features2.js';
import { neweyWestSE, spaPValue, stationaryBootstrap, mulberry32, std } from '../stats.js';

const gauss = rnd => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const bar = (o, h, l, c, v = 1000) => ({ o, h, l, c, v });
const flat = (n, p = 100, v = 1000) => Array.from({ length: n }, () => bar(p, p, p, p, v));

test('corporate actions: splits, demergers and consolidations are repaired; circuit moves and suspensions are not', () => {
  const step = (o, c = o, v = 1000, n = 20, i0 = 10) => { const a = flat(n); for (let i = i0; i < n; i++) a[i] = bar(i === i0 ? o : c, Math.max(o, c), Math.min(o, c), c, v); return a; };
  let a = step(50.2, 52.4); assert.equal(adjustSplits(a)[0].ratio, 2); assert.equal(a[0].c, 50); assert.equal(a[0].v, 2000); // real case TECHM 2026-11-30: normal volume, +5% on the day
  a = step(37.4, 35.1); assert.equal(adjustSplits(a)[0].ratio, 2.5);
  a = step(13.4, 13.6); assert.equal(adjustSplits(a)[0].ratio, 8, '7.5x is within 8% of 8');
  a = step(55.5); const r = adjustSplits(a)[0]; assert.equal(r.kind, 'demerger'); assert.ok(Math.abs(a[9].c - 55.5) < 1e-9, 'gap neutralised');
  a = step(81, 80); assert.equal(adjustSplits(a).length, 0, '-20% circuit kept as a real loss');
  a = step(80, 80, 5000); assert.equal(adjustSplits(a).length, 0, 'lower-circuit lock kept');
  a = step(1000); assert.equal(adjustSplits(a)[0].kind, 'consolidation'); assert.equal(a[0].c, 1000);
  a = step(60); a.forEach((b, i) => { b.t = (i < 10 ? i : i + 60) * 864e5; }); assert.equal(adjustSplits(a).length, 1); // 1.667 = clean ratio
  a = step(55); a.forEach((b, i) => { b.t = (i < 10 ? i : i + 60) * 864e5; }); assert.equal(adjustSplits(a).length, 0, 'long suspension, no clean ratio: real loss');
  a = flat(30); for (let i = 10; i < 20; i++) a[i] = bar(50, 50, 50, 50); for (let i = 20; i < 30; i++) a[i] = bar(10, 10, 10, 10); adjustSplits(a); assert.ok(Math.abs(a[0].c - 10) < 1e-9 && Math.abs(a[15].c - 10) < 1e-9);
});
test('renamed symbols keep their history; funds are not stocks', () => {
  const T = i => i * 864e5, mk = (symbol, a, b, p, v = 1000) => ({ symbol, daily: Array.from({ length: b - a }, (_, i) => ({ t: T(a + i), ...bar(p, p, p, p, v) })) });
  const { stocks, pairs } = stitchRenames([mk('OLDCO', 0, 50, 100), mk('NEWCO', 50, 100, 101), mk('IPO', 50, 100, 250), mk('GONE', 0, 70, 40), mk('SAME', 0, 100, 10)], Array.from({ length: 100 }, (_, i) => T(i)));
  assert.deepEqual(pairs.map(p => p.slice(0, 2)), [['OLDCO', 'NEWCO']]); assert.equal(stocks.find(s => s.symbol === 'NEWCO').daily.length, 100); assert.equal(stocks.length, 4);
  for (const s of ['GOLDBEES', 'SILVERIETF', 'LIQUIDCASE', 'GROWWSLVR', 'MON100', 'MODEFENCE', 'PVTBANKADD', 'TATAGOLD', 'IT', 'SBIGOLD']) assert.ok(isFund(s), s);
  for (const s of ['GOLDIAM', 'SKYGOLD', 'SHANTIGOLD', 'MOIL', 'MOTISONS', 'MOBIKWIK', 'PRAXIS', 'SILVERTUC', 'RELIANCE', 'MOTILALOFS', 'TIMETECHNO', 'ADANIENT', 'MOSCHIP', 'MOL', 'JAYNECOIND']) assert.ok(!isFund(s), s);
});
test('delisting haircut, notional cap and daily mark-to-market', () => {
  const sig = bar(100, 101, 99, 100), S = mkS([sig, bar(100, 100.5, 99.5, 100), bar(100, 100.5, 99.5, 100)], 2);
  assert.equal(tradeFromSignal(S, 0, LV).trade.exit, 100);
  const t = tradeFromSignal(S, 0, LV, 100).trade; assert.equal(t.exit, 80); assert.ok(Math.abs(t.gross + 10) < 1e-9);
  assert.equal(tradeFromSignal(S, 0, LV, 3).trade.exit, 100);
  assert.ok(Math.abs(t.w - 0.20) < 1e-12); // 1% risk / 2% stop distance = 50% -> capped at 20%
  const D = mkD(1, [null], 12); D.S[0].bars[3] = bar(100, 104.5, 99.5, 102); for (let i = 4; i < 12; i++) D.S[0].bars[i] = bar(102, 102.3, 101.7, 102);
  const run = runPortfolio(D, [[[0, 0, 1]]], { levels: LV, a: 0, b: 1 }); const tr = run.trades[0], sum = run.daily.reduce((s, x) => s + x, 0);
  assert.ok(tr.x === 3 && Math.abs(sum - tr.w * (tr.exit / tr.entry - 1 - tr.costF)) < 1e-12);
  assert.ok(run.daily[1] !== 0 || tr.entry === 100); // MTM spreads P&L over the holding days, not only the exit day
});
const mkS = (bars, atr = 2, turn = 3e8) => ({ bars, di: Int32Array.from(bars, (_, i) => i), sector: null, f: { atr14: bars.map(() => atr), turnover20: bars.map(() => turn) } });
const LV = [1, 2, 5]; // stop 1 ATR (risk 2), target max(2 ATR, 1.8 risk)=4, hold 5
test('entry at next open; gap-chase and gap-down skips', () => {
  const mk = o => mkS([bar(100, 101, 99, 100), bar(o, o + 0.5, o - 0.5, o), ...flat(6, o)]);
  const r = tradeFromSignal(mk(100.5), 0, LV); assert.equal(r.trade.entry, 100.5); assert.equal(r.trade.e, 1);
  assert.equal(tradeFromSignal(mk(101.5), 0, LV).skip, 'gapChase'); assert.equal(tradeFromSignal(mk(97.9), 0, LV).skip, 'gapDown');
  assert.ok(tradeFromSignal(mk(101), 0, LV).trade); // exactly +0.5 risk is allowed
});
test('stop wins same-bar ties; gap below stop exits at open; time exit at close of day H', () => {
  const sig = bar(100, 101, 99, 100);
  const tie = tradeFromSignal(mkS([sig, bar(100, 105, 97, 101), ...flat(6)]), 0, LV).trade; assert.equal(tie.exit, 98); assert.ok(Math.abs(tie.gross + 1) < 1e-9);
  const gap = tradeFromSignal(mkS([sig, bar(100, 100.5, 99.5, 100), bar(97, 98, 96, 97), ...flat(5)]), 0, LV).trade; assert.equal(gap.exit, 97); assert.equal(gap.x, 2); assert.ok(Math.abs(gap.gross + 1.5) < 1e-9);
  const tgt = tradeFromSignal(mkS([sig, bar(100, 100.5, 99.5, 100), bar(100, 104.5, 99.5, 100), ...flat(5)]), 0, LV).trade; assert.equal(tgt.exit, 104); assert.ok(Math.abs(tgt.gross - 2) < 1e-9);
  const bars = [sig, ...Array.from({ length: 6 }, (_, i) => bar(100, 101, 99.5, 100 + i * 0.1))]; const t = tradeFromSignal(mkS(bars), 0, LV).trade; assert.equal(t.x, 5); assert.equal(t.exit, bars[5].c); // entry day 1 .. day H=5
  assert.ok(t.costR > 0 && Math.abs(t.R - (t.gross - t.costR)) < 1e-12);
});
test('cost tiers', () => {
  assert.equal(slipPerSide(10e7), 0.0015); assert.equal(slipPerSide(50e7), 0.0007); assert.equal(slipPerSide(200e7), 0.0003);
  assert.ok(Math.abs(roundTripCost(10e7) - 0.0055) < 1e-12); assert.ok(Math.abs(roundTripCost(50e7) - 0.0039) < 1e-12); assert.ok(Math.abs(roundTripCost(200e7) - 0.0031) < 1e-12); assert.ok(Math.abs(roundTripCost(200e7, 1.5) - 0.00465) < 1e-12);
});
function mkD(n, secs, days = 60) {
  const S = Array.from({ length: n }, (_, k) => { const s = mkS(flat(days, 100)); for (const b of s.bars) { b.h = 100.5; b.l = 99.5; } s.sector = secs[k % secs.length]; return s; });
  return { N: days, S, gates: { none: new Uint8Array(days).fill(1) } };
}
test('portfolio constraints: <=5 concurrent, no duplicates, sector cap, cooldown', () => {
  const D = mkD(12, ['a', 'b', 'c']), cands = []; for (let d = 0; d < D.N - 1; d++) cands[d] = D.S.map((_, k) => [k, d, 1]);
  const run = runPortfolio(D, cands, { levels: LV, a: 0, b: D.N });
  assert.ok(run.trades.length > 10); assert.ok(Math.max(...run.occ) <= 5);
  for (let d = 0; d < D.N; d++) { const act = run.trades.filter(t => t.e <= d && d <= t.x), ks = act.map(t => t.k); assert.equal(new Set(ks).size, ks.length); for (const s of ['a', 'b', 'c']) assert.ok(act.filter(t => t.sector === s).length <= CFG.sectorCap); }
  const D2 = mkD(12, ['a', 'b']); const run2 = runPortfolio(D2, cands, { levels: LV, a: 0, b: D2.N }); assert.ok(Math.max(...run2.occ) <= 4); // two sectors x cap 2
  const D3 = mkD(1, [null]), c3 = []; for (let d = 0; d < D3.N - 1; d++) c3[d] = [[0, d, 1]]; const r3 = runPortfolio(D3, c3, { levels: LV, a: 0, b: D3.N });
  for (let i = 1; i < r3.trades.length; i++) assert.ok(r3.trades[i].e > r3.trades[i - 1].x + LV[2]); // cooldown H after exit
  const D4 = mkD(8, [null]), c4 = cands.map(l => l.filter(x => x[0] < 8)); const r4 = runPortfolio(D4, c4, { levels: LV, a: 0, b: D4.N }); assert.equal(Math.max(...r4.occ), 5); // unknown sector is uncapped
});
test('features are causal', () => {
  const rnd = mulberry32(3); let p = 100; const bars = Array.from({ length: 400 }, () => { const o = p; p *= 1 + 0.02 * gauss(rnd); return { o, h: Math.max(o, p) * 1.01, l: Math.min(o, p) * 0.99, c: p, v: 1e6 * (1 + rnd()), d: rnd() < 0.1 ? null : 40 + 10 * rnd() }; });
  const f1 = seriesFeatures(bars), alt = bars.map((b, i) => i > 300 ? { ...b, c: b.c * 3, h: b.h * 3, l: b.l * 0.2, v: b.v * 9, d: 99 } : b), f2 = seriesFeatures(alt);
  for (const k of Object.keys(f1)) for (let i = 0; i <= 300; i++) assert.ok(Object.is(f1[k][i], f2[k][i]), `${k}[${i}]`);
  assert.ok(Number.isFinite(f1.nh[300]) && f1.nh[300] <= 1.0000001 && Number.isFinite(f1.mom61[300]) && Number.isFinite(f1.atrRatio[300]) && f1.dz.some(Number.isFinite));
});
test('Newey-West SE exceeds iid SE on AR(1)', () => {
  const rnd = mulberry32(5); const x = []; let y = 0; for (let i = 0; i < 3000; i++) { y = 0.7 * y + gauss(rnd); x.push(y); }
  const iid = std(x) / Math.sqrt(x.length), nw = neweyWestSE(x, 20); assert.ok(nw > 1.5 * iid, `${nw} vs ${iid}`);
  const w = Array.from({ length: 3000 }, () => gauss(rnd)); assert.ok(Math.abs(neweyWestSE(w, 10) / (std(w) / Math.sqrt(3000)) - 1) < 0.25);
  const bs = stationaryBootstrap(x, 15, 300, a => a.reduce((s, v) => s + v, 0) / a.length, 1); assert.ok(bs.ci[0] < bs.est && bs.est < bs.ci[1]); assert.ok(bs.se > 1.5 * iid);
});
test('SPA: high p for noise, low p with a planted edge', () => {
  const rnd = mulberry32(9), T = 500, K = 10; const noise = Array.from({ length: T }, () => Array.from({ length: K }, () => gauss(rnd)));
  assert.ok(spaPValue(noise, { reps: 500, seed: 1 }) > 0.1);
  const edge = noise.map(r => r.map((v, k) => k === 3 ? v + 0.3 : v)); assert.ok(spaPValue(edge, { reps: 500, seed: 1 }) < 0.05);
  assert.equal(spaPValue(edge, { reps: 200, seed: 4 }), spaPValue(edge, { reps: 200, seed: 4 })); // reproducible
});
const good = (rule, score, meanR = 0.3) => ({ pairedT2: 2.5, alphaT: 2, rule, levels: 'C', gate: 'none', n: 300, signalDates: 200, meanR, meanR15: meanR - 0.04, pf: 1.5, maxDDR: 8, nwT: 3, pairedT: 2.5, spaP: 0.01, score, folds: Array.from({ length: 8 }, () => ({ n: 40, meanR: 0.2 })) });
test('chooseStrategy: paused when nothing passes; switching margin; hysteresis', () => {
  const bad = [{ ...good('a', 0.1), n: 20 }, { ...good('b', 0.2), spaP: 0.5 }, { ...good('c', 0.3), meanR: 0.05 }, { ...good('d', 0.3), folds: Array.from({ length: 8 }, (_, i) => ({ n: 40, meanR: i < 4 ? 0.2 : -0.3 })) }];
  assert.ok(bad.every(r => !guardrails(r).eligible)); const p = chooseStrategy(bad, { rule: 'a', levels: 'C', gate: 'none' }); assert.equal(p.mode, 'paused'); assert.equal(p.active, null);
  const ok = [good('a', 0.10, 0.30), good('b', 0.12, 0.32), good('c', 0.20, 0.40)];
  assert.equal(chooseStrategy(ok, { rule: 'a', levels: 'C', gate: 'none' }).active.rule, 'c'); // c beats a by >= 0.05R
  assert.equal(chooseStrategy(ok, { rule: 'b', levels: 'C', gate: 'none' }).active.rule, 'c'); // +0.08R over b: switches
  assert.equal(chooseStrategy([good('a', 0.1, 0.30), good('b', 0.12, 0.32)], { rule: 'a', levels: 'C', gate: 'none' }).active.rule, 'a'); // +0.02R < 0.05R margin: keep
  assert.equal(chooseStrategy(ok, null).active.rule, 'c');
  let st = null; const dec = chooseStrategy(ok, null); for (let i = 0; i < 4; i++) { st = applyHysteresis(dec, st, `2026-12-0${i + 1}T00:00:00Z`); assert.equal(st.mode, 'paused'); }
  st = applyHysteresis(dec, st, '2026-12-05T00:00:00Z'); assert.equal(st.mode, 'active'); assert.equal(st.active.rule, 'c'); assert.equal(st.changes.length, 1);
});

test('buildSignals can include the newest date for live use (backtests stop one day early)', async () => {
  const { prepare, buildSignals } = await import('../backtest.js'); const { makeUniverse } = await import('../sim.js');
  const stocks = makeUniverse(80, 4, 700, { bias: 1 }).map(s => ({ ...s, daily: s.daily.map((b, i) => ({ ...b, t: Date.UTC(2023, 0, 1) + i * 864e5, d: null })) }));
  const D = prepare(stocks), a = buildSignals(D), b = buildSignals(D, { includeLast: true }), last = D.N - 1;
  assert.equal(a['momentum 6-1'][last], undefined); assert.ok(Array.isArray(b['momentum 6-1'][last]));
});

test('official NSE actions: text parsed, small bonuses applied, genuine crashes kept, renames joined', () => {
  assert.equal(parseAction(' Bonus 1:4'), 1.25); assert.equal(parseAction('Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share'), 10); assert.equal(parseAction('Bonus 1:1 / Face Value Split (Sub-Division) - From Rs 10 Per Share To Rs 5 Per Share'), 4);
  assert.equal(parseAction('Demerger'), null); assert.equal(parseAction('Scheme Of Arrangement - Bonus Ncrps 4:1'), undefined);
  const mk = o => Array.from({ length: 30 }, (_, i) => ({ t: Date.UTC(2025, 6, 1) + i * 864e5, ...bar(...(i < 15 ? [100, 101, 99, 100] : [o, o + 1, o - 1, o]), i === 15 ? 9000 : 1000) }));
  const ca = actionMap([['CONCOR', '16-Jul-2025', ' Bonus 1:4']]).get('CONCOR'); let a = mk(82); assert.equal(adjustSplits(a, ca).length, 1); assert.equal(a[0].c, 80);
  a = mk(80.5); assert.equal(adjustSplits(a, []).length, 0, 'Adani Green 21 Nov 2024: a real crash, not a 1:4 bonus');
  const T = i => Date.UTC(2025, 9, 1) + i * 864e5, r = joinRenames([{ symbol: 'TATAMOTORS', daily: [{ t: T(0) }, { t: T(22) }] }, { symbol: 'TMPV', daily: [{ t: T(23) }] }], [['TATAMOTORS', 'TMPV', '24-OCT-2025']]); assert.equal(r.stocks.length, 1); assert.equal(r.stocks[0].daily.length, 3);
});
