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
  let p = at(0); assert.equal(p.waiting, true); assert.deepEqual(p.in.map(x => x.symbol), ['A', 'B']); near(p.in[0].w, 0.45); assert.equal(p.next, 0);
  p = at(1); assert.deepEqual(p.hold.map(x => [x.symbol, x.last, !!x.fresh]), [['A', 100, true], ['B', 100, true]]); assert.equal(p.next, 20); p = at(2); assert.equal(!!p.hold[0].fresh, false); assert.equal(p.in.length + p.out.length, 0);
  p = at(21); assert.deepEqual(p.out, ['A']); assert.deepEqual(p.in.map(x => x.symbol), ['E']); p = at(22); assert.deepEqual(p.hold.map(x => x.symbol).sort(), ['B', 'E']); assert.deepEqual(p.days[0].in, ['E']); assert.deepEqual(p.days[0].out, ['A']); assert.equal(p.days[0].sold, 1);
  assert.equal(netted({ d: 100 }), false); assert.equal(netted({ d: 55 }), true); assert.equal(netted({ d: null }), true);
});
