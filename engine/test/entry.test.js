import test from 'node:test'; import assert from 'node:assert/strict';
import { bs, tickStep, optionLevels, entryPlan, entryState, plausible, parseScriptMaster, MIN_RR } from '../fno.js'; import { Book } from '../feed.js'; import { parseTicks } from '../stream.js'; import { createEngine } from '../index.js'; import { makeUniverse } from '../sim.js'; import { optionNote } from '../../web/fnonote.js'; import { alertFor } from '../../web/notify.js';
const EXP = Date.UTC(2027, 0, 25, 10), at = (h, m) => Date.UTC(2026, 11, 30, h, m) - 19800000, Y = 365 * 864e5;
test('price step comes from the contract: 1 paisa options keep their real price', () => {
  assert.deepEqual([tickStep('0.01'), tickStep('0.05'), tickStep('1'), tickStep('5'), tickStep(''), tickStep(undefined)], [0.01, 0.05, 0.01, 0.05, 0.05, 0.05]);
  const m = parseScriptMaster('tradingsymbol,name,expiry,strike,tick_size,lot_size,instrument_type,exchange\nX147.5PE,X,2027-01-25,147.5,0.01,3600,PE,NFO\n'); assert.equal(m.get('X')[0].step, 0.01);
  assert.equal(optionLevels({ type: 'PE', spot: 147.9, strike: 147.5, expiry: EXP, premium: 3.93, uTarget: 142.2, uStop: 150.7, now: at(9, 35), step: 0.01 }).buy, 3.93);
});
test('trigger: put below the morning low, call above the high; wrong way cancels; too late is missed', () => {
  const pe = entryPlan('PE', { h: 152.74, l: 146.38 }, 4.76); assert.deepEqual(pe, { trigger: 146.14, cancel: 152.74 });
  assert.deepEqual([147.9, 146.1, 143, 153].map(s => entryState('PE', s, pe, 4.76)), ['WAIT', 'GO', 'MISSED', 'CANCEL']);
  const ce = entryPlan('CE', { h: 100, l: 98 }, 2); assert.deepEqual([99, 100.2, 102, 97].map(s => entryState('CE', s, ce, 2)), ['WAIT', 'GO', 'MISSED', 'CANCEL']);
});
test('highest price to pay keeps the reward at 1.5 times the risk', () => { const o = optionLevels({ type: 'PE', spot: 146.1, strike: 147.5, expiry: EXP, premium: 4.6, uTarget: 140.4, uStop: 149, now: at(10, 0), step: 0.01 }); assert.ok(Math.abs((o.target - o.maxBuy) / (o.maxBuy - o.stop) - MIN_RR) < 0.05); });
test('an old option price that no longer fits the share is refused', () => {
  const daily = Array.from({ length: 40 }, (_, i) => ({ c: 150 * (1 + (i % 2 ? 0.01 : -0.01)) })), T = (EXP - at(9, 35)) / Y, k = { type: 'PE', strike: 147.5, expiry: EXP, now: at(9, 35), daily };
  assert.equal(plausible({ ...k, spot: 147.9, premium: bs('PE', 147.9, 147.5, T, 0.3) }), true); assert.equal(plausible({ ...k, spot: 141, premium: 3.9 }), false);
});
test('book: asking again for the same price does not make it new; offers expire', () => {
  const b = new Book(); b.set('A', 3.93, 1000); b.set('A', 3.93, 400000); assert.equal(b.movedAt('A'), 1000); b.push('A', 3.95, 500000); assert.equal(b.movedAt('A'), 500000);
  b.depth('A', 3.9, 4, 500000); assert.deepEqual(b.offers('A', 510000), { bid: 3.9, ask: 4 }); assert.equal(b.offers('A', 520000), null);
});
test('stream: best buy and sell offer are read from full packets', () => { for (const len of [184, 200]) { const v = new DataView(new ArrayBuffer(4 + len)); v.setUint16(0, 1); v.setUint16(2, len); v.setUint32(4, 77); v.setUint32(8, 393); v.setUint32(4 + 68, 390); v.setUint32(4 + 128, 400); assert.deepEqual(parseTicks(v.buffer), [[77, 3.93, [3.9, 4]]]); } });

const pick = { id: 'o', symbol: 'NFO:X', name: 'BANDHANBNK 147.5 PE', underlying: 'BANDHANBNK', side: 'PE', kind: 'FNO', brainKey: 'FNO_PE', day: '2026-12-30', strike: 147.5, step: 0.01, atr: 4.76, trigger: 146.14, cancel: 152.74, filled: false, buy: 4.6, maxBuy: 4.8, target: 7, stop: 3.4, lot: 3600, expiry: EXP, status: 'OPEN', x: {} };
function rig(t0 = at(9, 40)) {
  const px = { BANDHANBNK: 147.5, 'NFO:X': 3.95 }, c = { t: t0, ask: null }, ev = [], st = new Map(Object.entries({ picks: [{ ...pick, openedAt: t0 }], showUnproven: true, locks: { FNO: '2026-12-30', INTRADAY: '2026-12-30', DIP: '2026-12-30', SWING: '2026-12-30' } }));
  const asked = new Set(), feed = { poll: async (s, b, t) => { for (const x of s) { asked.add(x); if (px[x]) b.set(x, px[x], t); } }, ohlc: async () => new Map() };
  const e = createEngine({ mode: 'live', provider: async () => makeUniverse(30, 3, 300), feed, now: () => c.t, store: { get: k => structuredClone(st.get(k)), set: (k, v) => st.set(k, structuredClone(v)) }, dataBases: ['/x/'] }); e.onEvent(x => ev.push(x));
  return { e, px, ev, asked, c, go: async (ms = 6000) => { c.t += ms; await e._cycle(); }, p: () => e._picks()[0], h: () => st.get('history')?.at(-1) };
}
test('option pick waits, then is bought at the live price when the share breaks its level, with one alert', async () => {
  const r = rig(); await r.go(); assert.ok(r.asked.has('BANDHANBNK')); assert.equal(r.p().filled, false); assert.equal(r.ev.length, 0); assert.equal(r.e.getState().picks[0].waiting, true); assert.equal(r.e.getState().picks[0].spot, 147.5);
  r.px['NFO:X'] = 2; await r.go(); assert.equal(r.p()?.status, 'OPEN', 'the stop cannot hit before it is bought');
  r.px.BANDHANBNK = 146.1; r.px['NFO:X'] = 4.63; await r.go(); const p = r.p(); assert.equal(p.filled, true); assert.equal(p.buy, 4.63); assert.ok(p.stop < 4.63 && p.target > 4.63 && p.maxBuy >= p.buy); assert.deepEqual(r.ev.map(x => x.type), ['TRIGGER']);
  const [t, b] = alertFor(r.ev[0]); assert.match(t, /trigger hit, on paper/); assert.match(b, /not above/); await r.go(); assert.equal(r.ev.length, 1);
  r.px['NFO:X'] = p.stop - 0.05; await r.go(); assert.equal(r.h().status, 'LOST');
});
test('a stuck option price is never bought; it is bought once the price moves', async () => {
  const r = rig(); await r.go(); for (let i = 0; i < 20; i++) await r.go(12000); r.px.BANDHANBNK = 146.1; await r.go(); assert.equal(r.p().filled, false); assert.equal(r.e.getState().picks[0].held, 'option price is stuck'); r.px['NFO:X'] = 4.63; await r.go(); assert.equal(r.p().filled, true);
});
test('wide offers are refused, a fair asking price is what gets paid', async () => {
  const r = rig(); await r.go(); r.px.BANDHANBNK = 146.1; r.px['NFO:X'] = 4.6; r.e._book.depth('NFO:X', 4, 5, r.c.t + 6000); await r.go(); assert.equal(r.p().filled, false); assert.match(r.p().hold0, /far apart/); r.e._book.depth('NFO:X', 4.6, 4.68, r.c.t + 6000); await r.go(); assert.equal(r.p().buy, 4.68);
});
test('cancelled when the share goes the other way, runs away, or time is up; nothing is learned or counted', async () => {
  for (const [s, why, n] of [[153, /other way/, 1], [143.5, /too far/, 1]]) { const r = rig(); await r.go(); r.px.BANDHANBNK = s; await r.go(); assert.equal(r.h().status, 'SKIPPED'); assert.match(r.h().why, why); assert.equal(r.h().exit, null); assert.equal(r.ev.length, n); assert.match(alertFor(r.ev[0])[0], /do not buy/); }
  const r = rig(at(13, 59)); await r.go(); await r.go(120000); assert.equal(r.h().status, 'SKIPPED'); assert.equal(r.ev.length, 0);
});
test('picks saved by the older app version keep working without a trigger', async () => { const r = rig(); Object.assign(r.p(), { trigger: undefined, filled: undefined }); await r.go(); r.px['NFO:X'] = 7.2; await r.go(); assert.equal(r.h().status, 'WON'); });
test('note under the pick: what to do, cost and loss of one lot, old price', () => {
  const now = at(9, 50), o = { amt: 10000, now, open: true }, w = optionNote({ ...pick, waiting: true, spot: 147.46, movedAt: at(9, 33) }, o).map(x => x[1]).join(' '); assert.match(w, /Wait\. Buy only when BANDHANBNK goes below 146\.14 \(now 147\.46\)/); assert.match(w, /about ₹16,560 and loses about ₹4,320/); assert.match(w, /more than your ₹10,000/); assert.match(w, /not changed since 9:33/i);
  const b = optionNote({ ...pick, bid: 4.55, ask: 4.6 }, { ...o, amt: 20000 }); assert.match(b[0][1], /Do not pay more than 4\.80\. Sell by 3 pm/); assert.equal(b[1][0], 'm'); assert.match(b[2][1], /Buyers 4\.55, sellers 4\.60/);
});

test('picks on the same side come from different sectors', async () => {
  const u = makeUniverse(60, 8, 300).map((s, i) => ({ ...s, turnover: 5e8, sector: i % 2 ? 'Financial Services' : 'IT' })), t0 = Date.UTC(2026, 11, 4, 4, 5), exp = '2026-12-29', q = new Map(u.map(s => { const p = s.daily.at(-1).c; return [s.symbol, { o: p * 1.003, h: p * 1.012, l: p * 1.001, c: p * 1.011 }]; }));
  let csv = 'tradingsymbol,name,expiry,strike,lot_size,instrument_type,exchange\n'; for (const s of u) { const px = s.daily.at(-1).c, st = px > 500 ? 10 : 1, b = Math.round(px / st) * st; for (let i = -3; i <= 3; i++) for (const ty of ['CE', 'PE']) csv += `${s.symbol}X${b + i * st}${ty},${s.symbol},${exp},${b + i * st},250,${ty},NFO\n`; }
  const T = (Date.parse(exp) + 36e6 - t0) / Y, prem = k => { const ts = k.slice(4), und = ts.split('X')[0]; return Math.round(bs(ts.slice(-2), q.get(und).c, +ts.slice(und.length + 1, -2), T, 0.32) * 20) / 20; };
  const run = async traded => { const feed = { scriptMaster: async () => csv, ohlc: async s => new Map(s.flatMap(x => (q.has(x) ? [[x, q.get(x)]] : x.startsWith('NFO:') && traded(x) ? [[x, { o: 1, h: 1, l: 1, c: 1 }]] : []))), poll: async (ks, b, n) => { for (const k of ks) if (k.startsWith('NFO:')) b.set(k, prem(k), n); } };
    const e = createEngine({ mode: 'live', provider: async () => u, feed, now: () => t0, store: { get: k => (k === 'showUnproven' ? true : undefined), set() {} }, dataBases: ['/x/'] }); await e._cycle(); return e._picks().filter(p => p.kind === 'FNO'); };
  const f = await run(() => true), keys = f.map(p => p.side + p.sector); assert.ok(f.length > 0); assert.equal(new Set(keys).size, keys.length);
  const first = f[0].symbol, g = await run(k => k !== first); assert.ok(!g.some(p => p.symbol === first), 'a contract with no trade today is left out');
});
