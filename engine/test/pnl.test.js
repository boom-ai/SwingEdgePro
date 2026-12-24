import test from 'node:test'; import assert from 'node:assert/strict';
import { summarize, tradePnl, qtyFor } from '../../web/pnl.js';
test('P/L: quantity sizing, net-of-charges realised, unrealised, win rate, daily buckets', () => {
  assert.equal(qtyFor(747.5, 10000), 13); assert.equal(qtyFor(50000, 10000), 1);
  const h = [
    { kind: 'SWING', day: '2026-12-01', buy: 100, exit: 110, status: 'WON' },
    { kind: 'SWING', day: '2026-12-01', buy: 100, exit: 95, status: 'LOST' },
    { kind: 'INTRADAY', day: '2026-12-02', buy: 200, exit: 201, status: 'EXPIRED' },
    { kind: 'SWING', day: '2026-12-02', buy: 100, exit: null, status: 'SKIPPED' },
  ];
  const s = summarize(h, [{ kind: 'SWING', buy: 100, ltp: 102 }], 1000);
  assert.equal(s.n, 3); assert.equal(s.wins, 2);
  assert.ok(Math.abs(s.realised - ((100 - 2.5) + (-50 - 2.5) + (5 - 0.8))) < 1e-9);
  assert.equal(s.unrealised, 20); assert.equal(s.days[0].day, '2026-12-02'); assert.equal(s.swing.n, 2); assert.equal(s.intraday.n, 1);
  assert.equal(tradePnl(h[3], 1000), null);
});
import { sharesFor } from '../../web/pnl.js';
test('portfolio shares round to the nearest whole share and never depend on other stocks', () => {
  assert.equal(sharesFor(7000, 2490), 3); assert.equal(sharesFor(7000, 5249.7), 1); assert.equal(sharesFor(7000, 10400), 1); assert.equal(sharesFor(7000, 12900), 0); assert.equal(sharesFor(7000, 78.21), 90); assert.equal(sharesFor(7000, undefined), 0);
});
