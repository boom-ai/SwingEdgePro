import test from 'node:test'; import assert from 'node:assert/strict';
import { createEngine, looksClosed, sessionOf } from '../index.js'; import { makeUniverse } from '../sim.js'; import { resolveEntry } from '../ledger.js'; import { resolvePlan, laneFails } from '../../tools/swingplan.mjs'; import { tradeFromSignal } from '../backtest.js';
const D = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) - (h || mi ? 19800000 : 0), bar = (t, o, h, l, c) => ({ t, o, h, l, c, v: 1e6 });
const mk = ({ picks, bars, now, feed = {}, kv = {} }) => { const st = new Map([['picks', picks], ...Object.entries(kv)]), polled = [];
  const f = { poll: async (s, book, t) => { polled.push(...s); for (const [k, v] of Object.entries(feed.px ?? {})) book.set(k, v, t); }, ohlc: async () => feed.ohlc ?? new Map(), scriptMaster: async () => '', historical: async () => [], ...feed };
  const u = [...makeUniverse(30, 3, 300), { symbol: 'ABC', name: 'ABC', sector: 'NA', turnover: 1e9, daily: bars }];
  return { e: createEngine({ mode: 'live', provider: async () => u, feed: f, now: () => now, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] }), st }; };
const base = { id: '2026-12-07:ABC', symbol: 'ABC', kind: 'SWING', day: '2026-12-07', buy: 100, stop: 90, target: null, hold: 3, plan: true, x: {}, status: 'OPEN', refClose: 100, rebased: true };
const lab = { labResult: { days: 265, results: {} } }; // intraday paused by the lab

test('swing trades still time-exit while intraday is paused (daily bars load for open swing picks)', async () => {
  const bars = [bar(D(2026, 12, 7), 100, 101, 99, 100), bar(D(2026, 12, 8), 100, 103, 99, 102), bar(D(2026, 12, 9), 102, 104, 101, 103), bar(D(2026, 12, 10), 103, 106, 102, 105)];
  const { e } = mk({ picks: [structuredClone(base)], bars, now: D(2026, 12, 11, 10, 0), feed: { px: { ABC: 106 } }, kv: lab }); await e._cycle();
  const h = e.getState().history.find(x => x.symbol === 'ABC'); assert.equal(h.status, 'EXPIRED'); assert.equal(h.exit, 105);
});
test('a split during a swing trade is not a stop hit: live guard waits, nightly bars rescale the pick', async () => {
  const p = { ...structuredClone(base), hold: 10, lastPx: 104, lastT: D(2026, 12, 9, 15, 0) }, half = [bar(D(2026, 12, 7), 50, 50.5, 49.5, 50), bar(D(2026, 12, 8), 50, 51, 49.6, 51), bar(D(2026, 12, 9), 51, 52.2, 50.8, 52)];
  const raw = [bar(D(2026, 12, 7), 100, 101, 99, 100), bar(D(2026, 12, 8), 100, 102, 99, 102), bar(D(2026, 12, 9), 102, 104.4, 101.6, 104)];
  const a = mk({ picks: [structuredClone(p)], bars: raw, now: D(2026, 12, 10, 10, 0), feed: { px: { ABC: 52 } }, kv: lab }); await a.e._cycle();
  assert.equal(a.e.getState().picks[0].splitWait, true); assert.equal(a.e.getState().history.length, 0);
  const b = mk({ picks: [structuredClone(p)], bars: half, now: D(2026, 12, 10, 21, 0), kv: lab }); await b.e._cycle(); const q = b.e.getState().picks[0]; assert.equal(q.buy, 50); assert.equal(q.stop, 45);
});
test('plan pick never seen live enters at the next open, or is skipped if it gapped away', async () => {
  const mkp = o => [bar(D(2026, 12, 7), 100, 101, 99, 100), bar(D(2026, 12, 8), o, o + 2, o - 1, o + 1)], p = { ...structuredClone(base), hold: 10, rebased: false };
  const a = mk({ picks: [structuredClone(p)], bars: mkp(103), now: D(2026, 12, 8, 21, 0), kv: lab }); await a.e._cycle(); assert.equal(a.e.getState().picks[0].buy, 103); assert.equal(a.e.getState().picks[0].stop, 93);
  const b = mk({ picks: [structuredClone(p)], bars: mkp(108), now: D(2026, 12, 8, 21, 0), kv: lab }); await b.e._cycle(); assert.equal(b.e.getState().history[0].status, 'SKIPPED');
});
test('exchange holidays: Christmas is closed; stale quotes on any weekday issue no intraday picks', async () => {
  assert.equal(sessionOf(D(2026, 12, 25, 11, 0)), 'CLOSED'); assert.equal(sessionOf(D(2026, 12, 24, 11, 0)), 'OPEN');
  const uni = makeUniverse(30, 3, 300), stale = new Map(uni.map(s => { const b = s.daily.at(-1); return [s.symbol, { o: b.o, h: b.h, l: b.l, c: b.c }]; })), fresh = new Map(uni.map(s => { const b = s.daily.at(-1); return [s.symbol, { o: b.c * 1.004, h: b.c * 1.01, l: b.c, c: b.c * 1.008 }]; }));
  assert.equal(looksClosed(uni, stale), true); assert.equal(looksClosed(uni, fresh), false);
});
test('trailing stop: same result in the app ledger, the nightly plan and the backtest; never applied to earlier days', () => {
  const T = i => D(2026, 11, 2) + i * 864e5, c = [100, 104, 110, 118, 126, 121, 112, 111], bars = c.map((x, i) => bar(T(i), i ? c[i - 1] : 100, Math.max(x, i ? c[i - 1] : 100) + 1, Math.min(x, i ? c[i - 1] : 100) - 1, x));
  const e = { day: new Date(T(0)).toISOString().slice(0, 10), signalClose: 100, risk: 12, atr: 4, trail: 3, tDist: null, hold: 30, turnover: 3e9 }; // 126 - 12 = 114
  const n = resolvePlan(bars, e, T(8)); assert.equal(n.status, 'TRAIL'); assert.equal(n.exit, 114);
  const a = resolveEntry(bars, { day: e.day, buy: 100, stop: 114, stop0: 88, target: null, trail: 3, atr: 4 }, 30, { filled: true }); assert.equal(a.status, 'TRAIL'); assert.equal(a.exit, 114); assert.ok(a.R > 1.1);
  const S = { bars, di: Int32Array.from(bars, (_, i) => i), f: { atr14: bars.map(() => 4), turnover20: bars.map(() => 3e9) } }; assert.equal(tradeFromSignal(S, 0, [3, null, 30, 3], 8).trade.exit, 114);
});
test('nightly plan: split between signal and today is rescaled; a t-value a hair under the bar does not switch a running strategy off', () => {
  const T = i => D(2026, 11, 2) + i * 864e5, bars = [50, 51, 52].map((x, i) => bar(T(i), x, x + 0.5, x - 0.5, x)), r = resolvePlan(bars, { day: '2026-11-02', signalClose: 100, risk: 8, tDist: null, hold: 10, turnover: 3e9 }, T(3));
  assert.equal(r.open, true); assert.equal(r.entry, 51); const c = { meanR: 0.11, nwT: 1.299, pairedT2: 1.6 }, b = { meanR: 0.08, nwT: 1.3, pairedT2: 1.5 }; assert.equal(laneFails(c, b, true).length, 0); assert.equal(laneFails(c, b, false).length, 1);
});
