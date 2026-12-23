import test from 'node:test'; import assert from 'node:assert/strict'; import { createEngine } from '../index.js'; import { makeUniverse } from '../sim.js'; import { MStockFeed } from '../feed.js';
const at = (h, m) => Date.UTC(2026, 11, 23, h, m) - 19800000, wait = ms => new Promise(r => setTimeout(r, ms));
test('live prices keep moving while old trades are being replayed, and a bad portfolio symbol cannot block them', async () => {
  let px = 20, polls = 0, hist = 0; const T0 = Date.now(), pick = { id: 'o', symbol: 'NFO:OILPE', name: 'OIL 415 PE', kind: 'FNO', day: '2026-12-23', buy: 20, target: 41, stop: 13, lot: 1400, status: 'OPEN', x: {}, openedAt: at(9, 31) };
  const old = { ...pick, id: 'old', symbol: 'NFO:OLD', day: '2026-12-22', status: 'UNTRACKED', token: '9' }, st = new Map(Object.entries({ picks: [pick], history: [old], labResult: { days: 1, results: {} }, rotation: { day: '2026-12-22', hold: [], buy: [{ symbol: 'GOOD', last: 5 }, { symbol: 'BAD', last: 5 }] } }));
  const feed = { poll: async (s, b, t) => { if (s.includes('BAD')) throw new Error('mStock ltp 400: invalid instrument'); for (const x of s) if (x === 'NFO:OILPE') { polls++; b.set(x, px += 0.05, t); } else b.set(x, 5.1, t); }, ohlc: async () => new Map(), scriptMaster: async () => '', historical: () => { hist++; return new Promise(() => {}); } };
  const e = createEngine({ mode: 'live', provider: async () => makeUniverse(30, 3, 300), feed, now: () => at(9, 45) + Date.now() - T0, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] });
  let upd = 0; e.onUpdate(() => upd++); e.start(); await wait(4700); e.stop(); const s = e.getState();
  assert.ok(hist >= 1, 'replay started and is hanging'); assert.ok(polls >= 3, 'polls ' + polls); assert.ok(upd >= 3); assert.ok(s.picks[0].ltp > 20.1); assert.equal(s.feed, 'LIVE'); assert.equal(s.rotation.buy[0].ltp, 5.1); assert.equal(s.rotation.buy[1].ltp, null);
});
test('a response whose body never arrives times out; candle pacing does not slow quotes', async () => {
  const f = new MStockFeed({ apiKey: 'k', accessToken: 't', fetchImpl: async () => ({ status: 200, ok: true, json: () => new Promise(() => {}), text: async () => '' }) }); f.timeoutMs = 40;
  const t0 = Date.now(); await f.get('ltp', ['A']).then(d => assert.deepEqual(d, {}), () => {}); assert.ok(Date.now() - t0 < 1500);
  const g = new MStockFeed({ apiKey: 'k', accessToken: 't', fetchImpl: async () => ({ status: 200, ok: true, json: async () => ({ status: 'success', data: { candles: [] } }) }) }); const h = [1, 2, 3].map(() => g.historical('NSE', '1', '15minute', 0, 1)); const q0 = Date.now(); await g.get('ltp', ['A']); await g.get('ltp', ['A']); assert.ok(Date.now() - q0 < 600); await Promise.all(h);
});
