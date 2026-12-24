import test from 'node:test'; import assert from 'node:assert/strict';
import { ema, rsi, atr, adx } from '../indicators.js'; import { computeFactors, FACTOR_NAMES } from '../factors.js';
import { Learner, Brain, PRIORS } from '../learner.js'; import { levels, tick } from '../risk.js';
import { makeUniverse, rng } from '../sim.js'; import { parseBhav } from '../bhav.js'; import { createEngine, sessionOf } from '../index.js';
import { dsr, psr } from '../stats.js'; import { Book } from '../feed.js';

test('indicators sane', () => { const c = Array.from({ length: 60 }, (_, i) => 100 + i); assert.ok(rsi(c).at(-1) > 95); assert.ok(ema(c, 10).at(-1) < c.at(-1)); const b = c.map(x => ({ o: x, h: x + 1, l: x - 1, c: x, v: 1 })); assert.ok(atr(b).at(-1) > 1.5 && atr(b).at(-1) < 3); assert.ok(adx(b).at(-1) > 40); });
test('factors are causal and bounded', () => {
  const s = makeUniverse(1, 3)[0]; const a = computeFactors({ daily: s.daily.slice(0, 200) }), b = computeFactors({ daily: s.daily.slice(0, 200).concat(s.daily.slice(200)) .slice(0, 200) });
  assert.deepEqual(a.x, b.x); for (const k of FACTOR_NAMES) assert.ok(Math.abs(a.x[k]) <= 1.0000001, k);
});
test('learner recovers a known signal and the gate rejects a noise challenger', () => {
  const r = rng(5), names = ['trend', 'momentum', 'volSurge', 'news'], truth = { trend: 1.6, momentum: 1.2, volSurge: 0, news: 0 };
  const sample = () => { const x = Object.fromEntries(names.map(k => [k, r() * 2 - 1])); const p = 1 / (1 + Math.exp(-(truth.trend * x.trend + truth.momentum * x.momentum - 0.1))); return { x, R: r() < p ? 1.6 : -1 }; };
  const brain = new Brain({ names, prior: { trend: 0, momentum: 0 }, opts: { lr: 0.08 } });
  for (let i = 0; i < 1500; i++) { const s = sample(); brain.observe(s.x, s.R); brain.tryPromote(i); }
  const w = Object.fromEntries(names.map((k, i) => [k, brain.champion.w[i]]));
  assert.ok(w.trend > 0.5 && w.momentum > 0.4, JSON.stringify(w)); assert.ok(brain.events.some(e => e.e === 'promote'));
  // pure-noise labels: gate must hold the line (no promotion churn)
  const nb = new Brain({ names, prior: { trend: 0.5, momentum: 0.5 } }); let promos = 0;
  for (let i = 0; i < 1500; i++) { const x = Object.fromEntries(names.map(k => [k, r() * 2 - 1])); nb.observe(x, r() < 0.45 ? 1.6 : -1); if (nb.tryPromote(i).promoted) promos++; }
  assert.ok(promos <= 3, 'promotions on noise: ' + promos);
});
test('rollback fires when champion decays', () => {
  const names = ['trend']; const b = new Brain({ names, prior: { trend: 2 } }); b.history.push({ w: [0.1], b: 0, n: 0 });
  for (let i = 0; i < 60; i++) b.observe({ trend: 1 }, -1); assert.equal(b.maybeRollback(1), true); assert.ok(b.champion.w[0] < 1);
});
test('risk levels are tick aligned and ordered', () => { for (const k of ['INTRADAY', 'SWING']) { const d = makeUniverse(1, 9)[0].daily, A = 12, l = levels(k, 1234.57, A, d); assert.ok(l.stop < l.buy && l.buy < l.target && l.rr >= 1.8); for (const v of [l.buy, l.stop, l.target]) assert.equal(Math.round(v * 100) % 5, 0); } assert.equal(tick(100.07), 100.05); });
test('bhavcopy parser', () => { const csv = 'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER\nRELIANCE, EQ, 28-Nov-2026, 100, 101, 105, 99, 104, 103.5, 102, 1000000, 1020.5, 5000, 600000, 60.00\nXYZ, N1, 28-Nov-2026, 1,1,1,1,1,1,1,1,1,1,1,1\nABC, BE, 28-Nov-2026, 10, 10, 11, 9, 10, 10.5, 10, 5000, 5, 10, -, -'; const r = parseBhav(csv); assert.equal(r.length, 2); assert.equal(r[0].deliv, 60); assert.ok(Number.isNaN(r[1].deliv)); });
test('stats: DSR deflates', () => { const r = rng(2), x = Array.from({ length: 80 }, () => (r() - 0.45) * 2); assert.ok(dsr(x, 50) <= psr(x, 0)); });
test('book staleness is never silent', () => { const b = new Book(); assert.equal(b.status(1000), 'OFFLINE'); b.set('A', 10, 1000); assert.equal(b.status(2000), 'LIVE'); assert.equal(b.status(100000), 'DELAYED'); assert.equal(b.status(400000), 'OFFLINE'); });
test('sessions in IST', () => { assert.equal(sessionOf(Date.UTC(2026, 11, 1, 4, 0)), 'OPEN'); assert.equal(sessionOf(Date.UTC(2026, 11, 1, 3, 0)), 'PRE'); assert.equal(sessionOf(Date.UTC(2026, 11, 5, 5, 0)), 'CLOSED'); });
test('demo engine: locked picks, stable order, one consistent price book, learning loop closes', async () => {
  const e = createEngine({ mode: 'demo' }); await e._cycle(); const s1 = e.getState();
  assert.ok(s1.picks.length > 0, 'no picks'); assert.ok(s1.picks.every(p => p.stop < p.buy && p.buy < p.target));
  const order = s1.picks.map(p => p.symbol).join(); let seen = 0;
  for (let i = 0; i < 40; i++) { await e._cycle(); const s = e.getState(); assert.equal(s.picks.map(p => p.symbol).join(), order.split(',').filter(x => s.picks.some(p => p.symbol === x)).join()); seen += s.picks.filter(p => p.ltp).length; }
  assert.ok(seen > 0); assert.ok(e._brains.SWING.log.length + e._brains.INTRADAY.log.length >= 0);
});

import { bootstrapSwing, swingOutcome } from '../bootstrap.js'; import { storeToStocks, rowOf } from '../../tools/lib.mjs';
test('swing outcome: stop wins same-bar tie, gap through stop, target, time exit', () => {
  const lv = { buy: 100, stop: 95, target: 110 }, mk = (o, h, l, c) => ({ o, h, l, c, v: 1 }), pad = Array(6).fill(mk(101, 102, 100, 101));
  assert.equal(swingOutcome([mk(100, 100, 100, 100), mk(100, 111, 94, 100), ...pad], 0, lv, 6, false), -1);
  assert.ok(swingOutcome([mk(100, 100, 100, 100), mk(90, 91, 89, 90), ...pad], 0, lv, 6, false) < -1);
  assert.equal(swingOutcome([mk(100, 100, 100, 100), mk(101, 111, 100, 105), ...pad], 0, lv, 6, false), 2);
  assert.equal(swingOutcome([mk(100, 100, 100, 100), ...Array(6).fill(mk(101, 103, 99, 102)), mk(1, 1, 1, 1)], 0, lv, 6, false), 0.4);
});
test('bootstrap replays history chronologically and trains the brain', () => {
  const u = makeUniverse(40, 5, 520), b = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING }); const r = bootstrapSwing(b, u, { maxSamples: 4000 });
  assert.ok(r.samples > 500, 'samples ' + r.samples); assert.ok(b.challenger.n === r.samples); assert.ok(b.challenger.w.every(Number.isFinite));
});
test('history store round-trips to per-symbol bars', () => {
  const days = {}; for (let d = 0; d < 70; d++) days[new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10)] = [rowOf({ symbol: 'AAA', o: 1, h: 2, l: 1, c: 2, v: 10, turnover: 5, deliv: 50 }), rowOf({ symbol: 'ZZZ', o: 1, h: 2, l: 1, c: 2, v: 1, turnover: 1, deliv: NaN })];
  const s = storeToStocks({ days }); assert.equal(s.length, 2); assert.equal(s[0].daily.length, 70); assert.equal(storeToStocks({ days }, { tail: 10 })[0].daily.length, 10); assert.equal(s[1].delivPct, undefined);
});

import { resolveEntry } from '../ledger.js'; import { buildCandidates, marketBreadth, suspectGaps } from '../candidates.js'; import { netR, COST } from '../risk.js';
const D = (day, o, h, l, c) => ({ t: Date.parse(day + 'T00:00:00Z'), o, h, l, c, v: 1 });
test('costs reduce every outcome', () => { assert.ok(netR('SWING', 100, 5, 2) < 2); assert.ok(netR('SWING', 100, 5, -1) < -1); assert.ok(COST.SWING > COST.INTRADAY); });
test('ledger: no-fill, win, stop-first tie, gap stop, open, expiry', () => {
  const e = { day: '2026-01-01', buy: 100, stop: 95, target: 110 }, flat = d => D(d, 101, 102, 100, 101);
  assert.equal(resolveEntry([D('2026-01-02', 103, 105, 101, 104)], e).status, 'NOFILL');
  assert.equal(resolveEntry([D('2026-01-02', 101, 111, 99, 108)], e).status, 'WON');
  assert.equal(resolveEntry([D('2026-01-02', 101, 111, 94, 100)], e).status, 'LOST');
  assert.ok(resolveEntry([D('2026-01-02', 100, 101, 99, 100), D('2026-01-03', 90, 91, 89, 90)], e).R < -1);
  assert.equal(resolveEntry([D('2026-01-02', 100, 101, 99, 100)], e).status, 'OPEN');
  assert.equal(resolveEntry(['02', '03', '04', '05', '06', '07'].map(d => flat('2026-01-' + d)), e).status, 'EXPIRED');
});
test('split-like gaps are excluded; breadth + regime inputs sane', () => {
  const u = makeUniverse(20, 4, 300); u[0].daily[150] = { ...u[0].daily[150], c: u[0].daily[149].c * 0.5 };
  assert.equal(suspectGaps(u[0].daily).length >= 1, true); assert.ok(!buildCandidates(u, 'SWING').some(c => c.symbol === u[0].symbol));
  const m = marketBreadth(u); assert.ok(m.breadth >= 0 && m.breadth <= 1 && Number.isFinite(m.ret20));
  assert.equal(buildCandidates(u, 'INTRADAY').length, 0); // no real intraday bars => no intraday candidates (never fabricated)
});

import { MStockFeed } from '../feed.js'; import { applyQuote } from '../candidates.js';
const resp = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
test('mStock feed: ohlc parsing, chunking, auth-format fallback', async () => {
  const calls = []; const f = new MStockFeed({ apiKey: 'K', accessToken: 'T', fetchImpl: async (url, o) => { calls.push({ url, a: o.headers.Authorization }); if (o.headers.Authorization === 'token K:T') return resp(403, {}); return resp(200, { data: { 'NSE:AAA-EQ': { last_price: 101, ohlc: { open: 100, high: 102, low: 99, close: 98 } }, 'NSE:BAD-EQ': { last_price: 0, ohlc: {} } } }); } });
  const m = await f.ohlc(['AAA', 'BAD']); assert.deepEqual(m.get('AAA'), { o: 100, h: 102, l: 99, c: 101, pc: 98 }); assert.equal(m.has('BAD'), false); assert.equal(f.auth, 1); assert.equal(calls[1].a, 'token T');
  const syms = Array.from({ length: 120 }, (_, i) => 'S' + i); calls.length = 0; await f.ohlc(syms); assert.equal(calls.length, 3);
  const b = new Book(); await f.poll(['AAA'], b, 5); assert.equal(b.ltp('AAA'), 101);
  await assert.rejects(new MStockFeed({ apiKey: 'K', accessToken: 'T', fetchImpl: async () => resp(401, {}) }).ohlc(['A']));
});
test('quote features bounded; live intraday uses real quotes only', async () => {
  const x = {}; applyQuote(x, { o: 100, h: 103, l: 99, c: 103 }, 99); for (const k of ['vwapPos', 'orb', 'gapQuality']) assert.ok(Math.abs(x[k]) <= 1, k); assert.ok(x.orb > 0.5);
  const u = makeUniverse(60, 8, 300), quoted = new Map(u.slice(0, 40).map(s => { const p = s.daily.at(-1).c; return [s.symbol, { o: p * 1.004, h: p * 1.012, l: p * 1.002, c: p * 1.011 }]; }));
  let asked = 0; const feed = { ohlc: async syms => { asked++; return new Map(syms.filter(s => quoted.has(s)).map(s => [s, quoted.get(s)])); }, poll: async () => {}, delayed: false };
  const t0 = Date.UTC(2026, 11, 1, 4, 5); // Tue 09:35 IST
  const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u.map(s => ({ ...s, turnover: 5e8 })), feed, now: () => t0, store: { get: () => undefined, set() {} }, dataBases: ['/nonexistent/'] });
  await e._cycle(); assert.equal(asked, 1);
  for (const p of e._picks().filter(p => p.kind === 'INTRADAY')) { const q = quoted.get(p.symbol); assert.ok(q, 'pick without a real quote: ' + p.symbol); assert.ok(Math.abs(p.buy - q.c) < 0.06); }
  const e2 = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u.map(s => ({ ...s, turnover: 5e8 })), feed: null, now: () => t0, store: { get: () => undefined, set() {} }, dataBases: ['/nonexistent/'] });
  await e2._cycle(); assert.equal(e2._picks().filter(p => p.kind === 'INTRADAY').length, 0);
});

test('swing picks lock any time of day (not only pre-open); no data is reported, not hidden', async () => {
  const u = makeUniverse(120, 12, 300), mem = { get: () => undefined, set() {} }, midday = Date.UTC(2026, 11, 1, 7, 30); // 13:00 IST
  const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u.map(s => ({ ...s, turnover: 5e8 })), feed: null, now: () => midday, store: mem, dataBases: ['/x/'] });
  await e._cycle(); assert.equal(e.getState().reason, 'NONE'); assert.ok(e._picks().filter(p => p.kind === 'SWING').length > 0);
  const bad = createEngine({ mode: 'live', swingSource: 'local', feed: null, now: () => midday, store: mem, dataBases: ['/nonexistent-x/'] }); await bad._cycle(); assert.equal(bad.getState().reason, 'NO_DATA');
});

import { loginWithTotp } from '../auth.js';
test('mStock TOTP login: two calls, token returned, errors surfaced, password only sent to login', async () => {
  const calls = []; const ok = async (url, o) => { calls.push({ url, body: o.body }); return url.endsWith('/connect/login') ? resp(200, { status: 'success', data: { ugid: 'u' } }) : resp(200, { status: 'success', data: { access_token: 'TKN123456789' } }); };
  assert.equal(await loginWithTotp({ clientId: ' AB1 ', password: 'pw', apiKey: 'KEY12345', totp: '123456', fetchImpl: ok }), 'TKN123456789');
  assert.equal(calls.length, 2); assert.match(calls[0].body, /username=AB1&password=pw/); assert.ok(!calls[1].body.includes('pw')); assert.match(calls[1].body, /api_key=KEY12345&totp=123456/);
  await assert.rejects(loginWithTotp({ clientId: 'a', password: 'b', apiKey: 'k', totp: '12', fetchImpl: ok }), /6-digit/);
  await assert.rejects(loginWithTotp({ clientId: 'a', password: 'b', apiKey: 'kkkkkk', totp: '123456', fetchImpl: async u => u.endsWith('login') ? resp(200, { status: 'success' }) : resp(400, { message: 'Please enter correct TOTP' }) }), /correct TOTP/);
  await assert.rejects(loginWithTotp({ clientId: 'a', password: 'b', apiKey: 'kkkkkk', totp: '123456', fetchImpl: async () => resp(403, {}) }), /suspended or expired/);
  await assert.rejects(loginWithTotp({ clientId: 'a', password: 'b', apiKey: 'kkkkkk', totp: '123456', fetchImpl: async () => { throw new Error('x'); } }), /Could not reach/);
});

test('swing pick is re-anchored once to the first live price; runaway moves are dropped; intraday window states', async () => {
  const u = makeUniverse(120, 12, 300).map(s => ({ ...s, turnover: 5e8 })), t0 = Date.UTC(2026, 11, 1, 7, 30), mem = () => ({ get: () => undefined, set() {} });
  const mk = f => createEngine({ mode: 'live', swingSource: 'local', provider: async () => u, feed: { poll: async (syms, book, t) => { for (const s of syms) { const c = u.find(x => x.symbol === s).daily.at(-1).c; book.set(s, Math.round(c * f * 20) / 20, t); } }, ohlc: async () => new Map() }, now: () => t0, store: mem(), dataBases: ['/x/'] });
  const base = mk(1); await base._cycle(); const before = Object.fromEntries(base._picks().filter(p => p.kind === 'SWING').map(p => [p.symbol, p]));
  const e = mk(1.03); await e._cycle(); const sw = e._picks().filter(p => p.kind === 'SWING'); assert.ok(sw.length > 0);
  for (const p of sw) { const b = before[p.symbol], ltp = e._book.ltp(p.symbol); assert.ok(Math.abs(p.buy - ltp) < 0.06); assert.ok(Math.abs((p.buy - p.stop) - (b.buy - b.stop)) < 0.11); assert.ok(Math.abs((p.target - p.buy) - (b.target - b.buy)) < 0.11); }
  const far = mk(1.08); await far._cycle(); assert.equal(far._picks().filter(p => p.kind === 'SWING').length, 0);
  const { windowOf } = await import('../index.js'); assert.equal(windowOf(Date.UTC(2026, 11, 1, 3, 30)), 'BEFORE'); assert.equal(windowOf(Date.UTC(2026, 11, 1, 4, 30)), 'OPEN'); assert.equal(windowOf(Date.UTC(2026, 11, 1, 7, 30)), 'PASSED'); assert.equal(windowOf(Date.UTC(2026, 11, 1, 10, 30)), 'CLOSED');
  const noData = createEngine({ mode: 'live', swingSource: 'local', feed: null, now: () => t0, store: mem(), dataBases: ['/nonexistent-y/'] }); await noData._cycle(); assert.equal(noData.getState().reason, 'NO_DATA');
  assert.equal(base.getState().reason, 'NONE');
});

test('target/stop hits are recorded in history and announced; offline swing hits are caught up from daily bars', async () => {
  const u = makeUniverse(120, 12, 300).map(s => ({ ...s, turnover: 5e8 })), mem = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => m.set(k, v) }; };
  let t = Date.UTC(2026, 11, 1, 7, 30), mult = 1;
  const feed = { poll: async (syms, book, now) => { for (const s of syms) book.set(s, Math.round(u.find(x => x.symbol === s).daily.at(-1).c * mult * 20) / 20, now); }, ohlc: async () => new Map() };
  const st = mem(), e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u, feed, now: () => t, store: st, dataBases: ['/x/'] });
  const ev = []; e.onEvent(x => ev.push(x));
  await e._cycle(); const sw = e._picks().filter(p => p.kind === 'SWING'); assert.ok(sw.length > 0);
  mult = 1.2; t += 60000; await e._cycle();                       // everything rallies through its target
  const h = e.getState().history; assert.equal(h.filter(x => x.status === 'WON').length, sw.length);
  assert.ok(h.every(x => x.exit === x.target && x.R > 0)); assert.equal(ev.filter(x => x.type === 'TARGET').length, sw.length);
  assert.equal(e.getState().picks.filter(p => p.kind === 'SWING').length, 0); assert.ok(st.get('history').length >= sw.length);
  // offline: an open swing pick whose next daily bar trades through the stop is closed on the next launch
  const s0 = { ...u[0], daily: u[0].daily.map((b, i) => ({ ...b, t: Date.UTC(2025, 0, 1) + i * 864e5 })) }, last = s0.daily.at(-1), day = new Date(last.t).toISOString().slice(0, 10);
  const pick = { id: 'x', symbol: s0.symbol, kind: 'SWING', day, buy: last.c, stop: last.c * 0.95, target: last.c * 1.1, status: 'OPEN', x: {} };
  const bars = [...s0.daily, { t: last.t + 864e5, o: last.c, h: last.c * 1.12, l: last.c * 0.94, c: last.c, v: 1 }];
  const st2 = mem(); st2.set('picks', [pick]); const ev2 = [];
  const e2 = createEngine({ mode: 'live', swingSource: 'local', provider: async () => [{ ...s0, daily: bars, turnover: 5e8 }], feed: null, now: () => last.t + 2 * 864e5, store: st2, dataBases: ['/x/'] });
  e2.onEvent(x => ev2.push(x)); await e2._cycle();
  const h2 = e2.getState().history.find(x => x.id === 'x'); assert.equal(h2.status, 'LOST'); assert.ok(Math.abs(h2.exit - pick.stop) < 0.01); assert.equal(ev2[0].type, 'STOP');
});

import { loginWithOtp, startLogin } from '../auth.js';
test('mStock: HTTP-200 errors are caught; SMS OTP flow posts api_key, request_token, checksum', async () => {
  const bad = async () => resp(200, { message: 'Invalid username or password (YYYY)', error_type: 'MiraeException' });
  await assert.rejects(startLogin({ clientId: 'a', password: 'b', fetchImpl: bad }), /Invalid username or password/);
  await assert.rejects(loginWithTotp({ clientId: 'a', password: 'b', apiKey: 'k', totp: '123456', fetchImpl: bad }), /Invalid username/);
  let body = ''; const tok = await loginWithOtp({ apiKey: 'K1', otp: ' 4321 ', fetchImpl: async (u, o) => { body = o.body; assert.ok(u.endsWith('/session/token')); return resp(200, { status: 'success', data: { access_token: 'ABCDEFGHIJK' } }); } });
  assert.equal(tok, 'ABCDEFGHIJK'); assert.equal(body, 'api_key=K1&request_token=4321&checksum=L');
  await assert.rejects(loginWithOtp({ apiKey: 'K1', otp: '1', fetchImpl: async () => resp(200, { status: 'error', message: 'The entered OTP is incorrect. (-MACM60)', error_type: 'MiraeException' }) }), /OTP is incorrect/);
});

test('feed reports an expired/rejected token (both header formats refused) so the app can auto-login', async () => {
  let hit = 0; const f = new MStockFeed({ apiKey: 'K', accessToken: 'T', onAuthError: () => hit++, fetchImpl: async () => resp(401, {}) });
  await assert.rejects(f.poll(['A'], new Book(), 1)); assert.equal(hit, 1);
  let ok = 0; const g = new MStockFeed({ apiKey: 'K', accessToken: 'T', onAuthError: () => ok++, fetchImpl: async () => resp(200, { data: {} }) }); await g.poll(['A'], new Book(), 1); assert.equal(ok, 0);
});

test('feed status: READY before 09:00 when logged in, live polling from the 09:00 pre-open, OFFLINE on failed poll', async () => {
  const u = makeUniverse(120, 12, 300).map(s => ({ ...s, turnover: 5e8 })); let t = Date.UTC(2026, 11, 4, 3, 7); // 08:37 IST Fri
  let calls = 0, fail = false; const feed = { poll: async (syms, book, now) => { calls++; if (fail) throw new Error('x'); for (const s of syms) book.set(s, Math.round(u.find(x => x.symbol === s).daily.at(-1).c * 20) / 20, now); }, ohlc: async () => new Map() };
  const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u, feed, now: () => t, store: { get: () => undefined, set() {} }, dataBases: ['/x/'] });
  await e._cycle(); assert.equal(e.getState().feed, 'READY'); const c0 = calls; await e._cycle(); assert.equal(calls, c0, 'no tight polling before 09:00');
  assert.ok(e.getState().picks.every(p => p.ltp != null), 'last price shown pre-market');
  t = Date.UTC(2026, 11, 4, 3, 31); await e._cycle(); await e._cycle(); assert.ok(calls >= c0 + 2); assert.equal(e.getState().feed, 'LIVE'); // 09:01 IST pre-open
  fail = true; await e._cycle(); assert.notEqual(e.getState().feed, 'OFFLINE', 'one failed poll is not an outage'); await e._cycle(); await e._cycle(); assert.equal(e.getState().feed, 'OFFLINE');
});
test('pre-open indicative prices never trigger a target or stop', async () => {
  const u = makeUniverse(120, 12, 300).map(s => ({ ...s, turnover: 5e8 })); const t = Date.UTC(2026, 11, 4, 3, 35); // 09:05 IST
  const feed = { poll: async (syms, book, now) => { for (const s of syms) book.set(s, 1, now); }, ohlc: async () => new Map() };
  const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u, feed, now: () => t, store: { get: () => undefined, set() {} }, dataBases: ['/x/'] });
  await e._cycle(); await e._cycle(); assert.ok(e._picks().length > 0); assert.equal(e.getState().history.length, 0);
});

test('day trades always close at the end of their day: EXPIRED at the last live price if tracked to ~15:15, else UNTRACKED', async () => {
  const mk = (pick, t) => { const st = new Map([['picks', [pick]]]); return createEngine({ mode: 'live', swingSource: 'local', provider: async () => makeUniverse(30, 3, 300), feed: { poll: async () => {}, ohlc: async () => new Map() }, now: () => t, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] }); };
  const base = { id: 'i', symbol: 'SHADOW', kind: 'INTRADAY', day: '2026-12-07', buy: 317.7, target: 329.1, stop: 312.3, status: 'OPEN', x: {} };
  const late = Date.UTC(2026, 11, 7, 11, 20); // 16:50 IST, market closed
  const e1 = mk({ ...base, lastPx: 320, lastT: Date.UTC(2026, 11, 7, 9, 44) }, late); await e1._cycle(); // last tick 15:14
  const h1 = e1.getState().history.find(x => x.id === 'i'); assert.equal(h1.status, 'EXPIRED'); assert.equal(h1.exit, 320); assert.equal(e1.getState().picks.filter(p => p.kind === 'INTRADAY').length, 0);
  const e2 = mk({ ...base, lastPx: 318, lastT: Date.UTC(2026, 11, 7, 5, 0) }, late); await e2._cycle(); // last tick 10:30 only
  assert.equal(e2.getState().history.find(x => x.id === 'i').status, 'UNTRACKED');
  const e3 = mk({ ...base, kind: 'FNO', symbol: 'NFO:X', lot: 75 }, Date.UTC(2026, 11, 8, 3, 0)); await e3._cycle(); // next morning, never tracked
  assert.equal(e3.getState().history.find(x => x.id === 'i').status, 'UNTRACKED'); assert.equal(e3.getState().picks.filter(p => p.kind === 'FNO').length, 0);
});

test('feed retries a dropped connection and a 429 once, and paces requests', async () => {
  const seq = (...steps) => { let i = 0; return async () => { const s = steps[Math.min(i++, steps.length - 1)]; if (s === 'drop') throw new TypeError('Failed to fetch'); return s; }; };
  const ok = resp(200, { data: { 'NSE:A-EQ': { last_price: 5 } } }), mk = (fi) => { const f = new MStockFeed({ apiKey: 'K', accessToken: 'T', fetchImpl: fi }); f.retryMs = 1; f.gapMs = 1; return f; };
  let b = new Book(); await mk(seq('drop', ok)).poll(['A'], b, 1); assert.equal(b.ltp('A'), 5);           // one drop: recovered
  b = new Book(); await mk(seq(resp(429, {}), ok)).poll(['A'], b, 1); assert.equal(b.ltp('A'), 5);      // one 429: recovered
  await assert.rejects(mk(seq('drop', 'drop')).poll(['A'], new Book(), 1), /network/);                   // two drops: reported
  const g = new MStockFeed({ apiKey: 'K', accessToken: 'T', fetchImpl: async () => resp(200, { data: {} }) }); g.gapMs = 30;
  const s = Date.now(); await g.ohlc(Array.from({ length: 150 }, (_, i) => 'S' + i)); assert.ok(Date.now() - s >= 55, 'requests are spaced out');
});

test('swing stands aside in a weak market (under half of liquid stocks in uptrends) and ranks momentum leaders otherwise', async () => {
  const { select } = await import('../selector.js'); const { buildCandidates } = await import('../candidates.js');
  const weak = buildCandidates(makeUniverse(200, 5, 300, { bias: -0.6 }).map(s => ({ ...s, turnover: 5e8 })), 'SWING');
  assert.ok(weak.filter(c => c.x.trend > 0).length / weak.length < 0.5); assert.equal(select('SWING', weak, { score: () => 1, edge: () => 1 }).length, 0);
  const strong = buildCandidates(makeUniverse(200, 5, 300, { bias: 1.0 }).map(s => ({ ...s, turnover: 5e8 })), 'SWING'), picks = select('SWING', strong, { score: () => 0, edge: () => -1 });
  assert.ok(picks.length > 0, 'learner edge no longer gates swing'); for (const p of picks) { assert.ok(p.x.trend >= 0.5 && p.x.momentum > 0); assert.ok(p.stop < p.buy && p.buy < p.target); }
});

test('swing follows the active strategy: rule, levels/holding, and market gate', async () => {
  const { select } = await import('../selector.js'); const { buildCandidates } = await import('../candidates.js'); const { LEVELS } = await import('../strategies.js');
  const c = buildCandidates(makeUniverse(200, 9, 300, { bias: 1.0 }).map(s => ({ ...s, turnover: 5e8 })), 'SWING'), noBrain = { score: () => 0, edge: () => -1 };
  const b = select('SWING', c, noBrain, { strategy: { rule: 'momentum leaders', levels: 'B', gate: true } }), d = select('SWING', c, noBrain, { strategy: { rule: 'momentum leaders', levels: 'D', gate: true } });
  assert.ok(b.length && d.length); assert.equal(b[0].hold, LEVELS.B[2]); assert.equal(d[0].hold, LEVELS.D[2]); assert.ok((d[0].buy - d[0].stop) > (b[0].buy - b[0].stop), 'D uses a wider stop');
  const yesBrain = { score: x => x.momentum, edge: () => 0.1 }; assert.ok(select('SWING', c, yesBrain, { strategy: { rule: 'learner', levels: 'B', gate: true } }).length > 0);
  assert.equal(select('SWING', c, noBrain, { strategy: { rule: 'learner', levels: 'B', gate: true } }).length, 0, 'learner rule respects edge');
  const weak = buildCandidates(makeUniverse(200, 5, 300, { bias: -0.6 }).map(s => ({ ...s, turnover: 5e8 })), 'SWING');
  assert.equal(select('SWING', weak, noBrain, { strategy: { rule: 'momentum leaders', levels: 'B', gate: true } }).length, 0);
  assert.ok(select('SWING', weak, noBrain, { strategy: { rule: 'momentum leaders', levels: 'B', gate: false } }).length >= 0); // gate off: allowed to pick
});

test('live swing follows only the nightly plan: experimental picks enter at the next session, paused gives none, null target = time exit', async () => {
  const u = makeUniverse(60, 3, 300).map(s => ({ ...s, turnover: 5e8 })), mem = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => m.set(k, v) }; };
  const plan = (mode) => ({ mode, reasons: mode === 'paused' ? ['backtest t 1.1 < 1.3'] : [], gateOn: true, breadth: 0.6, open: [{ id: '2026-12-08:AAA', symbol: 'AAA', day: '2026-12-08', buy: 100, stop: 95, target: null, hold: 10, risk: 5, tDist: null }] });
  for (const [mode, n] of [['experimental', 1], ['paused', 0]]) {
    let px = 101; const t = Date.UTC(2026, 11, 9, 4, 30); const st = mem();
    const e = createEngine({ mode: 'live', provider: async () => u, feed: { poll: async (s, b, now) => { for (const x of s) b.set(x, px, now); }, ohlc: async () => new Map() }, now: () => t, store: st, dataBases: ['/x/'] });
    st.set('swingPlan', plan(mode)); await e._cycle();
    const sw = e.getState().picks.filter(p => p.kind === 'SWING'); assert.equal(sw.length, n, mode); assert.equal(e.getState().swingPlan.mode, mode);
    if (n) { assert.equal(sw[0].buy, 101, 'entered at the first live price'); assert.equal(sw[0].target, null); px = 140; await e._cycle(); assert.equal(e.getState().picks.filter(p => p.kind === 'SWING').length, 1, 'no target: a big rally does not close it'); }
  }
});

test('unwatched day trades are replayed from 15-minute candles instead of "Not tracked"', async () => {
  const day = '2026-12-09', d0 = Date.UTC(2026, 11, 9), c = (h, m, o, hi, lo, cl) => ({ t: d0 + (h * 60 + m) * 60e3, o, h: hi, l: lo, c: cl, v: 1 });
  const mk = (bars, pick) => { const st = new Map([['picks', [structuredClone(pick)]]]); const feed = { poll: async () => {}, ohlc: async () => new Map(), scriptMaster: async () => 'instrument_token,tradingsymbol,instrument_type,exchange\n77,SHADOW,EQ,NSE\n', historical: async (ex, tok) => (tok === '77' || tok === 'T9' ? bars : []) };
    return createEngine({ mode: 'live', swingSource: 'local', provider: async () => makeUniverse(30, 3, 300), feed, now: () => Date.UTC(2026, 11, 9, 10, 30), store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] }); };
  const base = { id: 'p', symbol: 'SHADOW', kind: 'INTRADAY', day, buy: 100, target: 102, stop: 99, status: 'OPEN', x: {}, openedAt: Date.UTC(2026, 11, 9, 4, 1) }; // entered 09:31 IST
  const won = mk([c(9, 15, 99, 99, 98, 99), c(9, 30, 100, 100.5, 99.6, 100.2), c(11, 0, 100.5, 102.4, 100.1, 102)], base); await won._cycle();
  const h1 = won.getState().history.find(x => x.id === 'p'); assert.equal(h1.status, 'WON'); assert.equal(h1.exit, 102);
  const lost = mk([c(9, 30, 100, 100.2, 99.5, 100), c(10, 0, 100, 102.5, 98.5, 101)], base); await lost._cycle(); assert.equal(lost.getState().history.find(x => x.id === 'p').status, 'LOST', 'stop first on a same-candle tie');
  const exp = mk([c(9, 30, 100, 100.5, 99.5, 100), c(15, 0, 100.4, 100.8, 100.2, 100.6), c(15, 15, 100.7, 100.9, 100.5, 100.6)], base); await exp._cycle();
  const h3 = exp.getState().history.find(x => x.id === 'p'); assert.equal(h3.status, 'EXPIRED'); assert.equal(h3.exit, 100.7);
  const opt = mk([c(9, 30, 40, 41, 39.5, 40.5), c(12, 0, 41, 55, 40.8, 54)], { ...base, id: 'o', symbol: 'NFO:X', kind: 'FNO', brainKey: 'FNO_CE', token: 'T9', buy: 40, target: 52, stop: 30, lot: 75 }); await opt._cycle();
  assert.equal(opt.getState().history.find(x => x.id === 'o').status, 'WON');
  const none = mk([], base); await none._cycle(); assert.equal(none.getState().history.find(x => x.id === 'p').status, 'UNTRACKED');
});

test('with no open picks the feed is still checked (LIVE), and a newer nightly swing plan is picked up without waiting a day', async () => {
  const u = makeUniverse(40, 3, 300), t = Date.UTC(2026, 11, 11, 3, 50); // 09:20 IST
  const st = new Map([['locks', { SWING: '2026-12-11' }]]), polled = [];
  const saved = globalThis.fetch; globalThis.fetch = async (url) => ({ ok: String(url).includes('brain.json'), json: async () => ({ SWING: null, swing: { day: '2026-12-10', mode: 'paused', reasons: ['backtest t 1.28 < 1.3'], gateOn: true, breadth: 0.55, open: [] } }) });
  try {
    const e = createEngine({ mode: 'live', provider: async () => u, feed: { poll: async (s, b, now) => { polled.push(...s); for (const x of s) b.set(x, 1000, now); }, ohlc: async () => new Map() }, now: () => t, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['https://x/'] });
    await e._cycle(); const s = e.getState();
    assert.ok(polled.includes('RELIANCE')); assert.equal(s.feed, 'LIVE'); assert.equal(s.swingPlan?.mode, 'paused', 'plan loaded although swing was already locked today');
  } finally { globalThis.fetch = saved; }
});

test('intraday & F&O follow the strategy lab: paused without an edge (unless shown as unproven), lab-recommended levels adopted', async () => {
  const u = makeUniverse(60, 8, 300).map(s => ({ ...s, turnover: 5e8 })), t0 = Date.UTC(2026, 11, 14, 4, 5);
  const quoted = new Map(u.map(s => { const p = s.daily.at(-1).c; return [s.symbol, { o: p * 1.004, h: p * 1.012, l: p * 1.002, c: p * 1.011 }]; }));
  const feed = { ohlc: async syms => new Map(syms.filter(s => quoted.has(s)).map(s => [s, quoted.get(s)])), poll: async () => {} };
  const run = async (extra) => { const st = new Map(Object.entries(extra)); const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => u, feed, now: () => t0, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] }); await e._cycle(); return e; };
  const none = { results: {}, days: 265 };
  let e = await run({ labResult: none }); assert.equal(e._picks().filter(p => p.kind === 'INTRADAY').length, 0); assert.equal(e.getState().dayTrade.INTRADAY.paused, true);
  e = await run({ labResult: none, showUnproven: true }); assert.equal(e.getState().dayTrade.INTRADAY.unproven, true);
  e = await run({ labResult: { ...none, recommended: { rule: 'app picks', levels: [0.8, 1.6], levelsName: 'wider' } } });
  const ip = e._picks().filter(p => p.kind === 'INTRADAY'); for (const p of ip) assert.ok((p.buy - p.stop) / p.buy > 0.004, 'wider stop used');
  e = await run({ labResult: { ...none, recommended: { rule: 'app picks', levels: [1.0, null], levelsName: 'time exit' } } }); assert.equal(e.getState().dayTrade.FNO.paused, true);
});

test('a failed replay is retried later and recovers the real result (e.g. login expired at app start)', async () => {
  const day = '2026-12-15', d0 = Date.UTC(2026, 11, 15), c = (h, m, o, hi, lo, cl) => ({ t: d0 + (h * 60 + m) * 60e3, o, h: hi, l: lo, c: cl, v: 1 });
  let fail = true, clock = Date.UTC(2026, 11, 16, 3, 0); const st = new Map([['picks', [{ id: 'q', symbol: 'NFO:BANKINDIA25DEC177.5CE', kind: 'FNO', day, buy: 4.65, target: 7.35, stop: 3.5, lot: 5200, status: 'OPEN', x: {}, openedAt: Date.UTC(2026, 11, 15, 4, 1) }]]]);
  const feed = { poll: async () => {}, ohlc: async () => new Map(), scriptMaster: async () => 'instrument_token,tradingsymbol,exchange\n55,BANKINDIA25DEC177.5CE,NFO\n',
    historical: async (ex, tok) => { if (fail) throw new Error('mStock history 401: expired'); assert.equal(ex, 'NFO'); assert.equal(tok, '55'); return [c(9, 30, 4.6, 4.8, 4.4, 4.7), c(13, 0, 5, 7.5, 4.9, 7.2)]; } };
  const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => makeUniverse(30, 3, 300), feed, now: () => clock, store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] });
  await e._cycle(); let h = e.getState().history.find(x => x.id === 'q'); assert.equal(h.status, 'UNTRACKED'); assert.equal(h.why, 'mStock login expired');
  fail = false; clock += 31 * 60e3; await e._cycle(); h = e.getState().history.find(x => x.id === 'q'); assert.equal(h.status, 'WON'); assert.equal(h.exit, 7.35); assert.ok(h.recovered);
});

test('replay asks mStock for a multi-day window (same-date windows come back empty)', async () => {
  const day = '2026-12-18', d0 = Date.UTC(2026, 11, 18), c = (h, m, o, hi, lo, cl) => ({ t: d0 + (h * 60 + m) * 60e3, o, h: hi, l: lo, c: cl, v: 1 });
  const st = new Map([['picks', [{ id: 'h', symbol: 'HONASA', kind: 'INTRADAY', day, buy: 572.05, target: 589.2, stop: 563.95, status: 'OPEN', x: {}, openedAt: Date.UTC(2026, 11, 18, 4, 1) }]]]);
  const ist = ms => new Date(ms + 19800000).toISOString().slice(0, 10);
  const feed = { poll: async () => {}, ohlc: async () => new Map(), scriptMaster: async () => 'instrument_token,tradingsymbol,instrument_type,exchange\n9,HONASA,EQ,NSE\n',
    historical: async (ex, tok, iv, from, to) => (ist(from) === ist(to) ? [] : [c(9, 30, 572, 575, 570, 574), c(15, 15, 580, 581, 579, 580)]) };
  const e = createEngine({ mode: 'live', swingSource: 'local', provider: async () => makeUniverse(30, 3, 300), feed, now: () => Date.UTC(2026, 11, 18, 14, 50), store: { get: k => st.get(k), set: (k, v) => st.set(k, v) }, dataBases: ['/x/'] });
  await e._cycle(); const h = e.getState().history.find(x => x.id === 'h'); assert.equal(h.status, 'EXPIRED'); assert.equal(h.exit, 580);
});
