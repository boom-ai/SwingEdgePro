import test from 'node:test'; import assert from 'node:assert/strict';
import { parseCandle, equityTokens, MStockFeed } from '../feed.js'; import { simulate, runLab } from '../intradaylab.js'; import { makeUniverse, rng } from '../sim.js';
test('candle parsing (both offset styles) and scrip-master tokens', () => {
  assert.equal(parseCandle(['2024-01-01T09:15:00+05', 100, 101, 99, 100.5, 1000]).t, Date.UTC(2024, 0, 1, 9, 15));
  assert.equal(parseCandle(['2024-01-01T15:15:00+05:30', 1, 2, 1, 2, 5]).t, Date.UTC(2024, 0, 1, 15, 15)); assert.equal(parseCandle(['bad']), null);
  const m = equityTokens('instrument_token,exchange_token,tradingsymbol,name,instrument_type,segment,exchange\n2885,11,RELIANCE,RELIANCE,EQ,NSE,NSE\n999,1,NIFTY26DECFUT,NIFTY,FUT,NFO-FUT,NFO\n');
  assert.equal(m.get('RELIANCE'), '2885'); assert.equal(m.has('NIFTY26DECFUT'), false);
});
test('historical request: correct URL (IST times), paced to the data limit', async () => {
  const urls = []; const f = new MStockFeed({ apiKey: 'K', accessToken: 'T', fetchImpl: async (u) => { urls.push(u); return { status: 200, ok: true, json: async () => ({ status: 'success', data: { candles: [['2024-08-02T09:15:00+05', 1, 2, 1, 2, 3]] } }) }; } });
  f.gapMs = 1; const from = Date.UTC(2024, 7, 2, 3, 45), r = await f.historical('NSE', '2885', '15minute', from, from + 3600e3);
  assert.match(urls[0], /historical\/NSE\/2885\/15minute\?from=2024-08-02\+09:15:00&to=2024-08-02\+10:15:00/); assert.equal(r.length, 1); assert.equal(f.gapMs, 1, 'pacing restored');
});
const bar = (d, h, m, o, hi, lo, c) => ({ t: Date.UTC(2026, 0, d, h, m), o, h: hi, l: lo, c, v: 1 });
test('intraday simulation: stop first, target, gap through, 15:15 exit', () => {
  const p = { buy: 100, stop: 99, target: 102 };
  assert.ok(simulate([bar(5, 9, 15, 100, 100, 100, 100), bar(5, 9, 30, 100, 103, 98, 101)], p) < -1, 'stop wins a same-bar tie');
  assert.ok(simulate([bar(5, 9, 15, 100, 100, 100, 100), bar(5, 9, 30, 100, 103, 99.5, 101)], p) > 1.8, 'target minus costs');
  assert.ok(simulate([bar(5, 9, 15, 100, 100, 100, 100), bar(5, 9, 30, 101, 101, 100, 101), bar(5, 15, 15, 100.5, 101, 100, 100.6)], p) < 0.6);
});
function synth(edge, seed) { // 30 stocks, daily history + 15-min bars for 120 days; "edge": strong opening bars tend to keep rising
  const r = rng(seed), u = makeUniverse(30, seed, 400, { bias: 1 }), bars15 = new Map(), daily = new Map();
  for (const s of u) {
    const db = s.daily.map((b, i) => ({ ...b, t: Date.UTC(2025, 0, 1) + i * 864e5 })), ib = []; daily.set(s.symbol, db);
    for (let i = 280; i < 400; i++) { const d = new Date(db[i].t), Y = d.getUTCFullYear(), M = d.getUTCMonth(), D = d.getUTCDate(); let p = db[i - 1].c * (1 + (r() - 0.5) * 0.01);
      const first = (r() - 0.45) * 0.01, drift = edge && first > 0.002 ? 0.0012 : 0;
      for (let k = 0; k < 25; k++) { const mins = 555 + 15 * k, o = p, ret = k === 0 ? first : drift + (r() - 0.5) * 0.004, c = o * (1 + ret); ib.push({ t: Date.UTC(Y, M, D, Math.floor(mins / 60), mins % 60), o, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999, c, v: 1e5 }); p = c; } }
    bars15.set(s.symbol, ib);
  }
  return { stocks: u.map(s => ({ symbol: s.symbol, name: s.symbol, sector: s.sector, turnover: 5e8 })), daily, bars15 };
}
test('lab grid: 6 combos + random baselines; planted edge beats noise; null target holds to 15:15', () => {
  const a = runLab(synth(true, 3)), b = runLab(synth(false, 3));
  assert.equal(Object.keys(a.results).filter(k => !k.startsWith('random')).length, 6); assert.ok(a.days > 100);
  const k = 'opening-range rule | 1 ATR stop, exit 15:15'; assert.ok(a.results[k].trades > 50); assert.ok(a.results[k].meanR > b.results[k].meanR, 'edge raises results');
  assert.equal(b.recommended, undefined); assert.match(b.verdict, /^No intraday setting/);
  assert.ok(simulate([bar(5, 9, 15, 100, 100, 100, 100), bar(5, 9, 30, 100, 130, 99.5, 120), bar(5, 15, 15, 121, 122, 120, 121)], { buy: 100, stop: 99, target: null }) > 20, 'no target: held to the 15:15 exit');
});
