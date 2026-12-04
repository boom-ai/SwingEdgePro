// Orchestrator. Full-universe scan runs ONCE per lock (heavy, hidden); live polling touches only the few shown picks.
import { computeFactors, FACTOR_NAMES } from './factors.js';
import { Brain, PRIORS } from './learner.js';
import { select, regime, LIMITS } from './selector.js';
import { Book, DemoFeed, MStockFeed } from './feed.js';
import { makeUniverse, rng } from './sim.js';
import { buildCandidates, marketBreadth } from './candidates.js'; import { resolveEntry } from './ledger.js'; import { netR, tick } from './risk.js';

const IST = t => { const d = new Date(t + 19800000); return { day: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) }; };
export const windowOf = t => { const { day, min } = IST(t); if (day === 0 || day === 6 || min >= 930) return 'CLOSED'; return min < 570 ? 'BEFORE' : min <= 630 ? 'OPEN' : 'PASSED'; }; // intraday issue window 09:30–10:30 IST
export const sessionOf = t => { const { day, min } = IST(t); if (day === 0 || day === 6) return 'CLOSED'; return min < 555 ? 'PRE' : min < 930 ? 'OPEN' : 'CLOSED'; }; // 09:15–15:30 IST (exchange holidays not modelled)
const memStore = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => m.set(k, v) }; };
const lsStore = () => ({ get: k => { try { return JSON.parse(localStorage.getItem('sep.' + k)); } catch { return undefined; } }, set: (k, v) => { try { localStorage.setItem('sep.' + k, JSON.stringify(v)); } catch {} } });

export function createEngine({ mode = 'live', provider, feed, now = () => Date.now(), store, creds, dataBases = ['data/'], swingDays = 6 } = {}) {
  const snapUrls = dataBases.map(b => b + 'snapshot.json'), brainUrls = dataBases.map(b => b + 'brain.json');
  const fetchJSON = async urls => { for (const u of urls) { try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch { /* try next source */ } } return null; };
  store ??= typeof localStorage !== 'undefined' && mode === 'live' ? lsStore() : memStore();
  const demo = mode === 'demo', book = new Book(), subs = new Set(), rand = rng(11);
  const brains = { INTRADAY: new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY, state: store.get('brain.INTRADAY') }), SWING: new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: store.get('brain.SWING') }) };
  let pollOk = null, lastSlow = 0; const tryAt = {}, evSubs = new Set(); let history = store.get('history') ?? [], uniDay = null, loadFailed = false, picks = store.get('picks') ?? [], locks = store.get('locks') ?? {}, uni = null, timer = null, lastEmit = 0, busy = false;
  feed ??= demo ? new DemoFeed() : creds?.accessToken ? new MStockFeed(creds) : null;
  const persist = () => { store.set('history', history.slice(-400)); store.set('picks', picks); store.set('locks', locks); store.set('brain.INTRADAY', brains.INTRADAY.toJSON()); store.set('brain.SWING', brains.SWING.toJSON()); };

  async function syncBrain() { // server tracker is the source of truth for the SWING brain; adopt it whenever it is newer
    if (demo) return; const j = await fetchJSON(brainUrls); if (!j?.SWING) return;
    if ((j.savedAt ?? 1) > (store.get('brain.syncedAt') ?? 0)) { brains.SWING = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: j.SWING }); store.set('brain.syncedAt', j.savedAt ?? 1); }
  }
  async function loadUniverse() {
    const today = IST(now()).date; if (uni && uniDay === today) return uni; uni = null; uniDay = today;
    if (provider) uni = await provider();
    else if (demo) uni = makeUniverse(300, 7);
    else { const j = await fetchJSON(snapUrls); if (!j) { loadFailed = true; throw new Error('no market snapshot'); } uni = j.stocks; }
    loadFailed = false; catchUp(); return uni;
  }
  async function lock(kind, t) {
    await syncBrain(); await loadUniverse(); const day = IST(t).date;
    const mkt = marketBreadth(uni); let quotes = null;
    if (kind === 'INTRADAY' && !demo) { // live intraday: day-OHLC quotes for the most liquid ~200 names; no feed => no intraday picks (never fabricated)
      if (!feed?.ohlc) return;
      const short = uni.filter(s => (s.turnover ?? 0) >= LIMITS.INTRADAY.minTurnover && s.daily.at(-1).c >= 20).sort((a, b) => b.turnover - a.turnover).slice(0, 200).map(s => s.symbol);
      try { quotes = await feed.ohlc(short); } catch (e) { store.set('feedError', { t, msg: String(e?.message || e) }); throw e; } if (!quotes.size) return;
      for (const [sym, q] of quotes) book.set(sym, q.c, t);
    }
    const fresh = select(kind, buildCandidates(uni, kind, { mkt, synth: demo ? rand : null, quotes }), brains[kind], { regimeOk: regime(mkt) });
    let room = 5 - picks.filter(p => p.kind === kind && p.status === 'OPEN').length;
    for (const p of fresh) { if (room-- <= 0) break; if (picks.some(q => q.symbol === p.symbol && q.status === 'OPEN')) continue; picks.push({ ...p, id: `${day}:${kind}:${p.symbol}`, status: 'OPEN', openedAt: t, day, sessions: 0 }); feed?.anchor?.(p.symbol, p.buy); }
    locks[kind] = day; persist();
  }
  // Closed-trade bookkeeping: every resolved pick goes to history; target/stop hits are announced to listeners (notifications).
  function close(p, st, exit, R, t, learn = true) {
    p.status = st; p.exit = exit; p.exitedAt = t;
    if (R != null) { p.R = R; if (learn) brains[p.kind].observe(p.x, R); }
    history.push({ id: p.id, symbol: p.symbol, kind: p.kind, day: p.day, buy: p.buy, target: p.target, stop: p.stop, status: st, exit: exit ?? null, R: R ?? null, exitedAt: t });
    if (st === 'WON' || st === 'LOST') for (const cb of evSubs) { try { cb({ type: st === 'WON' ? 'TARGET' : 'STOP', symbol: p.symbol, kind: p.kind, price: exit, buy: p.buy }); } catch { /* listener errors never break the engine */ } }
  }
  // Swing picks are multi-day: replay them against the nightly daily bars so hits that happened while the app was closed are still recorded (stop wins a same-day tie).
  function catchUp() {
    if (demo || !uni) return; const t = now(); let changed = false; const by = new Map(uni.map(s => [s.symbol, s]));
    for (const p of picks) {
      if (p.status !== 'OPEN' || p.kind !== 'SWING') continue; const bars = by.get(p.symbol)?.daily; if (!bars) continue;
      const r = resolveEntry(bars, p, swingDays, { filled: true }); if (r.status === 'OPEN') continue;
      close(p, r.status, r.exit, r.R, r.exitedAt ?? t); changed = true;
    }
    if (changed) { picks = picks.filter(p => p.status === 'OPEN'); persist(); emit(t, true); }
  }
  function resolve(t) {
    if (!demo && sessionOf(t) !== 'OPEN') return; // pre-open (09:00–09:15) prices are indicative: never trigger a target/stop on them
    const { min, date } = IST(t); let changed = false;
    for (const p of picks) {
      if (p.status !== 'OPEN') continue; const px = book.ltp(p.symbol); if (px == null) continue;
      // A swing pick is built from the last close. On the day it is issued, re-anchor it ONCE to the first live price so "buy" is actually buyable; keep the same rupee risk and reward. A move >5% means the setup has run away: drop it.
      if (p.kind === 'SWING' && !demo && !p.rebased && p.day === date && sessionOf(t) === 'OPEN') {
        if (Math.abs(px / p.buy - 1) > 0.05) { close(p, 'SKIPPED', null, null, t, false); changed = true; continue; }
        const rk = p.buy - p.stop, rw = p.target - p.buy; p.buy = tick(px); p.stop = tick(px - rk, 'floor'); p.target = tick(px + rw, 'floor'); p.rebased = true; changed = true;
      }
      const risk = p.buy - p.stop; let R = null, st = null;
      let exit = px;
      if (px >= p.target) { R = (p.target - p.buy) / risk; st = 'WON'; exit = p.target; } else if (px <= p.stop) { R = (px - p.buy) / risk; st = 'LOST'; }
      else if (p.kind === 'INTRADAY' && !demo && date !== p.day) { st = 'STALE'; }   // app was closed over the 15:15 exit: price is from another day, so no result and no learning
      else if (p.kind === 'INTRADAY' && !demo && min >= 915) { R = (px - p.buy) / risk; st = 'EXPIRED'; }
      if (st === 'STALE') { close(p, p.kind === 'INTRADAY' ? 'UNTRACKED' : 'SKIPPED', null, null, t, false); changed = true; }
      else if (st) { close(p, st, exit, netR(p.kind, p.buy, risk, R), t); changed = true; }
    }
    if (changed) { for (const k of ['INTRADAY', 'SWING']) { brains[k].tryPromote(t); brains[k].maybeRollback(t); } picks = picks.filter(p => p.status === 'OPEN'); persist(); }
  }
  async function cycle() {
    if (busy) return; busy = true;
    try {
      const t = now(), sess = sessionOf(t), { min, date } = IST(t);
      const due = (k, ok) => ok && locks[k] !== date && t - (tryAt[k] ?? 0) > 30000;   // throttle retries when data/feed is unavailable
      for (const [k, ok] of [['SWING', true], ['INTRADAY', sess === 'OPEN' && min >= 570 && min <= 630]]) // intraday only 09:30–10:30: later, day high/low is no longer the opening range
        if (demo ? locks[k] !== date : due(k, ok)) { tryAt[k] = t; try { await lock(k, t); } catch { /* surfaces as no picks; retried after 30s */ } }
      const syms = picks.filter(p => p.status === 'OPEN').map(p => p.symbol);
      // Live polling from the 09:00 pre-open through 15:30; outside that, refresh the last traded price every 5 min so rows are never blank.
      const liveHours = sess !== 'CLOSED' && min >= 540, pollDue = demo || liveHours || t - lastSlow > 300000;
      if (feed && pollDue && syms.length) { if (!liveHours) lastSlow = t; try { await feed.poll(syms, book, t); pollOk = true; } catch (e) { pollOk = false; store.set('feedError', { t, msg: String(e?.message || e) }); } }
      resolve(t); emit(t);
    } finally { busy = false; }
  }
  function getState() {
    const t = now(); const open = picks.filter(p => p.status === 'OPEN');
    return { reason: loadFailed && !uni ? 'NO_DATA' : 'NONE', window: windowOf(t), asOf: book.newest || 0, session: sessionOf(t), feed: !feed || pollOk === false ? 'OFFLINE' : demo || (sessionOf(t) !== 'CLOSED' && IST(t).min >= 540) ? book.status(t, feed.delayed) : 'READY', // READY = logged in, market not live yet
      picks: open.map(p => ({ symbol: p.symbol, name: p.name, kind: p.kind, day: p.day, buy: p.buy, target: p.target, stop: p.stop, ltp: book.ltp(p.symbol) })), history: history.slice(-300) };
  }
  function emit(t, force) { if (!force && t - lastEmit < 900) return; lastEmit = t; const s = getState(); for (const cb of subs) cb(s); }
  return {
    start() { if (timer) return; cycle(); timer = setInterval(cycle, demo ? 1000 : 2000); }, stop() { clearInterval(timer); timer = null; },
    onUpdate(cb) { subs.add(cb); cb(getState()); return () => subs.delete(cb); }, onEvent(cb) { evSubs.add(cb); return () => evSubs.delete(cb); }, getState, _cycle: cycle, _brains: brains, _picks: () => picks, _book: book,
  };
}
