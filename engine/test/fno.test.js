import test from 'node:test'; import assert from 'node:assert/strict';
import { bs, impliedVol, delta, parseScriptMaster, chooseContract, optionLevels, mirror, parseExpiry } from '../fno.js';
import { createEngine } from '../index.js'; import { makeUniverse } from '../sim.js'; import { qtyFor, tradePnl } from '../../web/pnl.js';
const Y = 365 * 864e5;
test('Black-Scholes: put-call parity, IV round-trip, delta signs', () => {
  const S = 1000, K = 1010, T = 10 / 365, v = 0.28, c = bs('CE', S, K, T, v), p = bs('PE', S, K, T, v);
  assert.ok(Math.abs(c - p - (S - K * Math.exp(-0.065 * T))) < 1e-9);
  assert.ok(Math.abs(impliedVol('CE', c, S, K, T) - v) < 1e-4); assert.ok(Math.abs(impliedVol('PE', p, S, K, T) - v) < 1e-4);
  assert.ok(delta('CE', S, K, T, v) > 0.3 && delta('CE', S, K, T, v) < 0.6); assert.ok(delta('PE', S, K, T, v) < 0);
  assert.equal(impliedVol('CE', 1200, S, K, T), null); // premium above the stock price is impossible
});
test('scrip master parsing and contract choice (ATM, nearest expiry with >=3 days)', () => {
  const csv = 'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange\n' +
    '1,1,TCS26DEC4200CE,TCS,0,2026-12-08,4200,0.05,175,CE,NFO-OPT,NFO\n2,2,TCS26DEC4200PE,TCS,0,2026-12-08,4200,0.05,175,PE,NFO-OPT,NFO\n' +
    '3,3,TCS26DEC4250CE,TCS,0,2026-12-29,4250,0.05,175,CE,NFO-OPT,NFO\n4,4,TCS26DEC4200CE2,TCS,0,2026-12-29,4200,0.05,175,CE,NFO-OPT,NFO\n' +
    '5,5,TCS-EQ,TCS,0,,0,0.05,1,EQ,NSE,NSE\n6,6,TCS26DECFUT,TCS,0,2026-12-29,0,0.05,175,FUT,NFO-FUT,NFO\n';
  const m = parseScriptMaster(csv); assert.equal(m.get('TCS').length, 4);
  const now = Date.UTC(2026, 11, 4, 4, 0); // Dec 4: Dec 8 expiry has <3 days? 4 days -> allowed
  assert.equal(chooseContract(m.get('TCS'), 'CE', 4230, now).ts, 'TCS26DEC4200CE');
  assert.equal(chooseContract(m.get('TCS'), 'CE', 4230, Date.UTC(2026, 11, 6, 4, 0)).ts, 'TCS26DEC4250CE'); // Dec 8 too close -> next expiry, nearest strike
  assert.equal(parseExpiry('30-Dec-2026'), Date.UTC(2026, 11, 30, 10)); assert.equal(parseExpiry('30DEC26'), Date.UTC(2026, 11, 30, 10));
});
test('premium levels ordered, loss capped at 35%, puts mirror the view', () => {
  const now = Date.UTC(2026, 11, 4, 4, 0), exp = now + 7 * 864e5, S = 1000, prem = bs('CE', S, 1000, 7 / 365, 0.3);
  const ce = optionLevels({ type: 'CE', spot: S, strike: 1000, expiry: exp, premium: prem, uTarget: 1015, uStop: 993, now });
  assert.ok(ce.stop < ce.buy && ce.buy < ce.target && ce.stop >= ce.buy * 0.65 - 0.05);
  const pp = bs('PE', S, 1000, 7 / 365, 0.3), pe = optionLevels({ type: 'PE', spot: S, strike: 1000, expiry: exp, premium: pp, uTarget: 985, uStop: 1007, now });
  assert.ok(pe.stop < pe.buy && pe.buy < pe.target);
  const crash = optionLevels({ type: 'CE', spot: S, strike: 1000, expiry: exp, premium: prem, uTarget: 1015, uStop: 900, now }); assert.ok(Math.abs(crash.stop - Math.ceil(prem * 0.65 * 20) / 20) < 0.051);
  assert.deepEqual(mirror({ trend: 0.5, valuation: 0.2, rsiZone: 0.9 }), { ...mirror({}), trend: -0.5, valuation: 0.2, rsiZone: 0 });
});
test('P/L in whole lots', () => { assert.equal(qtyFor(20, 10000, 500), 500); assert.equal(qtyFor(20, 30000, 500), 1500); assert.equal(qtyFor(80, 10000, 500), 500);
  const r = tradePnl({ kind: 'FNO', buy: 20, exit: 26, lot: 500, status: 'WON' }, 10000); assert.ok(Math.abs(r.pnl - (500 * 6 - 500 * 20 * 0.01)) < 1e-9); });
test('demo engine issues F&O picks with lots and expiry', async () => {
  const e = createEngine({ mode: 'demo' }); await e._cycle(); const f = e.getState().picks.filter(p => p.kind === 'FNO');
  assert.ok(f.length > 0, 'no F&O picks'); for (const p of f) { assert.ok(p.lot > 0 && p.expiry > 0 && /\b(CE|PE)$/.test(p.name)); assert.ok(p.stop < p.buy && p.buy < p.target); }
});
test('live F&O: real scrip master + real option quotes only; nothing without a feed', async () => {
  const u = makeUniverse(60, 8, 300).map(s => ({ ...s, turnover: 5e8 })), t0 = Date.UTC(2026, 11, 4, 4, 5), exp = '2026-12-29';
  let csv = 'tradingsymbol,name,expiry,strike,lot_size,instrument_type,exchange\n';
  for (const s of u.slice(0, 40)) { const px = s.daily.at(-1).c, step = px > 500 ? 10 : 1, b = Math.round(px / step) * step; for (let i = -3; i <= 3; i++) for (const ty of ['CE', 'PE']) csv += `${s.symbol}X${b + i * step}${ty},${s.symbol},${exp},${b + i * step},250,${ty},NFO\n`; }
  const T = (Date.parse(exp) + 10 * 3600e3 - t0) / Y, quoted = new Map(u.map(s => { const p = s.daily.at(-1).c; return [s.symbol, { o: p * 1.003, h: p * 1.012, l: p * 1.001, c: p * 1.011 }]; }));
  const feed = { scriptMaster: async () => csv, ohlc: async syms => new Map(syms.filter(s => quoted.has(s)).map(s => [s, quoted.get(s)])),
    poll: async (keys, book, now) => { for (const k of keys) { if (!k.startsWith('NFO:')) continue; const ts = k.slice(4), und = ts.split('X')[0], K = +ts.slice(und.length + 1, -2), ty = ts.slice(-2); book.set(k, Math.round(bs(ty, quoted.get(und).c, K, T, 0.32) * 20) / 20, now); } } };
  const e = createEngine({ mode: 'live', provider: async () => u, feed, now: () => t0, store: { get: k => (k === 'showUnproven' ? true : undefined), set() {} }, dataBases: ['/x/'] });
  await e._cycle(); const f = e._picks().filter(p => p.kind === 'FNO'); assert.ok(f.length > 0, 'no live F&O picks');
  const off = createEngine({ mode: 'live', provider: async () => u, feed, now: () => t0, store: { get: () => undefined, set() {} }, dataBases: ['/x/'] }); await off._cycle(); assert.equal(off._picks().filter(p => p.kind !== 'SWING').length, 0, 'a new phone never shows unproven day trades'); assert.equal(off.getState().dayTrade.INTRADAY.paused, true);
  for (const p of f) { assert.ok(p.symbol.startsWith('NFO:')); assert.equal(p.lot, 250); assert.equal(p.filled, false, 'waits for its trigger'); assert.ok(p.trigger > 0 && p.cancel > 0 && p.maxBuy >= p.buy); }
  const e2 = createEngine({ mode: 'live', provider: async () => u, feed: null, now: () => t0, store: { get: () => undefined, set() {} }, dataBases: ['/x/'] });
  await e2._cycle(); assert.equal(e2._picks().filter(p => p.kind === 'FNO').length, 0);
});
