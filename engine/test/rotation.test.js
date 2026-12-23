import test from 'node:test'; import assert from 'node:assert/strict'; import { indexDates, rankMomentum, runRotation, ROT } from '../rotation.js';
const N = 420, mk = (symbol, drift, end = N, v = 1e6) => { const bars = [], di = []; let p = 100; for (let i = 0; i < end; i++) { const o = p; p *= 1 + drift + (i % 2 ? 0.004 : -0.004); bars.push({ o, h: Math.max(o, p) * 1.001, l: Math.min(o, p) * 0.999, c: p, v }); di.push(i); } return { symbol, bars, di: Int32Array.from(di) }; };
const cfg = { ...ROT, uni: 30, n: 3 }, uni = () => indexDates([...Array.from({ length: 30 }, (_, i) => mk('S' + i, (i - 15) * 1e-4)), mk('TINY', 0.01, N, 1)], N);
test('rotation: buys the strongest liquid stocks at the next open, keeps them while they stay strong, never uses future prices', () => {
  const S = uni(), r = runRotation(S, { a: 260, b: N - 1, cfg }); assert.deepEqual([...r.hold.keys()].map(k => S[k].symbol).sort(), ['S27', 'S28', 'S29']); assert.equal(r.trades.length, 0); assert.ok(r.eq.at(-1) > 1);
  assert.equal([...r.hold.values()][0].d, 261); const cut = S.map(s => ({ ...s, bars: s.bars.slice(0, 301), at: s.at.map((x, d) => (d <= 300 ? x : -1)) })); assert.deepEqual(rankMomentum(cut, 300, cfg).map(x => x.k), rankMomentum(S, 300, cfg).map(x => x.k));
});
test('rotation: a holding that stops trading takes the -20% haircut; circuit-locked days cannot be bought', () => {
  const S = indexDates([mk('DEAD', 0.003, 300), ...Array.from({ length: 6 }, (_, i) => mk('S' + i, i * 1e-4))], N), r = runRotation(S, { a: 260, b: N - 1, cfg: { ...cfg, uni: 7 } }), t = r.trades.find(x => S[x.k].symbol === 'DEAD'); assert.ok(t); assert.ok(t.ret < 0.13 * 0.8 + 0.01);
  const at = (s, d, f) => { const b = s.bars[d], c = s.bars[d - 1].c * f; b.o = b.h = b.l = b.c = c; };
  let L = uni(); for (const s of L) at(s, 261, 1.05); assert.equal(runRotation(L, { a: 260, b: 262, cfg }).hold.size, 0, 'locked up: no sellers, cannot buy');
  L = uni(); at(L[29], 261, 0.8); const q = runRotation(L, { a: 260, b: 262, cfg }); assert.ok(q.hold.has(29), 'locked down can be bought: a crash after the signal must not be dodged (RATNAVEER, 23 Dec 2026)');
  L = uni(); const pick = (S, d) => (d < 281 ? [29, 28, 27] : [1, 2, 3]).map((k, i) => ({ k, p: S[k].at[d], to: 1e9, score: -i })); at(L[29], 282, 0.95); at(L[29], 283, 0.95); const z = runRotation(L, { a: 260, b: 290, cfg: { ...cfg, keep: 1 }, pick }), o = z.trades.find(x => x.k === 29); assert.equal(o.out, 284, 'locked down cannot be sold: sold on the first day it trades');
});
test('gold mix: weights reset at each review, cost only on what moves, no gold data = cash', async () => {
  const { mixSleeves } = await import('../rotation.js'), x = Array(42).fill(0.01), z = Array(42).fill(0), eq = v => v.reduce((p, r) => p * (1 + r), 1);
  assert.ok(Math.abs(eq(mixSleeves(x, x)) / 1.01 ** 42 - 1) < 1e-9); const one = 0.7 * 1.01 ** 21 + 0.3, m = eq(mixSleeves(x, z)); assert.ok(m < one * one && m > one * one * 0.999); assert.ok(eq(mixSleeves(x, Array(42).fill(NaN))) === m);
});
