// Orchestrator. Full-universe scan runs ONCE per lock (heavy, hidden); live polling touches only the few shown picks.
import { computeFactors, FACTOR_NAMES } from './factors.js';
import { Brain, PRIORS } from './learner.js';
import { select, regime, LIMITS } from './selector.js'; import * as SEL from './selector.js';
import { Book, DemoFeed, MStockFeed } from './feed.js'; import { PriceStream } from './stream.js';
import { makeUniverse, rng } from './sim.js';
import { buildCandidates, marketBreadth } from './candidates.js'; import { resolveEntry } from './ledger.js'; import { equityTokens, exchangeTokens } from './feed.js'; import { pickIntraday } from './intradaylab.js'; import { parseScriptMaster, chooseContract, optionLevels, impliedVol, mirror, optName, bs, ENTRY, MIN_RR, entryPlan, entryState, plausible } from './fno.js'; import { GAP, gapSide, niftyFuture, gapPairs, pickPair } from './gapopt.js'; import { levels } from './risk.js'; import { netR, tick, DAY_END } from './risk.js'; import { DIP, atr14, turnover20, dipUniverse, dipPicks, trustedRows, stuckLow } from './dip.js';

const IST = t => { const d = new Date(t + 19800000); return { day: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) }; };
export const windowOf = t => { const { day, min } = IST(t); if (day === 0 || day === 6 || min >= 930 || isHoliday(t)) return 'CLOSED'; return min < 570 ? 'BEFORE' : min <= 630 ? 'OPEN' : 'PASSED'; }; // intraday issue window 09:30–10:30 IST
// Fixed-date NSE holidays. Moveable ones are caught on the day itself: every quote still shows the previous session's open/high/low (see looksClosed).
export const isHoliday = t => ['01-26', '04-14', '05-01', '08-15', '10-02', '12-25'].includes(IST(t).date.slice(5));
export function looksClosed(uni, quotes) { let n = 0, same = 0; for (const s of uni) { const q = quotes.get(s.symbol), b = s.daily.at(-1); if (!q || !b) continue; n++; if (Math.abs(q.o / b.o - 1) < 5e-4 && Math.abs(q.h / b.h - 1) < 5e-4 && Math.abs(q.l / b.l - 1) < 5e-4) same++; } return n >= 20 && same / n > 0.6; }
export const sessionOf = t => { const { day, min } = IST(t); if (day === 0 || day === 6 || isHoliday(t)) return 'CLOSED'; return min < 555 ? 'PRE' : min < 936 ? 'OPEN' : 'CLOSED'; }; // 09:15 to 15:36 IST: the closing auction sets the official close at about 15:35
const memStore = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => m.set(k, v) }; };
const lsStore = () => ({ get: k => { try { return JSON.parse(localStorage.getItem('sep.' + k)); } catch { return undefined; } }, set: (k, v) => { try { localStorage.setItem('sep.' + k, JSON.stringify(v)); } catch {} } });

export function createEngine({ mode = 'live', provider, feed, now = () => Date.now(), store, creds, dataBases = ['data/'], swingDays = 6, swingSource = 'plan', WS = globalThis.WebSocket } = {}) { // swingSource 'local' = old on-device selector (tests only)
  const snapUrls = dataBases.map(b => b + 'snapshot.json'), brainUrls = dataBases.map(b => b + 'brain.json');
  const fetchJSON = async urls => { for (const u of urls) { try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch { /* try next source */ } } return null; };
  store ??= typeof localStorage !== 'undefined' && mode === 'live' ? lsStore() : memStore();
  const demo = mode === 'demo', book = new Book(), subs = new Set(), rand = rng(11);
  const brains = { INTRADAY: new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY, state: store.get('brain.INTRADAY') }), SWING: new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: store.get('brain.SWING') }),
    FNO_CE: new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY, state: store.get('brain.FNO_CE') }), FNO_PE: new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY, state: store.get('brain.FNO_PE') }) };
  let busyAt = 0, pollOk = null, pollFails = 0, lastSlow = 0; const tryAt = {}, evSubs = new Set(); let history = store.get('history') ?? [], uniDay = null, loadFailed = false, picks = store.get('picks') ?? [], locks = store.get('locks') ?? {}, uni = null, timer = null, lastEmit = 0, busy = false;
  feed ??= demo ? new DemoFeed() : creds?.accessToken ? new MStockFeed(creds) : null;
  const persist = () => { store.set('history', history.slice(-400)); store.set('picks', picks); store.set('locks', locks); store.set('brain.INTRADAY', brains.INTRADAY.toJSON()); store.set('brain.SWING', brains.SWING.toJSON()); store.set('brain.FNO_CE', brains.FNO_CE.toJSON()); store.set('brain.FNO_PE', brains.FNO_PE.toJSON()); };

  async function syncBrain() { // server tracker is the source of truth for the SWING brain; adopt it whenever it is newer
    if (demo) return; const j = await fetchJSON(brainUrls); if (!j) return;
    if (j.strategy?.rule) store.set('strategy', j.strategy);
    if (j.swing?.mode) store.set('swingPlan', j.swing); // nightly swing plan from the strict validator (experimental or paused)
    if (j.rotation?.day) store.set('rotation', j.rotation); // nightly momentum portfolio
    if (j.gapopt?.test) store.set('gapPlan', j.gapopt); // Nifty gap option: test table and nightly paper record
    if (j.dip?.day) store.set('dipPlan', j.dip); // big-drop days: test table and nightly paper record
    if (j.night?.day) store.set('nightPlan', j.night); // overnight plan: next day's orders and the paper record
    if (!j.SWING) return;
    if ((j.savedAt ?? 1) > (store.get('brain.syncedAt') ?? 0)) { brains.SWING = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: j.SWING }); store.set('brain.syncedAt', j.savedAt ?? 1); }
  }
  async function loadUniverse() {
    const today = IST(now()).date; if (uni && uniDay === today) return uni; uni = null; uniDay = today;
    if (provider) { try { uni = await provider(); } catch (e) { loadFailed = true; throw e; } }
    else if (demo) uni = makeUniverse(300, 7);
    else { const j = await fetchJSON(snapUrls); if (!j) { loadFailed = true; throw new Error('no market snapshot'); } uni = j.stocks; }
    loadFailed = false; catchUp(); return uni;
  }
  // Swing in live mode follows ONLY the nightly plan (tools/swingplan.mjs). No plan yet, or paused -> no new swing picks.
  async function lockSwingPlan(t) {
    await syncBrain(); const day = IST(t).date, plan = store.get('swingPlan');
    for (const e of plan?.open ?? []) { // a trailing strategy raises its stop every night; never lowered
      const h = picks.find(q => q.id === e.id && q.status === 'OPEN' && q.plan); if (h && e.curStop > h.stop && h.rebased) h.stop = tick(e.curStop, 'floor');
    }
    if (plan?.mode === 'experimental') for (const e of plan.open ?? []) {
      if (Date.parse(day) - Date.parse(e.day) > 5 * 864e5) continue; // issued days ago while the app was closed: too late to enter at a fair price
      if (picks.some(q => q.symbol === e.symbol && q.status === 'OPEN') || history.some(h => h.id === e.id)) continue;
      picks.push({ symbol: e.symbol, name: e.symbol, kind: 'SWING', buy: e.buy, stop: e.stop, target: e.target, hold: e.hold, risk: e.risk, tDist: e.tDist, rank: e.rank, trail: e.trail, atr: e.atr, refClose: e.buy, plan: true, x: {}, id: e.id, status: 'OPEN', openedAt: t, day: e.day });
    }
    locks.SWING = day; persist();
  }
  async function lock(kind, t) {
    if (kind === 'SWING' && !demo && swingSource === 'plan') return lockSwingPlan(t);
    if (kind === 'INTRADAY' && !demo && dayTradeStatus('INTRADAY').paused) { locks.INTRADAY = IST(t).date; persist(); return; }
    await syncBrain(); await loadUniverse(); const day = IST(t).date;
    const mkt = marketBreadth(uni); let quotes = null;
    if (kind === 'INTRADAY' && !demo) { // live intraday: day-OHLC quotes for the most liquid ~200 names; no feed => no intraday picks (never fabricated)
      if (!feed?.ohlc) return;
      const short = uni.filter(s => (s.turnover ?? 0) >= LIMITS.INTRADAY.minTurnover && s.daily.at(-1).c >= 20).sort((a, b) => b.turnover - a.turnover).slice(0, 200).map(s => s.symbol);
      try { quotes = await feed.ohlc(short); } catch (e) { store.set('feedError', { t, msg: String(e?.message || e) }); throw e; } if (!quotes.size) return;
      if (looksClosed(uni, quotes)) { store.set('holiday', day); locks.INTRADAY = locks.FNO = day; persist(); return; } // exchange holiday: quotes are yesterday's
      for (const [sym, q] of quotes) book.set(sym, q.c, t);
    }
    const cands = buildCandidates(uni, kind, { mkt, synth: demo ? rand : null, quotes }), dts = kind === 'INTRADAY' && !demo ? dayTradeStatus('INTRADAY') : null;
    const fresh = dts?.rec ? pickIntraday(dts.rec.rule, cands, brains.INTRADAY, { regimeOk: regime(mkt), lv: dts.rec.levels }) : select(kind, cands, brains[kind], { regimeOk: kind === 'SWING' ? true : regime(mkt), strategy: store.get('strategy') ?? undefined });
    if (kind === 'SWING' && SEL.lastSwingBreadth != null) store.set('swingBreadth', { day, v: SEL.lastSwingBreadth });
    let room = 5 - picks.filter(p => p.kind === kind && p.status === 'OPEN').length;
    for (const p of fresh) { if (room-- <= 0) break; if (picks.some(q => q.symbol === p.symbol && q.status === 'OPEN')) continue; picks.push({ ...p, id: `${day}:${kind}:${p.symbol}`, status: 'OPEN', openedAt: t, day, sessions: 0 }); feed?.anchor?.(p.symbol, p.buy); }
    locks[kind] = day; persist();
  }
  // ---------- Big-drop days (engine/dip.js): looked at once, right after the open. Also how a moveable exchange holiday is noticed.
  async function lockDip(t) {
    if (!feed?.ohlc) return; await loadUniverse(); const { date, min } = IST(t);
    const U = dipUniverse(uni.map(s => ({ symbol: s.symbol, name: s.name, pc: s.daily.at(-1)?.c ?? 0, last: s.daily.at(-1), to: turnover20(s.daily), atr: atr14(s.daily) }))); if (U.length < 20) return;
    const quotes = await feed.ohlc(U.map(u => u.symbol)); if (!quotes.size) return;
    if (looksClosed(uni, quotes)) { if (min >= 560) { store.set('holiday', date); locks.DIP = date; persist(); } return; } // in the first minutes quotes can still show yesterday
    const { rows } = trustedRows(U, quotes); if (rows.length < U.length * 0.75) { if (min >= 575) { store.set('dip', { day: date, ok: false, n: rows.length, of: U.length }); locks.DIP = date; persist(); } return; }
    const R = dipPicks(rows); R.picks = R.picks.filter(r => !stuckLow(r.q, r.pc)); const late = min > 570; store.set('dip', { day: date, ok: true, market: +R.market.toFixed(5), act: R.act, late: late && R.act && R.picks.length > 0, n: R.picks.length });
    if (!late) for (const r of R.picks) { const buy = tick(r.o), stop = tick(buy - DIP.stopAtr * r.atr, 'floor'); if (!(stop > 0) || picks.some(q => q.symbol === r.symbol && q.kind === 'DIP')) continue;
      picks.push({ symbol: r.symbol, name: r.name ?? r.symbol, kind: 'DIP', buy, stop, target: null, x: {}, id: `${date}:DIP:${r.symbol}`, status: 'OPEN', openedAt: t, day: date, filled: false, rebased: true }); }
    locks.DIP = date; persist(); const mine = picks.filter(p => p.kind === 'DIP' && p.day === date);
    if (mine.length) for (const cb of evSubs) { try { cb({ type: 'NEW', kind: 'DIP', list: mine.map(p => ({ symbol: p.symbol, buy: p.buy, stop: p.stop })) }); } catch { /* listener errors never break the engine */ } }
  }
  // ---------- Nifty gap option (engine/gapopt.js): paper only. Looked at once, just after the open, at the price that can really be paid then.
  const gapToday = t => { const g = store.get('gapDay'); return g?.day === IST(t).date ? g : null; };
  async function lockGap(t) {
    const { date, min } = IST(t), done = v => { store.set('gapDay', { day: date, ...v }); locks.GAP = date; persist(); }; if (min > GAP.late) return done({ late: true });
    if (!feed?.ohlc || !feed?.scriptMaster || locks.DIP !== date) return; // the big-drop check has already told trading days from holidays
    const csv = await feed.scriptMaster(), fut = niftyFuture(csv, t); if (!fut) return done({ ok: false }); const f = [...(await feed.ohlc(['NFO:' + fut])).values()][0], s = f && gapSide(f.o, f.pc); if (!s) return;
    if (!s.side) return done({ ok: true, g: s.g }); const pairs = gapPairs(parseScriptMaster(csv).get('NIFTY'), f.c, t), q = await feed.ohlc(pairs.flatMap(p => ['NFO:' + p.CE.ts, 'NFO:' + p.PE.ts])), px = ts => q.get('NFO:' + ts)?.c, b = pickPair(pairs, px); if (!b) return;
    const o = b[s.side], v = { ok: true, g: s.g, side: s.side, key: 'NFO:' + o.ts, name: optName(o, 'NIFTY'), lot: o.lot, expiry: o.expiry, buy: px(o.ts), at: t }; done(v); book.set(v.key, v.buy, t);
    for (const cb of evSubs) { try { cb({ type: 'GAP', ...v }); } catch { /* listener errors never break the engine */ } }
  }
  function trackGap(t) { const g = gapToday(t), { min } = IST(t); if (!g?.key || g.exit || min < GAP.exit || min > 935) return; const px = book.ltp(g.key); if (px > 0) store.set('gapDay', { ...g, exit: px }); }
  // ---------- F&O: buy-side stock options, intraday. Calls on the strongest names, puts on the weakest. ----------
  let chains = null, chainsDay = null;
  async function getChains(t) {
    const d = IST(t).date; if (chains && chainsDay === d) return chains;
    if (demo) { // synthetic contracts for the demo universe only
      chains = new Map(); for (const s of uni.slice(0, 80)) { const px = s.daily.at(-1).c, step = px > 2000 ? 50 : px > 500 ? 10 : px > 100 ? 2.5 : 1, lot = Math.max(25, Math.round(400000 / px / 25) * 25), exp = t + 7 * 864e5, base = Math.round(px / step) * step, rows = [];
        for (let i = -5; i <= 5; i++) for (const type of ['CE', 'PE']) rows.push({ ts: `${s.symbol}${base + i * step}${type}`, type, strike: base + i * step, expiry: exp, lot }); chains.set(s.symbol, rows); }
    } else { if (!feed?.scriptMaster) return null; chains = parseScriptMaster(await feed.scriptMaster()); }
    chainsDay = d; return chains;
  }
  // Intraday follows the strategy lab: off until a setting passes there, also on a new phone where the lab has never run. The user can still choose to see unproven picks.
  function dayTradeStatus(kind) {
    const lab = store.get('labResult'), rec = lab?.recommended, show = store.get('showUnproven') === true;
    if (kind === 'FNO') return show ? { paused: false, rec: rec?.levels[1] != null ? rec : null, unproven: true } : { paused: true, reason: 'fno', lab }; // options failed their own 2016-2026 test (state/fotest.json), whatever the lab says about shares
    if (rec) return { paused: false, rec };
    return show ? { paused: false, rec: null, unproven: true } : { paused: true, reason: 'lab', lab };
  }
  async function lockFno(t) {
    if (!demo && dayTradeStatus('FNO').paused) { locks.FNO = IST(t).date; persist(); return; }
    await syncBrain(); await loadUniverse(); const day = IST(t).date, mkt = marketBreadth(uni);
    if (!demo && !feed?.ohlc) return;
    let ch; try { ch = await getChains(t); } catch (e) { store.set('feedError', { t, msg: String(e?.message || e) }); throw e; } if (!ch?.size) return;
    const fnoUni = uni.filter(s => ch.has(s.symbol)); let quotes = null;
    if (!demo) { try { quotes = await feed.ohlc(fnoUni.map(s => s.symbol)); } catch (e) { store.set('feedError', { t, msg: String(e?.message || e) }); throw e; } if (!quotes.size) return; if (looksClosed(fnoUni, quotes)) { store.set('holiday', day); locks.INTRADAY = locks.FNO = day; persist(); return; } for (const [s, q] of quotes) book.set(s, q.c, t); }
    const cands = buildCandidates(fnoUni, 'INTRADAY', { mkt, synth: demo ? rand : null, quotes }).filter(c => c.coverage >= 0.35 && c.price >= 50 && c.atrPct >= 0.008 && c.atrPct <= 0.06);
    const scored = [];
    for (const c of cands) {
      if (regime(mkt) && !(c.gap >= SEL.MAX_GAP)) { const e = brains.FNO_CE.edge(c.x); if (e >= 0.03) scored.push({ c, type: 'CE', x: c.x, e }); }
      const xm = mirror(c.x), e2 = brains.FNO_PE.edge(xm); if (e2 >= 0.03 && !(c.gap <= -SEL.MAX_GAP)) scored.push({ c, type: 'PE', x: xm, e: e2 });
    }
    scored.sort((a, b) => b.e - a.e);
    const chosen = [], per = { CE: 0, PE: 0 }, open = picks.filter(p => p.kind === 'FNO' && p.status === 'OPEN');
    for (const s of scored) {
      if (chosen.length + open.length >= 5 || per[s.type] >= 2 || chosen.some(x => x.c.symbol === s.c.symbol) || open.some(p => p.underlying === s.c.symbol)) continue;
      const sec = s.c.sector; if (sec && sec !== 'NA' && (chosen.some(x => x.type === s.type && x.c.sector === sec) || open.some(p => p.side === s.type && p.sector === sec))) continue; // three puts on three lenders is one bet, not three
      const k = chooseContract(ch.get(s.c.symbol), s.type, s.c.price, t, 7); if (!k) continue; chosen.push({ ...s, k }); per[s.type]++;
    }
    if (!chosen.length) { locks.FNO = day; persist(); return; }
    const keys = chosen.map(s => 'NFO:' + s.k.ts);
    let traded = null; // contracts that have traded today; a contract that has not still shows an old price
    if (!demo) { try { await feed.poll(keys, book, t); traded = await feed.ohlc(keys); } catch (e) { store.set('feedError', { t, msg: String(e?.message || e) }); throw e; } }
    for (const s of chosen) {
      const key = 'NFO:' + s.k.ts, spot = s.c.price, T = (s.k.expiry - t) / (365 * 864e5);
      const premium = demo ? Math.round(bs(s.type, spot, s.k.strike, T, 0.3) * 20) / 20 : book.ltp(key); if (!(premium >= 2)) continue;
      if (!demo && ((traded.size && !traded.has(key)) || !plausible({ type: s.type, premium, spot, strike: s.k.strike, expiry: s.k.expiry, now: t, daily: s.c.daily }))) continue;
      const q = quotes?.get(s.c.symbol) ?? { h: spot * 1.003, l: spot * 0.997 }, plan = entryPlan(s.type, q, s.c.atr), st0 = entryState(s.type, spot, plan, s.c.atr); if (st0 === 'CANCEL' || st0 === 'MISSED') continue;
      // Levels are first worked out for the moment the share reaches its trigger, then set for good from the real price paid (watchFno).
      const Ty = (s.k.expiry - t) / (365 * 864e5), iv = impliedVol(s.type, premium, spot, s.k.strike, Ty) ?? 0.3, ol = fnoLevels({ side: s.type, strike: s.k.strike, expiry: s.k.expiry, atr: s.c.atr, step: s.k.step }, plan.trigger, bs(s.type, plan.trigger, s.k.strike, Ty, iv), t);
      if (!ol) continue; if (demo) feed?.anchor?.(s.c.symbol, spot);
      picks.push({ symbol: key, name: optName(s.k, s.c.symbol), underlying: s.c.symbol, side: s.type, lot: s.k.lot, token: s.k.token, expiry: s.k.expiry, kind: 'FNO', brainKey: 'FNO_' + s.type,
        strike: s.k.strike, step: s.k.step, sector: s.c.sector, atr: s.c.atr, trigger: plan.trigger, cancel: plan.cancel, filled: false, maxBuy: ol.maxBuy,
        buy: ol.buy, target: ol.target, stop: ol.stop, x: s.x, p: s.e, id: `${day}:FNO:${key}`, status: 'OPEN', openedAt: t, day, rebased: true });
      feed?.anchor?.(key, premium);
    }
    locks.FNO = day; persist();
  }
  // Premium buy, target and stop for an option bought while the share is at `spot`. The share's stop is 0.6 of its average daily range away: 0.4 was inside its normal wobble. Null when the reward is too small.
  function fnoLevels(p, spot, premium, t) {
    const [ks, kt] = dayTradeStatus('FNO').rec?.levels ?? [ENTRY.stopAtr, ENTRY.targetAtr], d = p.side === 'CE' ? 1 : -1;
    const ol = optionLevels({ type: p.side, spot, strike: p.strike, expiry: p.expiry, premium, uTarget: spot + d * kt * p.atr, uStop: spot - d * ks * p.atr, now: t, step: p.step });
    return ol.stop > 0 && ol.stop < ol.buy && ol.target > ol.buy && ol.rr >= MIN_RR ? ol : null;
  }
  const waiting = p => p.kind === 'FNO' && p.trigger != null && !p.filled; // older saved picks have no trigger and carry on as before
  const tell = e => { for (const cb of evSubs) { try { cb(e); } catch { /* listener errors never break the engine */ } } };
  // An option pick that has not been bought yet. Returns true when it changed.
  function watchFno(p, t, live) {
    const { min, date } = IST(t), drop = (why, say) => { close(p, 'SKIPPED', null, null, t, false); history[history.length - 1].why = why; if (say) tell({ type: 'CANCEL', kind: 'FNO', symbol: p.name, why }); return true; };
    if (!demo && (date !== p.day || min >= ENTRY.until)) return drop('the share never reached its trigger', false);
    const spot = book.ltp(p.underlying); if (!live || spot == null || (!demo && book.age(p.underlying, t) > 15000)) return false;
    const st = entryState(p.side, spot, p, p.atr); if (st === 'WAIT') { if (p.hold0) { p.hold0 = null; return true; } return false; }
    if (st === 'CANCEL') return drop('the share went the other way first', true); if (st === 'MISSED') return drop('the share moved too far before the app saw it', true);
    // Triggered: buy at the real asking price. Without live offers, use the last price, but only if it is still moving.
    const o = book.offers(p.symbol, t), stay = why => { const c = p.hold0 !== why; p.hold0 = why; return c; };
    if (o && (o.ask - o.bid) / o.ask > ENTRY.maxSpread) return stay('buy and sell prices too far apart');
    if (!o && !demo && (book.age(p.symbol, t) > 15000 || t - book.movedAt(p.symbol) > ENTRY.stuckMs)) return stay('option price is stuck');
    const px = o?.ask ?? book.ltp(p.symbol), ol = px > 0 && fnoLevels(p, spot, px, t); if (!px) return false; if (!ol) return drop('the option is too expensive for the likely gain', true);
    Object.assign(p, { buy: ol.buy, target: ol.target, stop: ol.stop, maxBuy: ol.maxBuy, filled: true, filledAt: t, openedAt: t, lastT: t, lastPx: px, hold0: null });
    tell({ type: 'TRIGGER', kind: 'FNO', symbol: p.name, underlying: p.underlying, spot, buy: p.buy, maxBuy: p.maxBuy, target: p.target, stop: p.stop, lot: p.lot }); return true;
  }
  // Closed-trade bookkeeping: every resolved pick goes to history; target/stop hits are announced to listeners (notifications).
  function close(p, st, exit, R, t, learn = true) {
    p.status = st; p.exit = exit; p.exitedAt = t;
    if (R != null) { p.R = R; if (learn) brains[p.brainKey || p.kind]?.observe(p.x, R); }
    history.push({ id: p.id, symbol: p.symbol, name: p.name, lot: p.lot, side: p.side, kind: p.kind, day: p.day, buy: p.buy, target: p.target, stop: p.stop, status: st, exit: exit ?? null, R: R ?? null, exitedAt: t, openedAt: p.openedAt, token: p.token, underlying: p.underlying, ...(p.kind === 'DIP' || p.trigger != null ? { filled: !!p.filled } : {}) });
    if (st === 'WON' || st === 'LOST' || st === 'TRAIL') for (const cb of evSubs) { try { cb({ type: st === 'WON' ? 'TARGET' : 'STOP', symbol: p.name || p.symbol, kind: p.kind, price: exit, buy: p.buy }); } catch { /* listener errors never break the engine */ } }
  }
  // Swing picks are multi-day: replay them against the nightly daily bars so hits that happened while the app was closed are still recorded (stop wins a same-day tie).
  function catchUp() {
    if (demo || !uni) return; const t = now(); let changed = false; const by = new Map(uni.map(s => [s.symbol, s]));
    for (const p of picks) {
      if (p.status !== 'OPEN' || p.kind !== 'SWING') continue; const bars = by.get(p.symbol)?.daily; if (!bars) continue;
      // The daily history is split-adjusted. If the stock split after the pick was issued, move the pick onto the new price scale (else a 1:2 split reads as a stop hit).
      const t0 = Date.parse(p.day + 'T00:00:00Z'), sb = bars.find(b => b.t === t0), f = sb && p.refClose > 0 ? sb.c / p.refClose : 1;
      if (Math.abs(f - 1) > 0.15) { for (const k of ['buy', 'stop', 'stop0', 'target', 'risk', 'atr', 'refClose']) if (p[k] != null) p[k] = +(p[k] * f).toFixed(2); changed = true; }
      p.splitWait = false;
      // Never seen live since it was issued: it was still enterable at the next open, so use that bar's open as the entry, with the same skip rules as the backtest.
      if (p.plan && !p.rebased) { const b0 = bars.find(b => b.t > t0); if (!b0) continue; const rk = p.buy - p.stop, rw = p.target == null ? null : p.target - p.buy;
        if (b0.o > p.buy + 0.5 * rk || b0.o < p.stop) { close(p, 'SKIPPED', null, null, t, false); changed = true; continue; }
        p.buy = tick(b0.o); p.stop = p.stop0 = tick(b0.o - rk, 'floor'); p.target = rw == null ? null : tick(b0.o + rw, 'floor'); p.rebased = true; changed = true; }
      const r = resolveEntry(bars, p, p.hold ?? swingDays, { filled: true }); if (r.status === 'OPEN') continue;
      close(p, r.status, r.exit, r.R, r.exitedAt ?? t); changed = true;
    }
    if (changed) { picks = picks.filter(p => p.status === 'OPEN'); persist(); emit(t, true); }
  }
  // Day trades the app did not watch until 15:00 are replayed from mStock's 15-minute candles with the same rules
  // (stop first on a same-candle tie, then target, else exit at the 15:00 candle's open).
  // A failed replay (expired token at app start, no internet, slow scrip master) is NOT final: the trade shows
  // "Not tracked" with the reason and is retried every 30 min for 10 days until the candles come back.
  let master = null, masterDay = null, lastRetry = 0;
  async function tokenFor(p, t) {
    if (p.kind === 'FNO' && p.token) return { ex: 'NFO', tok: p.token };
    if (!master || masterDay !== IST(t).date) { const csv = await feed.scriptMaster(); master = { NSE: equityTokens(csv), NFO: exchangeTokens(csv, 'NFO') }; masterDay = IST(t).date; }
    const tok = p.kind === 'FNO' ? master.NFO.get(String(p.symbol).replace(/^NFO:/, '').toUpperCase()) : master.NSE.get(p.symbol);
    if (!tok) throw new Error('instrument not found in mStock list'); return { ex: p.kind === 'FNO' ? 'NFO' : 'NSE', tok };
  }
  async function replayOne(p, t) {
    const { ex, tok } = await tokenFor(p, t);
    const d0 = Date.parse(p.day + 'T00:00:00Z') - 19800000, fetchBars = (from, to) => feed.historical(ex, tok, '15minute', from, to);
    // mStock returns nothing for a window that starts and ends on the same date, so ask for a span of days (as the strategy lab does) and keep only the trade's day.
    let bars = await fetchBars(d0 - 864e5, Math.min(d0 + 2 * 864e5, t));
    if (!bars.some(b => new Date(b.t).toISOString().slice(0, 10) === p.day)) bars = await fetchBars(t - 6 * 864e5, t); // second try: a window ending now
    const startBar = p.openedAt ? Math.floor((p.openedAt + 19800000) / 900e3) * 900e3 : Date.parse(p.day + 'T09:30:00Z') /* older records without an entry time: picks are issued from 09:30 */, tgt = p.target ?? Infinity;
    const day = bars.filter(b => b.t >= startBar && new Date(b.t).toISOString().slice(0, 10) === p.day);
    if (!day.length) throw new Error('mStock returned no candles for ' + p.day);
    let filled = p.kind !== 'DIP' || p.filled; // a limit order counts as bought only once the price trades below it
    for (const b of day) {
      const m = new Date(b.t).getUTCHours() * 60 + new Date(b.t).getUTCMinutes();
      if (!filled) { if (m >= DAY_END) return { st: 'SKIPPED' }; if (!(b.l < p.buy)) continue; filled = true; p.filled = true; }
      if (m >= DAY_END) return { st: 'EXPIRED', exit: b.o };
      if (b.l <= p.stop) return { st: 'LOST', exit: Math.min(p.stop, b.o) };
      if (b.h >= tgt) return { st: 'WON', exit: Math.max(tgt, b.o) };
    }
    const lastM = (() => { const b = day[day.length - 1]; return new Date(b.t).getUTCHours() * 60 + new Date(b.t).getUTCMinutes(); })();
    if (lastM >= DAY_END - 15 && !filled) return { st: 'SKIPPED' };
    if (lastM >= DAY_END - 15) return { st: 'EXPIRED', exit: day[day.length - 1].c }; // 15:00 candle missing but the day is complete: exit at the last close
    throw new Error('candles incomplete (last ' + Math.floor(lastM / 60) + ':' + String(lastM % 60).padStart(2, '0') + ')');
  }
  const why = e => { const m = String(e?.message || e); return /40[13]/.test(m) ? 'mStock login expired' : /network|timeout|fetch/i.test(m) ? 'no connection to mStock' : m.slice(0, 80); };
  async function replayDayTrades(t) {
    const due = picks.filter(p => p.status === 'OPEN' && p.replayDue); if (!due.length) return false;
    for (const p of due) {
      p.replayTried = true; p.replayDue = false; replaying.add(p);
      try { const r = await replayOne(p, t), risk = p.buy - p.stop; if (r.exit == null) close(p, r.st, null, null, t, false); else close(p, r.st, +r.exit.toFixed(2), netR(p.kind, p.buy, risk, (r.exit - p.buy) / risk), t); p.replayed = true; }
      catch (e) { close(p, 'UNTRACKED', null, null, t, false); const h = history[history.length - 1]; h.why = why(e); h.tries = 1; } finally { replaying.delete(p); }
    }
    picks = picks.filter(p => p.status === 'OPEN'); persist(); return true;
  }
  // The app was away for more than 4 minutes: look at mStock's candles for that time, so a stop or target hit meanwhile is recorded now, not guessed from the current price.
  async function checkGaps(t) {
    let hit = false; for (const p of picks.filter(p => p.status === 'OPEN' && p.gapDue)) {
      try { const { ex, tok } = await tokenFor(p, t), bars = await feed.historical(ex, tok, '15minute', t - 4 * 864e5, t), from = Math.floor((p.gap + 19800000) / 900e3) * 900e3;
        for (const b of bars) { if (b.t < from || new Date(b.t).toISOString().slice(0, 10) !== p.day) continue; if (p.kind === 'DIP' && !p.filled) { if (!(b.l < p.buy)) continue; p.filled = true; }
          const st = b.l <= p.stop ? 'LOST' : b.h >= (p.target ?? Infinity) ? 'WON' : null; if (!st) continue; const x = st === 'LOST' ? Math.min(p.stop, b.o) : Math.max(p.target, b.o), risk = p.buy - p.stop; close(p, st, +x.toFixed(2), netR(p.kind, p.buy, risk, (x - p.buy) / risk), t); hit = true; break; }
        p.gap = null; p.lastT = t; } catch { /* candles unavailable: keep watching live; p.gap stays set, so the whole day is replayed at the exit */ if (p.lastT) p.lastT = t; }
      p.gapDue = false;
    }
    if (hit) { picks = picks.filter(p => p.status === 'OPEN'); persist(); } return hit;
  }
  async function retryUntracked(t) {
    if (!feed?.historical || t - lastRetry < 30 * 60e3) return false; lastRetry = t;
    const { date, min } = IST(t), cutoff = new Date(t + 19800000 - 10 * 864e5).toISOString().slice(0, 10);
    const todo = history.filter(h => h.status === 'UNTRACKED' && h.kind !== 'SWING' && h.day >= cutoff && (h.day < date || min >= 916) && (h.tries ?? 0) < 40);
    let changed = false;
    for (const h of todo) {
      try { const r = await replayOne(h, t), risk = h.buy - h.stop; Object.assign(h, r.exit == null ? { status: r.st, recovered: true, why: undefined } : { status: r.st, exit: +r.exit.toFixed(2), R: netR(h.kind, h.buy, risk, (r.exit - h.buy) / risk), recovered: true, why: undefined }); changed = true; }
      catch (e) { h.tries = (h.tries ?? 0) + 1; h.why = why(e); changed = true; if (/login expired/.test(h.why)) break; } // login problem: stop and try again in 30 min
    }
    if (changed) persist(); return changed;
  }
  const replaying = new Set(); // trades whose replay is in progress: the price loop must leave them alone
  function resolve(t) {
    const { min, date } = IST(t), live = demo || sessionOf(t) === 'OPEN'; let changed = false;
    for (const p of picks) {
      if (p.status !== 'OPEN' || replaying.has(p)) continue;
      if (waiting(p)) { if (watchFno(p, t, live)) changed = true; continue; }
      // Day trades (intraday + F&O) always end by 15:00 on their own day, whether or not the market or the app is open now.
      if (p.kind !== 'SWING' && !demo && (date !== p.day || min >= DAY_END)) {
        const last = p.lastT ? IST(p.lastT) : null;
        if (last && last.date === p.day && last.min >= DAY_END - 10 && !(feed?.historical && !p.replayTried && (p.gap || (p.kind === 'DIP' && !p.filled)))) {
          if (p.kind === 'DIP' && !p.filled) { close(p, 'SKIPPED', null, null, t, false); changed = true; continue; } const risk = p.buy - p.stop; close(p, 'EXPIRED', p.lastPx, netR(p.kind, p.buy, risk, (p.lastPx - p.buy) / risk), t); }
        else if (feed?.historical && !p.replayTried) { p.replayDue = true; continue; } // not watched at the exit: replay the day from mStock's 15-minute candles (see replayDayTrades)
        else close(p, 'UNTRACKED', null, null, t, false); // no history available: the outcome is unknown, so it is not learned from
        changed = true; continue;
      }
      if (!live) continue; // pre-open (09:00–09:15) and after-hours prices never trigger a target/stop
      const px = book.ltp(p.symbol); if (px == null) continue;
      // A swing pick is built from the last close. On the day it is issued, re-anchor it ONCE to the first live price so "buy" is actually buyable; keep the same rupee risk and reward. A move >5% means the setup has run away: drop it.
      if (p.kind === 'SWING' && !demo && !p.rebased && (p.plan ? date > p.day : p.day === date)) {
        const rk = p.buy - p.stop, rw = p.target == null ? null : p.target - p.buy;
        if (p.plan ? (px > p.buy + 0.5 * rk || px < p.stop) : Math.abs(px / p.buy - 1) > 0.05) { close(p, 'SKIPPED', null, null, t, false); changed = true; continue; }
        p.buy = tick(px); p.stop = p.stop0 = tick(px - rk, 'floor'); p.target = rw == null ? null : tick(px + rw, 'floor'); p.rebased = true; p.enteredDay = date; changed = true;
      }
      if (p.kind === 'SWING' && !demo && (p.splitWait || (p.lastPx > 0 && IST(p.lastT).date !== date && px < p.lastPx * 0.78))) { p.splitWait = true; continue; } // overnight drop beyond the 20% band = split/bonus: wait for tonight's adjusted data
      if (p.kind !== 'SWING' && !demo && feed?.historical && t - (p.lastT ?? p.openedAt) > 4 * 60e3 && !p.gap) { p.gap = p.lastT ?? p.openedAt; p.gapDue = true; } // app was closed or asleep: check what happened meanwhile (see checkGaps)
      if (p.gapDue) continue;
      p.lastPx = px; p.lastT = t;
      if (p.kind === 'DIP' && !p.filled) { if (!(px < p.buy)) continue; p.filled = true; p.filledAt = t; changed = true; }
      const risk = p.buy - (p.stop0 ?? p.stop);
      if (p.kind === 'SWING' && p.plan && !p.rebased) continue; // not entered yet: entry is the first live price of the next session
      if (px >= (p.target ?? Infinity)) { close(p, 'WON', p.target, netR(p.kind, p.buy, risk, (p.target - p.buy) / risk), t); changed = true; }
      else if (px <= p.stop) { close(p, px > p.buy ? 'TRAIL' : 'LOST', px, netR(p.kind, p.buy, risk, (px - p.buy) / risk), t); changed = true; }
    }
    if (changed) { for (const k of Object.keys(brains)) { brains[k].tryPromote(t); brains[k].maybeRollback(t); } picks = picks.filter(p => p.status === 'OPEN'); persist(); }
  }
  let lastSync = 0;
  // Three independent loops. quotes(): live prices, targets and stops, every 2 s. prep(): nightly data and issuing picks. slow(): replaying old trades.
  // They used to be one loop, so a replay of old trades at launch froze live prices for a minute or more.
  async function prep() {
    if (!demo && now() - lastSync > 15 * 60e3) { lastSync = now(); try { await syncBrain(); } catch { /* offline: try again later */ }
      const plan = store.get('swingPlan'); if (plan?.day && plan.day !== store.get('swingPlanApplied') && swingSource === 'plan') { await lockSwingPlan(now()); store.set('swingPlanApplied', plan.day); } }
    const t = now(), sess = sessionOf(t), { min, date } = IST(t);
    if (!demo && picks.some(p => p.kind === 'SWING' && p.status === 'OPEN') && (uniDay !== date || !uni) && t - (tryAt.UNI ?? 0) > 5 * 60e3) { tryAt.UNI = t; try { await loadUniverse(); } catch { /* offline: retried in 5 min */ } } // time exits and missed stops need the daily bars even while intraday is paused
    if (!demo && sess !== 'CLOSED' && min >= 540 && min < 555 && uniDay !== date && t - (tryAt.UNI ?? 0) > 60e3) { tryAt.UNI = t; try { await loadUniverse(); } catch { /* offline: retried */ } } // market data ready before the open
    if (!demo && sess === 'OPEN' && min >= 555 && locks.DIP !== date && t - (tryAt.DIP ?? 0) > (min < 570 ? 8000 : 60e3)) { tryAt.DIP = t; try { await lockDip(t); } catch { /* retried */ } }
    if (!demo && sess === 'OPEN' && min >= GAP.from && locks.GAP !== date && store.get('gapPlan') && t - (tryAt.GAP ?? 0) > 10000) { tryAt.GAP = t; try { await lockGap(t); } catch { /* retried */ } }
    const due = (k, ok) => ok && locks[k] !== date && t - (tryAt[k] ?? 0) > 30000;   // throttle retries when data/feed is unavailable
    for (const [k, ok] of [['SWING', true], ['INTRADAY', sess === 'OPEN' && min >= 570 && min <= 630], ['FNO', sess === 'OPEN' && min >= 570 && min <= 630]]) // intraday only 09:30–10:30: later, day high/low is no longer the opening range
      if (demo ? locks[k] !== date : due(k, ok)) { tryAt[k] = t; try { await (k === 'FNO' ? lockFno(t) : lock(k, t)); } catch { /* surfaces as no picks; retried after 30s */ } }
  }
  // ---- live stream: prices pushed by mStock as trades happen. REST polling stays as the backup and as a cross-check.
  let lastRot = 0, lastOpen = 0, pushAt = null; const badRot = new Map(), rest = new Map(), stream = !demo && creds?.accessToken && WS ? new PriceStream({ ...creds, WS, onTick }) : null;
  function onTick(sym, px, ts, ob) {
    const r = rest.get(sym); if (r && Math.abs(px / r - 1) > (sym.startsWith('NFO:') ? 0.6 : 0.2)) return; // disagrees wildly with the quote API: wrong instrument or bad packet
    if (!r) return; // wait for one confirmed quote first
    book.push(sym, px, now()); if (ob) book.depth(sym, ob[0], ob[1], now()); if (!pushAt) pushAt = setTimeout(() => { pushAt = null; const t = now(); resolve(t); emit(t, true); }, 150); // redraw at most ~6 times a second (force: the 0.9 s limit below is for quote polling only)
  }
  let tokDay = null, tokMap = store.get('streamTokens') ?? null, tokAt = 0;
  async function streamSync() { // work out instrument tokens, then keep the subscription equal to what is on screen
    if (!stream) return; const t = now(), { date, min } = IST(t), open = picks.filter(p => p.status === 'OPEN'), all = [...new Set([...open.map(p => p.symbol), ...open.filter(waiting).map(p => p.underlying), ...rotSyms()])];
    if (sessionOf(t) === 'CLOSED' || min < 540) return stream.close(); if (tokMap?.day !== date) tokMap = { day: date, m: {} };
    for (const s of all) { const k = feed?.tokens?.get(s); if (k) tokMap.m[s] = k; } // mStock names the stream code in every quote reply: the most reliable source
    for (const p of open) if (p.token && !tokMap.m[p.symbol]) tokMap.m[p.symbol] = +p.token;
    const miss = all.filter(s => tokMap.m[s] == null); if (miss.length && t - tokAt > 5 * 60e3) { tokAt = t; try { for (const s of miss) { const { tok } = await tokenFor({ symbol: s, kind: s.startsWith('NFO:') ? 'FNO' : 'SWING' }, t).catch(e => { if (/not found/.test(e.message)) return { tok: 0 }; throw e; }); tokMap.m[s] = +tok || 0; } } catch { /* list unavailable: polling carries on, retried in 5 min */ } store.set('streamTokens', tokMap); }
    stream.sync(new Map(all.filter(s => tokMap.m[s] > 0).map(s => [tokMap.m[s], s])));
  }
  const noteRest = (syms) => { for (const s of syms) { const v = feed?.last?.get(s) ?? book.ltp(s); if (v) rest.set(s, v); } };
  let rtt = null; const streamed = (syms, t, ms = 5000) => syms.filter(s => stream?.open && t - book.pushedAt(s) < ms);
  async function quotes() {
    const t = now(), sess = sessionOf(t), { min } = IST(t), live0 = picks.filter(p => p.status === 'OPEN'), open = [...new Set([...live0.map(p => p.symbol), ...live0.filter(waiting).map(p => p.underlying)])]; // a waiting option also needs its share's price
    // Live polling from the 09:00 pre-open through 15:30; outside that, refresh the last traded price every 5 min so rows are never blank.
    const liveHours = sess !== 'CLOSED' && min >= 540, pollDue = demo || (liveHours ? streamed(open, t).length < Math.max(1, open.length) || t - lastOpen >= 4500 : t - lastSlow > 300000);
    if (feed && pollDue) { if (!liveHours) lastSlow = t; lastOpen = t; const ask = open.length ? open : ['RELIANCE'];
      try { const q0 = Date.now(); await feed.poll(ask, book, t); rtt = Date.now() - q0; noteRest(ask); pollOk = true; pollFails = 0; if (store.get('feedError')) store.set('feedError', null); } // no open picks: one liquid stock keeps the feed status honest
      catch (e) { if (++pollFails >= 3) { pollOk = false; store.set('feedError', { t, msg: String(e?.message || e) }); } } }
    resolve(t); emit(t);
  }
  // Portfolio prices: own loop, so they never hold up open trades. A symbol mStock rejects is left out for an hour instead of being retried every time.
  async function rotQuotes() {
    if (demo || !feed) return; const t = now(), { min } = IST(t), liveHours = sessionOf(t) !== 'CLOSED' && min >= 540; if (t - lastRot < (liveHours ? (stream?.live() ? 15000 : 4000) : 300000)) return; lastRot = t;
    const syms = rotSyms().filter(s => !(badRot.get(s) > t)); if (!syms.length) return;
    try { await feed.poll(syms, book, t); } catch (e) { if (/network|40[13]|429/.test(String(e?.message))) return; for (const s of syms) { try { await feed.poll([s], book, t); } catch (x) { if (!/network|40[13]|429/.test(String(x?.message))) badRot.set(s, t + 3600e3); } } }
    noteRest(syms); trackGap(t); emit(t);
  }
  // Overnight plan: this morning's opening-auction prices. A share sold if it opened at or above yesterday's close.
  let lastNight = 0; const nightSyms = () => { const p = store.get('nightPlan'); return p ? [...(p.hold ?? []), ...(p.in ?? [])].map(x => x.symbol) : []; };
  async function nightOpens() {
    const plan = store.get('nightPlan'), t = now(), { date, min, day } = IST(t); if (demo || !feed?.ohlc || !plan?.hold?.length || plan.day >= date || day === 0 || day === 6 || isHoliday(t) || min < 555) return;
    const cur = store.get('nightDay'), o = cur?.day === date ? { ...cur.o } : {}, need = plan.hold.filter(h => !o[h.symbol]); if (!need.length || t - lastNight < (min < 565 ? 4000 : 30000)) return; lastNight = t;
    const q = await feed.ohlc(need.map(h => h.symbol)); let n = 0; for (const h of need) { const x = q.get(h.symbol), near = (a, b) => Math.abs(a / b - 1) < 5e-4; if (!(x?.o > 0) || (h.bar && near(x.o, h.bar[0]) && near(x.h, h.bar[1]) && near(x.l, h.bar[2]))) continue; /* still yesterday's prices */ o[h.symbol] = [x.o, x.pc || null]; n++; }
    if (n) { store.set('nightDay', { day: date, o }); emit(t, true); }
  }
  // Day's lows of the plan's shares, for the check that stops a purchase in a crash (engine/night.js `unsafe`). Every 15 s near the buying time, every 2 minutes before that.
  let nightLow = null, lowAt = 0;
  async function nightLows() {
    const t = now(), { date, min } = IST(t), syms = nightSyms(); if (demo || !feed?.ohlc || !syms.length || sessionOf(t) !== 'OPEN' || t - lowAt < (min >= 905 && min < 930 ? 15000 : 120000)) return; lowAt = t;
    const q = await feed.ohlc(syms), m = nightLow?.day === date ? { ...nightLow.m } : {}; for (const [s, x] of q) m[s] = x.l; nightLow = { day: date, m }; emit(t, true);
  }
  async function gaps() { const t = now(); if (picks.some(p => p.gapDue) && await checkGaps(t)) emit(t, true); }
  async function slow() { const t = now(); if (await replayDayTrades(t)) emit(t, true); if (pollOk !== false && await retryUntracked(t)) emit(t, true); }
  // One loop never overlaps itself; a run stuck for 90 s (frozen in the background) no longer blocks the next one.
  const once = (fn, limit) => { let at = 0; return async () => { if (at && Date.now() - at < limit) return; const mine = at = Date.now(); try { await fn(); } catch { /* next run retries */ } finally { if (at === mine) at = 0; } }; };
  const quoteLoop = once(quotes, 45e3), rotLoop = once(rotQuotes, 60e3), streamLoop = once(streamSync, 90e3), prepLoop = once(prep, 90e3), slowLoop = once(slow, 10 * 60e3), gapLoop = once(gaps, 120e3), nightLoop = once(nightOpens, 45e3), lowLoop = once(nightLows, 45e3);
  const cycle = async () => { await prep(); await quotes(); await rotQuotes(); try { await nightOpens(); await nightLows(); } catch { /* retried */ } await gaps(); await slow(); }; // tests and demo: everything in order
  // "Highest confidence": at most one pick, and only with a measured track record behind it.
  //  - Swing: the plan's #1-ranked pick, only while the swing plan is active (passes the strict checks); record = 5-year backtest of #1 picks.
  //  - Intraday: the highest-scored intraday pick, only after >= 30 closed live intraday trades with a positive average; record = live results.
  function confidenceOf(open) {
    const plan = store.get('swingPlan'), out = { pick: null, why: [] };
    const rec = plan?.confidence?.rank1;
    if (plan?.mode === 'experimental' && rec?.n >= 100) { const p = open.filter(p => p.kind === 'SWING' && p.plan).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0];
      if (p) { out.pick = { symbol: p.symbol, kind: 'SWING', source: 'a 4-year backtest of its top pick', n: rec.n, win: rec.win, avgPct: rec.avgPct, worstPct: rec.worstPct, p05Pct: rec.p05Pct }; return out; } }
    out.why.push(plan?.mode === 'experimental' ? 'Swing: no #1 pick today' : `Swing is paused, so it has no pick`);
    const live = history.filter(h => h.kind === 'INTRADAY' && h.R != null), n = live.length, win = n ? live.filter(h => h.R > 0).length / n : 0, mean = n ? live.reduce((a, h) => a + h.R, 0) / n : 0;
    if (n >= 30 && mean > 0 && !dayTradeStatus('INTRADAY').unproven) { const p = open.filter(p => p.kind === 'INTRADAY').sort((a, b) => (b.p ?? 0) - (a.p ?? 0))[0];
      if (p) { const pct = live.map(h => (h.exit - h.buy) / h.buy * 100); out.pick = { symbol: p.symbol, kind: 'INTRADAY', source: 'your live intraday results', n, win: +win.toFixed(3), avgPct: +(pct.reduce((a, b) => a + b, 0) / n).toFixed(2), worstPct: +Math.min(...pct).toFixed(1) }; return out; } }
    out.why.push(n >= 30 ? `Intraday: your ${n} finished trades lose money on average (${mean.toFixed(2)}R)` : `Intraday: ${n} of 30 finished trades needed first`);
    return out;
  }
  const planState = () => { const p = store.get('swingPlan'); if (!p?.mode) return null; const { day, mode, label, strategy, reasons, gateOn, breadth, test, fwd, paper, closed, lanes, confidence } = p; return { day, mode, label, strategy, reasons, gateOn, breadth, test, fwd, paper, closed, lanes, confidence }; };
  const rotSyms = () => { const r = store.get('rotation'); const gk = gapToday(now())?.key; return [...new Set([...(gk ? [gk] : []), ...nightSyms(), ...(r ? [...(r.hold ?? []), ...(r.buy ?? []), ...(r.gold ? [r.gold] : [])].map(x => x.symbol) : [])])]; };
  const rotState = () => { const r = store.get('rotation'); if (!r) return null; const live = x => ({ ...x, ltp: book.ltp(x.symbol) ?? null }); return { ...r, hold: (r.hold ?? []).map(live), buy: (r.buy ?? []).map(live), gold: r.gold ? live(r.gold) : null }; };
  function getState() {
    const t = now(); const open = picks.filter(p => p.status === 'OPEN');
    return { reason: loadFailed && !uni ? 'NO_DATA' : 'NONE', window: windowOf(t), swingBreadth: store.get('swingBreadth')?.v ?? null, swingPlan: planState(), rotation: rotState(), night: demo || !store.get('nightPlan') ? null : { plan: store.get('nightPlan'), opens: (d => (d?.day === IST(t).date ? d.o : null))(store.get('nightDay')), lows: nightLow?.day === IST(t).date ? nightLow.m : null, noBid: nightSyms().filter(s => book.noBuyers(s, t)), ltp: Object.fromEntries(nightSyms().map(s => [s, book.ltp(s) ?? null])) }, gap: demo || !store.get('gapPlan') ? null : { plan: store.get('gapPlan'), today: (g => (g ? { ...g, ltp: g.key ? g.exit ?? book.ltp(g.key) ?? null : null } : null))(gapToday(t)) }, dip: demo ? null : { plan: store.get('dipPlan') ?? null, today: (d => (d?.day === IST(t).date ? d : null))(store.get('dip')) },
      confidence: confidenceOf(open), dayTrade: { INTRADAY: (({ paused, reason, rec, unproven }) => ({ paused, reason, rec, unproven }))(dayTradeStatus('INTRADAY')), FNO: (({ paused, reason, rec, unproven }) => ({ paused, reason, rec, unproven }))(dayTradeStatus('FNO')), lab: (l => l ? { days: l.days, app: l.results?.['app picks | current 0.4/0.85 ATR'] ?? l.results?.['app today (fixed priors)'] } : null)(store.get('labResult')) }, asOf: book.newest || 0, priceAt: book.newest || null, streaming: !!stream?.live(), feedInfo: (o => ({ open: o.length, streamed: streamed(o, t, 15000).length, connected: !!stream?.open, rtt }))([...new Set(picks.filter(p => p.status === 'OPEN').map(p => p.symbol))]), holiday: store.get('holiday') === IST(t).date || (isHoliday(t) && ![0, 6].includes(IST(t).day)), session: store.get('holiday') === IST(t).date ? 'CLOSED' : sessionOf(t), feed: !feed || pollOk === false ? 'OFFLINE' : demo || (sessionOf(t) !== 'CLOSED' && IST(t).min >= 540) ? book.status(t, feed.delayed) : 'READY', // READY = logged in, market not live yet
      picks: open.map(p => ({ closing: p.kind !== 'SWING' && !demo && (IST(now()).date !== p.day || IST(now()).min >= DAY_END), symbol: p.symbol, name: p.name, kind: p.kind, day: p.day, hold: p.hold, entered: p.plan ? !!p.rebased : true, lot: p.lot, side: p.side, expiry: p.expiry, buy: p.buy, target: p.target, stop: p.stop, waiting: (p.kind === 'DIP' && !p.filled) || waiting(p), underlying: p.underlying, trigger: p.trigger, cancel: p.cancel, maxBuy: p.maxBuy, held: p.hold0 ?? null, spot: waiting(p) ? book.ltp(p.underlying) : null, movedAt: book.movedAt(p.symbol) || null, ...(book.offers(p.symbol, t) ?? {}), trail: !!p.trail, splitWait: !!p.splitWait, ltp: book.ltp(p.symbol) })), history: history.slice(-300) };
  }
  function emit(t, force) { if (!force && t - lastEmit < 900) return; lastEmit = t; const s = getState(); for (const cb of subs) cb(s); }
  return {
    start() { if (timer) return; const go = demo ? once(cycle, 45e3) : () => { quoteLoop(); rotLoop(); streamLoop(); prepLoop(); nightLoop(); lowLoop(); gapLoop(); slowLoop(); }; go(); timer = setInterval(go, 1000); }, stop() { clearInterval(timer); timer = null; stream?.close(); clearTimeout(pushAt); pushAt = null; }, kick() { if (!demo) quoteLoop(); },
    onUpdate(cb) { subs.add(cb); cb(getState()); return () => subs.delete(cb); }, onEvent(cb) { evSubs.add(cb); return () => evSubs.delete(cb); }, getState, _cycle: cycle, _brains: brains, _picks: () => picks, _book: book,
  };
}
