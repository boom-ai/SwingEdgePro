import test from 'node:test'; import assert from 'node:assert/strict'; import { createEngine } from '../index.js'; import { makeUniverse } from '../sim.js'; import { dipPicks, dipOutcome, trustedRows, DIP } from '../dip.js'; import { tradePnl } from '../../web/pnl.js'; import { alertFor } from '../../web/notify.js';
const at = (h, m, s = 0) => Date.UTC(2026, 11, 28, h, m, s) - 19800000, U = makeUniverse(260, 5, 120).map(s => ({ ...s, daily: s.daily.map(b => { const k = 200 / s.daily.at(-1).c; return { ...b, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k }; }) })); // every stock last closed at 200
const day = (gap, drops = {}, o = {}) => new Map(U.map(s => { const g = drops[s.symbol] ?? gap, op = 200 * (1 + g); return [s.symbol, { o: op, h: op * 1.004, l: op * 0.999, c: op * 1.002, pc: 200, ...(o[s.symbol] ?? {}) }]; }));
function rig(quotes, t0, extra = {}) {
  const st = new Map(Object.entries({ labResult: { days: 1, results: {} }, ...extra.store })), px = new Map(), ev = []; let t = t0;
  const feed = { ohlc: async syms => new Map(syms.filter(s => quotes.has(s)).map(s => [s, quotes.get(s)])), poll: async (s, b, n) => { for (const x of s) if (px.has(x)) b.set(x, px.get(x), n); }, scriptMaster: async () => 'tradingsymbol,name,expiry,strike,lot_size,instrument_type,exchange\n', ...extra.feed };
  const e = createEngine({ mode: 'live', provider: async () => U, feed, now: () => t, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'], WS: null }); e.onEvent(x => ev.push(x));
  return { e, st, px, ev, go: async (n) => { t = n; await e._cycle(); }, dip: () => e._picks().filter(p => p.kind === 'DIP') };
}
const big = U.slice().sort((a, b) => b.daily.slice(-20).reduce((s, x) => s + x.c * x.v, 0) - a.daily.slice(-20).reduce((s, x) => s + x.c * x.v, 0)).map(s => s.symbol);
test('big-drop day: buys the biggest gaps at the open, waits for the limit, sells at 3:15', async () => {
  const drops = { [big[0]]: -0.06, [big[1]]: -0.04, [big[2]]: -0.035, [big[3]]: -0.029 }, r = rig(day(-0.012, drops), at(9, 16)); await r.go(at(9, 16));
  assert.deepEqual(r.dip().map(p => p.symbol), [big[0], big[1], big[2]]); assert.equal(r.dip()[0].buy, 188); assert.ok(r.dip()[0].stop < 188); assert.equal(r.ev[0].type, 'NEW'); assert.match(alertFor(r.ev[0])[0], /3 stocks/);
  let s = r.e.getState(); assert.equal(s.dip.today.act, true); assert.ok(s.picks.every(p => p.waiting));
  r.px.set(big[0], 189).set(big[1], 191.5).set(big[2], 193.5); await r.go(at(9, 17)); s = r.e.getState(); const g = k => s.picks.find(p => p.symbol === k); assert.equal(g(big[0]).waiting, true); assert.equal(tradePnl({ ...g(big[0]), status: 'OPEN' }, 10000), null); assert.equal(g(big[1]).waiting, false);
  for (let m = 18; m < 60; m += 3) await r.go(at(9, m)); r.px.set(big[1], 196); for (let m = 0; m < 316; m += 3) await r.go(at(10, m)); // 10:00 to 15:15
  await r.go(at(15, 15)); const h = Object.fromEntries(r.st.get('history').map(x => [x.symbol, x])); assert.equal(h[big[0]].status, 'SKIPPED'); assert.equal(h[big[1]].status, 'EXPIRED'); assert.equal(h[big[1]].exit, 196); assert.ok(h[big[1]].R > 0);
});
test('no trade on an ordinary day, late start, holiday, stale data', async () => {
  let r = rig(day(-0.004, { [big[0]]: -0.07 }), at(9, 16)); await r.go(at(9, 16)); assert.equal(r.dip().length, 0); assert.equal(r.e.getState().dip.today.act, false);
  r = rig(day(-0.02, { [big[0]]: -0.07 }), at(11, 0)); await r.go(at(11, 0)); assert.equal(r.dip().length, 0); assert.equal(r.e.getState().dip.today.late, true);
  const y = new Map(U.map(s => { const b = s.daily.at(-1); return [s.symbol, { o: b.o, h: b.h, l: b.l, c: b.c, pc: 200 }]; })); r = rig(y, at(9, 16)); await r.go(at(9, 16)); assert.equal(r.e.getState().holiday, false); await r.go(at(9, 21)); assert.equal(r.e.getState().holiday, true); assert.equal(r.dip().length, 0);
  const old = day(-0.02); for (const q of old.values()) q.pc = 206; r = rig(old, at(9, 16)); await r.go(at(9, 16)); assert.equal(r.dip().length, 0); await r.go(at(9, 36)); assert.equal(r.e.getState().dip.today.ok, false); // nightly data is a day behind: never act on it
});
test('a stock on its split day is left out; a close that repeats the last price is not trusted as previous close', () => {
  const uni = ['A', 'B', 'C', 'D'].map(symbol => ({ symbol, pc: 200, atr: 4 })), q = new Map([['A', { o: 190, h: 191, l: 189, c: 190, pc: 200 }], ['B', { o: 155, h: 156, l: 154, c: 155, pc: 160 }], ['C', { o: 198, h: 199, l: 197, c: 198, pc: 200 }], ['D', { o: 195, h: 196, l: 194, c: 195, pc: 200 }]]);
  assert.deepEqual(trustedRows(uni, q).rows.map(r => r.symbol), ['A', 'C', 'D']); for (const v of q.values()) v.pc = v.c; const x = trustedRows(uni, q); assert.equal(x.usePc, false); assert.equal(x.rows.length, 4);
});
test('daily-bar outcome used by the test and the nightly record', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`); assert.equal(dipOutcome({ o: 100, h: 104, l: 100, c: 103 }, null, 104, 3), null); near(dipOutcome({ o: 100, h: 104, l: 99, c: 103 }, null, 104, 3), 0.03 - DIP.cost); near(dipOutcome({ o: 100, h: 101, l: 93, c: 100 }, null, 104, 3), -0.06 - DIP.cost - 0.001); near(dipOutcome({ o: 100, h: 101, l: 95, c: 95 }, { o: 90 }, 104, 9), -0.1 - DIP.cost);
  assert.equal(dipPicks([{ o: 99, pc: 100 }, { o: 95, pc: 100 }, { o: 99.8, pc: 100 }]).picks.length, 1);
});
test('a stop hit while the app was closed is found on reopening, not guessed at the exit', async () => {
  const P = { id: 'g', symbol: 'AAA', name: 'AAA', kind: 'INTRADAY', day: '2026-12-28', buy: 100, target: 106, stop: 97, status: 'OPEN', x: {}, openedAt: at(9, 31), lastT: at(9, 50), lastPx: 101 }, bar = (h, m, l, hi) => ({ t: Date.UTC(2026, 11, 28, h, m), o: 100, h: hi, l, c: 100 });
  const csv = 'instrument_token,tradingsymbol,name,expiry,strike,lot_size,instrument_type,segment,exchange\n5,AAA-EQ,AAA,,0,1,EQ,NSE,NSE\n';
  const mk = bars => { const r = rig(new Map(), at(12, 0), { store: { picks: [structuredClone(P)] }, feed: { scriptMaster: async () => csv, historical: async () => bars } }); r.px.set('AAA', 103); return r; };
  let r = mk([bar(9, 45, 99, 102), bar(10, 0, 99, 102), bar(10, 15, 96, 101), bar(10, 30, 99, 108)]); await r.go(at(12, 0)); let h = r.st.get('history')[0]; assert.equal(h.status, 'LOST'); assert.equal(h.exit, 97); assert.equal(r.ev[0].type, 'STOP');
  r = mk([bar(9, 45, 99, 102), bar(10, 0, 99, 102)]); await r.go(at(12, 0)); assert.equal(r.e._picks().length, 1); assert.equal(r.e._picks()[0].gap, null); await r.go(at(12, 1)); assert.equal(r.e._picks()[0].lastPx, 103); // nothing happened meanwhile: carry on live
});
