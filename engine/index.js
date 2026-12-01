// Orchestrator. Full-universe scan runs ONCE per lock (heavy, hidden); live polling touches only the few shown picks.
import { computeFactors, FACTOR_NAMES } from './factors.js';
import { Brain, PRIORS } from './learner.js';
import { select, regime } from './selector.js';
import { Book, DemoFeed, MStockFeed } from './feed.js';
import { makeUniverse, openingBars, rng } from './sim.js';

const IST = t => { const d = new Date(t + 19800000); return { day: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) }; };
export const sessionOf = t => { const { day, min } = IST(t); if (day === 0 || day === 6) return 'CLOSED'; return min < 555 ? 'PRE' : min < 930 ? 'OPEN' : 'CLOSED'; }; // 09:15–15:30 IST (exchange holidays not modelled)
const memStore = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => m.set(k, v) }; };
const lsStore = () => ({ get: k => { try { return JSON.parse(localStorage.getItem('sep.' + k)); } catch { return undefined; } }, set: (k, v) => { try { localStorage.setItem('sep.' + k, JSON.stringify(v)); } catch {} } });

export function createEngine({ mode = 'live', provider, feed, now = () => Date.now(), store, creds, snapshotUrl = 'data/snapshot.json', brainUrl = 'data/brain.json', swingDays = 6 } = {}) {
  store ??= typeof localStorage !== 'undefined' && mode === 'live' ? lsStore() : memStore();
  const demo = mode === 'demo', book = new Book(), subs = new Set(), rand = rng(11);
  const brains = { INTRADAY: new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY, state: store.get('brain.INTRADAY') }), SWING: new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: store.get('brain.SWING') }) };
  let picks = store.get('picks') ?? [], locks = store.get('locks') ?? {}, uni = null, timer = null, lastEmit = 0, busy = false;
  feed ??= demo ? new DemoFeed() : creds?.accessToken ? new MStockFeed(creds) : null;
  const persist = () => { store.set('picks', picks); store.set('locks', locks); store.set('brain.INTRADAY', brains.INTRADAY.toJSON()); store.set('brain.SWING', brains.SWING.toJSON()); };

  async function loadPretrained() { // first run only: start from weights that already passed walk-forward replay on bundled history
    if (demo || store.get('brain.SWING')) return;
    try { const j = await (await fetch(brainUrl)).json(); if (j?.SWING) brains.SWING = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: j.SWING }); } catch { /* no bundle: priors only */ }
  }
  async function loadUniverse() {
    if (uni) return uni;
    if (provider) uni = await provider();
    else if (demo) uni = makeUniverse(300, 7);
    else { const r = await fetch(snapshotUrl); uni = (await r.json()).stocks; }
    return uni;
  }
  function candidates(kind) {
    const mkt = { ret20: 0 }; // index-relative strength hook: wire Nifty 20d return here when the snapshot carries it
    return uni.map(s => {
      const ctx = { daily: s.daily, fund: s.fund, flows: s.flows, news: s.news, delivPct: s.delivPct, mkt, intraday: kind === 'INTRADAY' ? (s.intraday ?? openingBars(s, rand)) : null };
      const f = computeFactors(ctx); if (!Number.isFinite(f.atr)) return null;
      const turnover = s.turnover ?? s.daily.slice(-20).reduce((a, b) => a + b.v * b.c, 0) / 20;
      const price = ctx.intraday ? ctx.intraday[ctx.intraday.length - 1].c : f.price;
      return { symbol: s.symbol, name: s.name, sector: s.sector ?? 'NA', daily: s.daily, x: f.x, atr: f.atr, atrPct: f.atr / price, price, coverage: f.coverage, turnover, restricted: s.restricted };
    }).filter(Boolean);
  }
  async function lock(kind, t) {
    await loadPretrained(); await loadUniverse(); const day = IST(t).date;
    const mkt = regime(uni.mkt) ? true : false;
    const fresh = select(kind, candidates(kind), brains[kind], { regimeOk: mkt });
    let room = 5 - picks.filter(p => p.kind === kind && p.status === 'OPEN').length;
    for (const p of fresh) { if (room-- <= 0) break; if (picks.some(q => q.symbol === p.symbol && q.status === 'OPEN')) continue; picks.push({ ...p, id: `${day}:${kind}:${p.symbol}`, status: 'OPEN', openedAt: t, day, sessions: 0 }); feed?.anchor?.(p.symbol, p.buy); }
    locks[kind] = day; persist();
  }
  function resolve(t) {
    const { min, date } = IST(t); let changed = false;
    for (const p of picks) {
      if (p.status !== 'OPEN') continue; const px = book.ltp(p.symbol); if (px == null) continue;
      const risk = p.buy - p.stop; let R = null, st = null;
      if (px >= p.target) { R = (p.target - p.buy) / risk; st = 'WON'; } else if (px <= p.stop) { R = -1; st = 'LOST'; }
      else if (p.kind === 'INTRADAY' && !demo && (date !== p.day || min >= 915)) { R = (px - p.buy) / risk; st = 'EXPIRED'; }
      else if (p.kind === 'SWING' && date !== p.day && (p.lastDay !== date) && (p.lastDay = date, ++p.sessions >= swingDays)) { R = (px - p.buy) / risk; st = 'EXPIRED'; }
      if (st) { p.status = st; p.R = R; p.exitedAt = t; brains[p.kind].observe(p.x, R); changed = true; }
    }
    if (changed) { for (const k of ['INTRADAY', 'SWING']) { brains[k].tryPromote(t); brains[k].maybeRollback(t); } picks = picks.filter(p => p.status === 'OPEN'); persist(); }
  }
  async function cycle() {
    if (busy) return; busy = true;
    try {
      const t = now(), sess = sessionOf(t), { min, date } = IST(t);
      if (demo || (sess === 'PRE' && min >= 495 && locks.SWING !== date)) if (locks.SWING !== date) await lock('SWING', t);
      if (demo || (sess === 'OPEN' && min >= 570 && locks.INTRADAY !== date)) if (locks.INTRADAY !== date) await lock('INTRADAY', t);
      const syms = picks.filter(p => p.status === 'OPEN').map(p => p.symbol);
      if (feed && (demo || sess === 'OPEN') && syms.length) { try { await feed.poll(syms, book, t); } catch (e) { /* surfaces as DELAYED/OFFLINE via staleness */ } }
      resolve(t); emit(t);
    } finally { busy = false; }
  }
  function getState() {
    const t = now(); const open = picks.filter(p => p.status === 'OPEN');
    return { asOf: book.newest || 0, session: sessionOf(t), feed: feed ? book.status(t, feed.delayed) : 'OFFLINE',
      picks: open.map(p => ({ symbol: p.symbol, name: p.name, kind: p.kind, buy: p.buy, target: p.target, stop: p.stop, ltp: book.ltp(p.symbol) })) };
  }
  function emit(t, force) { if (!force && t - lastEmit < 900) return; lastEmit = t; const s = getState(); for (const cb of subs) cb(s); }
  return {
    start() { if (timer) return; cycle(); timer = setInterval(cycle, demo ? 1000 : 2000); }, stop() { clearInterval(timer); timer = null; },
    onUpdate(cb) { subs.add(cb); cb(getState()); return () => subs.delete(cb); }, getState, _cycle: cycle, _brains: brains, _picks: () => picks, _book: book,
  };
}
