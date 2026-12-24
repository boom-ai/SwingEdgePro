import test from 'node:test'; import assert from 'node:assert/strict'; import { parseTicks, PriceStream } from '../stream.js'; import { createEngine } from '../index.js'; import { makeUniverse } from '../sim.js';
const frame = (ticks, len = 8) => { const b = new ArrayBuffer(2 + ticks.length * (2 + len)), v = new DataView(b); v.setUint16(0, ticks.length); ticks.forEach(([t, p], i) => { const o = 2 + i * (2 + len); v.setUint16(o, len); v.setUint32(o + 2, t); v.setUint32(o + 6, Math.round(p * 100)); }); return b; }, wait = ms => new Promise(r => setTimeout(r, ms));
class FakeWS { static all = []; constructor(url) { this.url = url; this.out = []; FakeWS.all.push(this); setTimeout(() => this.onopen?.(), 5); } send(m) { this.out.push(m); } close() { this.closed = true; this.onclose?.(); } push(t, len) { this.onmessage?.({ data: frame(t, len) }); } }
test('stream packets: every layout gives token and price; damaged frames are ignored', () => {
  for (const len of [8, 28, 44, 48, 200]) assert.deepEqual(parseTicks(frame([[5633, 29.9], [99, 12850]], len)), [[5633, 29.9], [99, 12850]]); assert.deepEqual(parseTicks(new ArrayBuffer(1)), []); assert.deepEqual(parseTicks(frame([[1, 2]]).slice(0, 7)), []);
});
test('stream logs in, subscribes, changes subscription, reconnects when quiet or closed', async () => {
  FakeWS.all = []; const got = [], s = new PriceStream({ apiKey: 'k', accessToken: 't', WS: FakeWS, onTick: (a, b) => got.push([a, b]) }); s.sync(new Map([[7, 'A']])); await wait(15); const w = FakeWS.all[0];
  assert.deepEqual(w.out, ['LOGIN:t', '{"a":"subscribe","v":[7]}', '{"a":"mode","v":["ltp",[7]]}']); w.push([[7, 10.5], [8, 3]]); assert.deepEqual(got, [['A', 10.5]]); assert.ok(s.live());
  s.sync(new Map([[9, 'B']])); assert.deepEqual(w.out.slice(3), ['{"a":"unsubscribe","v":[7]}', '{"a":"subscribe","v":[9]}', '{"a":"mode","v":["ltp",[9]]}']);
  s.sync(new Map([[9, 'B']]), Date.now() + 25000); assert.ok(w.closed); assert.equal(s.live(), false); s.sync(new Map([[9, 'B']]), Date.now() + 90000); assert.equal(FakeWS.all.length, 2); s.sync(new Map()); assert.ok(FakeWS.all[1].closed);
});
test('engine: pushed prices reach the screen between polls, close trades at the stop, and wild values are refused; without a stream it polls every second', async () => {
  FakeWS.all = []; const at = Date.UTC(2026, 11, 24, 9, 45) - 19800000, T0 = Date.now(), P = { id: 'o', symbol: 'NFO:X', name: 'X PE', kind: 'FNO', day: '2026-12-24', buy: 20, target: 41, stop: 13, lot: 1, token: '77', status: 'OPEN', x: {}, openedAt: at }, st = new Map(Object.entries({ picks: [P], labResult: { days: 1, results: {} } })); let polls = 0;
  const feed = { poll: async (s, b, t) => { polls++; for (const x of s) b.set(x, 20, t); }, ohlc: async () => new Map(), scriptMaster: async () => '', historical: async () => [] };
  const mk = WS => createEngine({ mode: 'live', creds: { apiKey: 'k', accessToken: 't' }, WS, provider: async () => makeUniverse(30, 3, 300), feed, now: () => at + Date.now() - T0, store: { get: k => structuredClone(st.get(k)), set: () => {} }, dataBases: ['/x/'] });
  let e = mk(FakeWS); e.start(); await wait(1200); const w = FakeWS.all[0]; assert.ok(w.out.some(m => m.includes('[77]'))); const p0 = polls; w.push([[77, 21.35]]); await wait(400); assert.equal(e.getState().picks[0].ltp, 21.35); assert.equal(e.getState().streaming, true);
  w.push([[77, 900]]); await wait(400); assert.equal(e.getState().picks[0].ltp, 21.35, 'refused'); await wait(1200); assert.ok(polls - p0 <= 1, 'polling eases off while streaming'); w.push([[77, 12.9]]); await wait(400); assert.equal(e.getState().history.find(h => h.id === 'o').status, 'LOST'); e.stop(); assert.ok(w.closed);
  polls = 0; e = mk(class { constructor() { throw new Error('blocked'); } }); e.start(); await wait(3300); e.stop(); assert.ok(polls >= 3, 'fallback polls ' + polls); assert.equal(e.getState().feed, 'LIVE');
});
