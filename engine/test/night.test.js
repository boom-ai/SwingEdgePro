import test from 'node:test'; import assert from 'node:assert/strict'; import { runNight, nightPlan, nightScore, UP, netted, NIGHT } from '../night.js'; import { indexDates } from '../rotation.js'; import { roundTripCost } from '../backtest.js';
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`), mk = (symbol, bars) => ({ symbol, bars: bars.map(([o, h, l, c]) => ({ o, h, l, c, v: 1e6, d: 40 })), di: Int32Array.from(bars.map((_, i) => i)) });
const flat = [100, 100, 100, 100], cfg = { ...NIGHT, n: 1, invest: 1, every: 21, keep: 2 }, C = roundTripCost(1e9) / 2;
const go = (bars, o = {}) => { const S = indexDates([mk('AAA', bars)], bars.length), trace = [], x = runNight(S, { a: 0, b: bars.length - 1, N: bars.length, pick: (s, d) => [{ k: 0, p: d, to: 1e9, score: 1 }], cfg, trace, ...o }); return { S, x, trace }; };
test('sold at the open when it opens at or above yesterday\'s close, bought back at the close; kept when it opens lower', () => {
  // day 0 list, day 1 bought at the close (100), day 2 held (not in the account yet), day 3 opens 102 closes 101, day 4 opens 99 closes 100
  const { x, trace } = go([flat, flat, [100, 101, 99, 100], [102, 103, 100, 101], [99, 101, 98, 100]]), q = (1 - C) / 100;
  near(x[1], -C); near(x[2], 0); assert.equal(trace[2].sold.length, 0); assert.equal(trace[3].sold.length, 1); near(x[3], (q * (101 - 100) + q * (102 - 101) - q * 102 * NIGHT.daily) / (1 - C)); // price move plus the drop it stepped around, minus the charge
  assert.equal(trace[4].sold.length, 0); near((1 + x[4]) * (1 + x[3]) * (1 - C), 1 - C + q * (102 - 101) - q * 102 * NIGHT.daily); // kept: moves with the share
});
test('no buy-back at the upper limit: bought at the next close at the full delivery cost, then held one day', () => {
  const { x, trace } = go([flat, flat, flat, [101, 110, 101, 110], [112, 113, 110, 112], [113, 114, 110, 111]]); assert.equal(trace[3].sold.length, 0); const q = (1 - C) / 100, cash3 = q * 101 * (1 - C); near((1 - C) * (1 + x[3]), cash3); // sold at 101, nothing held overnight
  near((1 - C) * (1 + x[3]) * (1 + x[4]), cash3 - q * 112 * C); assert.equal(trace[5].sold.length, 0); // back in at 112, first morning skipped
});
test('a share locked at its lower limit cannot be sold; a one-off gate can switch the morning sale off', () => {
  const lock = go([flat, flat, flat, [95, 95, 95, 95], flat]); assert.equal(lock.trace[3].sold.length, 0); near((1 - C) * (1 + lock.x[3]), (1 - C) * 0.95); const off = go([flat, flat, flat, [102, 103, 100, 101]], { gate: () => null }); near(off.x[3], 0.01); assert.equal(UP([{ c: 100 }, { o: 100 }], 1), 100); assert.equal(UP([{ c: 100 }, { o: 99.99 }], 1), null);
});
test('plan for the next day: first purchase, then sell list with yesterday\'s close as the limit, review changes', () => {
  const n = 30, names = ['A', 'B', 'C', 'D', 'E'], S = indexDates(names.map(s => mk(s, Array.from({ length: n }, () => flat))), n), c2 = { ...NIGHT, n: 2, every: 21 }, pick = (s, d) => (d < 21 ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0]).map((k, i) => ({ k, p: d, to: 1e9, score: 9 - i })), day = Array.from({ length: n }, (_, i) => `d${String(i).padStart(2, '0')}`), mr = new Float64Array(n);
  const at = b => { const trace = [], x = runNight(S, { a: 0, b, N: b + 1, pick, cfg: c2, trace }); return nightPlan(S, x, trace, { a: 0, b, day, mr, pick, cfg: c2 }); };
  let p = at(0); assert.equal(p.waiting, true); assert.deepEqual(p.in.map(x => x.symbol), ['A', 'B']); near(p.in[0].w, 0.4); assert.equal(p.next, 0);
  p = at(1); assert.deepEqual(p.hold.map(x => [x.symbol, x.last, !!x.fresh]), [['A', 100, true], ['B', 100, true]]); assert.equal(p.next, 20); p = at(2); assert.equal(!!p.hold[0].fresh, false); assert.equal(p.in.length + p.out.length, 0);
  p = at(21); assert.deepEqual(p.out, ['A']); assert.deepEqual(p.in.map(x => x.symbol), ['E']); p = at(22); assert.deepEqual(p.hold.map(x => x.symbol).sort(), ['B', 'E']); assert.deepEqual(p.days[0].in, ['E']); assert.deepEqual(p.days[0].out, ['A']); assert.equal(p.days[0].sold, 1);
  assert.equal(netted({ d: 100 }), false); assert.equal(netted({ d: 55 }), true); assert.equal(netted({ d: null }), true);
});

// ---------- what the phone does with the plan
import { createEngine } from '../index.js'; import { phaseOf, nextSession, prevSession, morning, dayMoney, planShares } from '../../web/night.js'; import { dailyTimes, monthlyTimes } from '../../web/notify.js';
const at = (d, h, m) => Date.UTC(2026, 11, d, h, m) - 19800000, hold = (symbol, last, o = {}) => ({ symbol, since: '2026-12-28', entry: last, last, bar: [last, last, last], w: 0.08, rank: 1, ...o }), plan = { day: '2026-12-29', start: '2026-12-24', first: '2026-12-28', n: 10, invest: 0.8, waiting: false, hold: [hold('AAA', 100), hold('BBB', 200), hold('CCC', 50, { fresh: true }), hold('DDD', 80), hold('EEE', 60)], out: ['DDD'], in: [], ret: 0.01, idxRet: 0, days: [], next: 5 };
test('phases of the day and the next session skip weekends and fixed holidays', () => {
  const w = { ...plan, day: '2026-12-24' }; assert.equal(phaseOf(w, at(25, 11, 0)), 'prep'); assert.equal(nextSession(w, at(25, 11, 0)), '2026-12-28'); assert.equal(phaseOf(w, at(28, 9, 0)), 'prep'); assert.equal(nextSession(w, at(28, 9, 0)), '2026-12-28'); assert.equal(phaseOf(w, at(28, 9, 20)), 'open'); assert.equal(phaseOf(w, at(28, 15, 16)), 'buy'); assert.equal(phaseOf(w, at(28, 15, 31)), 'done'); assert.equal(phaseOf({ ...plan, day: '2026-12-28' }, at(28, 23, 0)), 'prep'); assert.equal(nextSession({ ...plan, day: '2026-12-28' }, at(28, 23, 0)), '2026-12-29'); assert.equal(prevSession(at(28, 9, 0)), '2026-12-24'); assert.equal(phaseOf(w, at(28, 11, 0), true), 'prep');
});
test('morning result: sold at or above yesterday\'s close, kept below it, split days left alone', () => {
  const m = morning(plan, { AAA: [100, 100], BBB: [198, 200], DDD: [70, 80], EEE: [30.5, 30] }); assert.deepEqual(m.sold.map(x => x.symbol), ['AAA', 'DDD']); assert.equal(m.sold[1].leaving, true); assert.deepEqual(m.kept.map(x => x.symbol), ['BBB']); assert.deepEqual(m.unclear.map(x => x.symbol), ['EEE']);
  assert.equal(morning(plan, { AAA: [101, 101] }).sold.length, 1); // mStock's "close" just repeating the last price is ignored
  assert.equal(planShares(plan.hold[0], 100000), 80); assert.equal(Math.round(dayMoney(plan, m, { BBB: 202, CCC: 51 }, 100000)), 80 * 0 + 100 * -10 + 40 * 2 + 160 * 1);
});
test('the engine collects opening prices once the auction is over, never yesterday\'s', async () => {
  let t = at(30, 9, 5), q = new Map([['AAA', { o: 100, h: 100, l: 100, c: 100, pc: 99 }]]), calls = 0; const st = new Map([['nightPlan', plan]]), feed = { ohlc: async s => { if (s.includes('AAA') && s.length <= 5) calls++; return new Map([...q].filter(([k]) => s.includes(k))); }, poll: async () => {}, scriptMaster: async () => 'tradingsymbol\n' };
  const e = createEngine({ mode: 'live', provider: async () => [], feed, now: () => t, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'], WS: null }); await e._cycle(); assert.equal(calls, 0); assert.equal(e.getState().night.opens, null);
  t = at(30, 9, 15); await e._cycle(); assert.equal(e.getState().night.opens, null); q = new Map([['AAA', { o: 102, h: 103, l: 101, c: 101.5, pc: 100 }], ['BBB', { o: 199, h: 201, l: 198, c: 200, pc: 200 }]]); t = at(30, 9, 16); await e._cycle(); assert.deepEqual(e.getState().night.opens.AAA, [102, 100]); const m = morning(plan, e.getState().night.opens); assert.deepEqual([m.sold.length, m.kept.length, m.missing.length], [1, 1, 2]);
});
test('spoken alerts: first purchase, a quiet day, then sell, cancel and buy every trading day', () => {
  const off = d => { const x = new Date(d + 19800000); return [0, 6].includes(x.getUTCDay()) || x.toISOString().slice(5, 10) === '12-25'; }, F = a => a.map(x => new Date(x[0] + 19800000).toISOString().slice(8, 16) + ' ' + x[1]), full = d => [`${d}T08:50 ready`, `${d}T09:00 sell`, `${d}T09:12 cancel`, `${d}T15:10 ready`, `${d}T15:20 buy`], w = { day: '2026-12-24', waiting: true, hold: [], in: [{}] };
  assert.deepEqual(F(dailyTimes(at(26, 9, 0), w, off, 3)), ['28T15:10 ready', '28T15:20 buy', ...full('30')]); assert.deepEqual(F(dailyTimes(at(28, 20, 0), w, off, 2)), full('30')); // same answer before and after the evening update
  assert.deepEqual(F(dailyTimes(at(28, 21, 0), { day: '2026-12-28', hold: [{ fresh: true }], in: [] }, off, 2)), full('30')); assert.deepEqual(F(dailyTimes(at(30, 9, 5), { day: '2026-12-29', hold: [{}], in: [] }, off, 1)), full('30').slice(2));
  assert.deepEqual(F(monthlyTimes(at(26, 9, 0), { day: '2026-12-24', next: 1, hold: [{}], buy: [], sell: [] }, off)), ['29T09:05 ready', '29T09:15 trade']); assert.deepEqual(F(monthlyTimes(at(26, 9, 0), { day: '2026-12-24', next: 21, hold: [{}], buy: [], sell: ['A'] }, off)), ['28T09:05 ready', '28T09:15 trade']);
});
import { bhavDate, parseBhav } from '../bhav.js'; import { dropCopies } from '../../tools/lib.mjs';
test('a holiday saved as a copy of the day before is recognised and removed', () => {
  const csv = 'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER\nAAA, EQ, 24-Dec-2026, 1, 2, 3, 1, 2, 2, 2, 100, 5, 9, 50, 50.00\n'; assert.equal(bhavDate(csv), '2026-12-24'); assert.equal(parseBhav(csv).length, 1); assert.equal(bhavDate('SYMBOL,SERIES\nA,EQ'), null);
  const day = s => Array.from({ length: 60 }, (_, i) => [`S${i}`, 100 + i + s, 105 + i, 95 + i, 101 + i + s, 1000 + i, 1, 40]), store = { days: { '2026-12-23': day(0), '2026-12-24': day(1), '2026-12-25': day(1), '2026-12-28': day(2) } }; store.days['2026-12-28'][0] = store.days['2026-12-24'][0]; assert.deepEqual(dropCopies(store), ['2026-12-25']); assert.deepEqual(Object.keys(store.days), ['2026-12-23', '2026-12-24', '2026-12-28']);
});

// ---------- never buy into a crash (TFCILTD, 30 and 31 December 2026)
import { unsafe, crashed } from '../night.js'; import { dontBuy, makeNight } from '../../web/night.js'; import { stuckLow } from '../dip.js'; import { Book } from '../feed.js'; import { parseTicks } from '../stream.js';
test('crash check: two-day fall, lower limit, no buyers; ordinary falls pass', () => {
  assert.equal(unsafe({ c: 99.9, l: 99.9, pc: 124.87, pc2: 155.55 }), 'crash'); assert.equal(unsafe({ c: 92, l: 88, pc: 95, pc2: 110 }), 'crash'); assert.equal(unsafe({ c: 85, l: 84, pc: 100 }), 'crash');
  assert.equal(unsafe({ c: 95, l: 95, pc: 100, pc2: 100 }), 'limit'); assert.equal(unsafe({ c: 95, l: 90, pc: 100, pc2: 100, noBid: true }), 'limit'); assert.equal(unsafe({ c: 95, l: 93, pc: 100, pc2: 100 }), null); assert.equal(unsafe({ c: 98, l: 98, pc: 100, pc2: 100, noBid: true }), null); assert.equal(unsafe({ c: null, pc: 100 }), null);
  const b = [[100, 100, 100, 100], [100, 100, 80, 80], [80, 82, 78, 80], [80, 82, 79, 81]].map(([o, h, l, c]) => ({ o, h, l, c })); assert.deepEqual([1, 2, 3].map(p => crashed(b, p)), [false, true, false]);
});
test('paper record: sold in the morning, not bought back in the crash, bought later at the full cost', () => {
  const bars = [flat, flat, flat, [101, 101, 80, 80], [70, 71, 64, 64], [64, 66, 63, 65], [65, 66, 64, 65]], g = go(bars, { avoid: crashed }), q = (1 - C) / 100, cash = q * 101 * (1 - C), old = go(bars);
  near((1 - C) * (1 + g.x[3]), cash); near(g.x[4], 0); near(g.x[5], 0); /* 65 is still 19% below 80 */ near((1 - C) * (1 + g.x[3]) * (1 + g.x[6]), cash - q * 65 * C); assert.ok(old.x[3] < -0.01 || old.x[4] < -0.1, 'without the rule the second fall is taken'); assert.equal(g.x.state.hold.get(0).back, 0);
});
test('no buyers is read from the order book; a real offer clears it; a limit-down opening is not a big-drop purchase', () => {
  const p = new ArrayBuffer(2 + 2 + 184), v = new DataView(p); v.setUint16(0, 1); v.setUint16(2, 184); v.setUint32(4, 7); v.setUint32(8, 9960); v.setUint32(4 + 128, 9960); assert.deepEqual(parseTicks(p), [[7, 99.6, [0, 99.6]]]);
  const k = new Book(); k.set('A', 99.6, 1000); k.depth('A', 0, 99.6, 1000); assert.equal(k.noBuyers('A', 2000), true); assert.equal(k.offers('A', 2000), null); assert.equal(k.noBuyers('A', 20000), false); k.depth('A', 99, 99.6, 3000); assert.equal(k.noBuyers('A', 3000), false); assert.deepEqual(k.offers('A', 3000), { bid: 99, ask: 99.6 });
  assert.equal(stuckLow({ o: 80, h: 80, l: 80, c: 80 }, 100), true); assert.equal(stuckLow({ o: 80, h: 81, l: 79, c: 80 }, 100), false); assert.equal(stuckLow({ o: 93, h: 93, l: 93, c: 93 }, 100), false);
});
test('screen: the crashed share is under Do not buy and stays there; the rest are still bought back', () => {
  const E = (tag, cls, text) => ({ tag, cls, kids: [], own: text ?? '', set textContent(v) { this.own = v; this.kids = []; }, get textContent() { return this.own + this.kids.map(k => k.textContent ?? k).join(' '); }, append(...a) { this.kids.push(...a); }, addEventListener() {} });
  globalThis.document ??= { activeElement: null }; const n = makeNight({ el: E, f: x => (x == null ? '' : String(x)), inr: x => '₹' + Math.round(x), sgn: String, p1: String, dm: String, dayLabel: String, getPort: () => 100000, portInput: () => E('p'), planPick: () => null, howTo: () => [] });
  const P = { ...plan, day: '2026-12-30', out: [], hold: [hold('TFCILTD', 124.87, { prev: 155.55 }), hold('AAA', 100, { prev: 100 })] }, st = o => ({ now: at(31, 15, 20), feed: 'LIVE', night: { plan: P, opens: { TFCILTD: [125.15, 124.87], AAA: [101, 100] }, ltp: { TFCILTD: 99.9, AAA: 100.5 }, lows: { TFCILTD: 99.9, AAA: 99 }, noBid: [], ...o } });
  assert.equal(dontBuy(P.hold[0], st().night), 'crash'); n.render(st(), true); let t = n.sec.textContent; assert.match(t, /Do not buy.*TFCILTD.*Skip/s); assert.match(t, /Buy 1 at market/); assert.match(t, /AAA.*Buy back/s); assert.doesNotMatch(t, /Not checked/);
  n.render(st({ ltp: { TFCILTD: 140, AAA: 100.5 } }), true); assert.match(n.sec.textContent, /Do not buy.*TFCILTD/s, 'stays out for the day'); n.render(st({ ltp: { TFCILTD: 99.9 }, lows: { TFCILTD: 99.9 } }), true); assert.match(n.sec.textContent, /Not checked for a crash, no live price: AAA/);
  n.render({ ...st(), now: at(31, 11, 0) }, true); assert.match(n.sec.textContent, /Do not buy back/);
});
