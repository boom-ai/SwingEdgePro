// Orchestrator. Full-universe scan runs ONCE per lock (heavy, hidden); live polling touches only the few shown picks.
import { computeFactors, FACTOR_NAMES } from './factors.js';
import { Brain, PRIORS } from './learner.js';
import { select, regime } from './selector.js';
import { Book, DemoFeed, MStockFeed } from './feed.js';
import { makeUniverse, rng } from './sim.js';
import { buildCandidates, marketBreadth } from './candidates.js'; import { netR } from './risk.js';

const IST = t => { const d = new Date(t + 19800000); return { day: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) }; };
export const sessionOf = t => { const { day, min } = IST(t); if (day === 0 || day === 6) return 'CLOSED'; return min < 555 ? 'PRE' : min < 930 ? 'OPEN' : 'CLOSED'; }; // 09:15–15:30 IST (exchange holidays not modelled)
const memStore = () => { const m = new Map(); return { get: k => m.get(k), set: (k, v) => m.set(k, v) }; };
const lsStore = () => ({ get: k => { try { return JSON.parse(localStorage.getItem('sep.' + k)); } catch { return undefined; } }, set: (k, v) => { try { localStorage.setItem('sep.' + k, JSON.stringify(v)); } catch {} } });

export function createEngine({ mode = 'live', provider, feed, now = () => Date.now(), store, creds, dataBases = ['data/'], swingDays = 6 } = {}) {
  const snapUrls = dataBases.map(b => b + 'snapshot.json'), brainUrls = dataBases.map(b => b + 'brain.json');
  const fetchJSON = async urls => { for (const u of urls) { try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch { /* try next source */ } } return null; };
  store ??= typeof localStorage !== 'undefined' && mode === 'live' ? lsStore() : memStore();
  const demo = mode === 'demo', book = new Book(), subs = new Set(), rand = rng(11);
  const brains = { INTRADAY: new Brain({ names: FACTOR_NAMES, prior: PRIORS.INTRADAY, state: store.get('brain.INTRADAY') }), SWING: new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: store.get('brain.SWING') }) };
  let picks = store.get('picks') ?? [], locks = store.get('locks') ?? {}, uni = null, timer = null, lastEmit = 0, busy = false;
  feed ??= demo ? new DemoFeed() : creds?.accessToken ? new MStockFeed(creds) : null;
  const persist = () => { store.set('picks', picks); store.set('locks', locks); store.set('brain.INTRADAY', brains.INTRADAY.toJSON()); store.set('brain.SWING', brains.SWING.toJSON()); };

  async function syncBrain() { // server tracker is the source of truth for the SWING brain; adopt it whenever it is newer
    if (demo) return; const j = await fetchJSON(brainUrls); if (!j?.SWING) return;
    if ((j.savedAt ?? 1) > (store.get('brain.syncedAt') ?? 0)) { brains.SWING = new Brain({ names: FACTOR_NAMES, prior: PRIORS.SWING, state: j.SWING }); store.set('brain.syncedAt', j.savedAt ?? 1); }
  }
  async function loadUniverse() {
    if (uni) return uni;
    if (provider) uni = await provider();
    else if (demo) uni = makeUniverse(300, 7);
    else { const j = await fetchJSON(snapUrls); if (!j) throw new Error('no market snapshot'); uni = j.stocks; }
    return uni;
  }
  async function lock(kind, t) {
    await syncBrain(); await loadUniverse(); const day = IST(t).date;
    const mkt = marketBreadth(uni);
    const fresh = select(kind, buildCandidates(uni, kind, { mkt, synth: demo ? rand : null }), brains[kind], { regimeOk: regime(mkt) });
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
      if (st) { R = netR(p.kind, p.buy, risk, R); p.status = st; p.R = R; p.exitedAt = t; brains[p.kind].observe(p.x, R); changed = true; }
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
