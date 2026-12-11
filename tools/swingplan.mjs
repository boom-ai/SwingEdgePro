// Nightly swing plan from the strict validator (engine/backtest.js), on the full 5-year history.
// The ONLY rule allowed is the frozen experimental candidate below (picked once, post hoc, from 147 combos: no further rules are tried).
// It is shown to the user only as "experimental, paper-only", and only while it passes BOTH:
//   (a) backtest checks on refreshed data (from state/v2/validation.json): meanR >= +0.08, NW t >= 1.3, beats the stronger random null (pairedT2 >= 1.5 when available);
//   (b) forward (live paper) checks on its own ledger: last-20 mean R > -0.15 and forward drawdown < 8R.
// Otherwise swing is paused and the app says why. Trades use the validator's semantics: signal at close, entry at next open,
// skip if the open gaps > 0.5 risk above the signal close or below the stop, stop first on same-bar ties, target or time exit, -20% if bars run out.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { storeToStocksFull } from './lib.mjs'; import { prepare, buildSignals, roundTripCost, CFG, tradeFromSignal } from '../engine/backtest.js'; import { LEVELS_V2 } from '../engine/strategies.js';
export const FROZEN = { rule: 'C1 leader near highs', levels: 'T', gate: 'trend' };
export const BAR = { meanR: 0.08, nwT: 1.3, pairedT2: 1.5, fwdMin: 20, fwdMeanR: -0.15, fwdDD: 8 };
const iso = t => new Date(t).toISOString().slice(0, 10), J = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
const [sATR, tATR, H] = LEVELS_V2[FROZEN.levels];

// Resolve one open plan entry against daily bars (validator semantics). Returns null while still open.
export function resolvePlan(bars, e) {
  const j0 = bars.findIndex(b => b.t > Date.parse(e.day + 'T00:00:00Z')); if (j0 < 0) return null;
  const b0 = bars[j0], risk = e.risk; if (b0.o > e.signalClose + CFG.gapChase * risk) return { status: 'SKIPPED', why: 'gapped up', exitedAt: b0.t }; if (b0.o < e.signalClose - risk) return { status: 'SKIPPED', why: 'gapped below stop', exitedAt: b0.t };
  const entry = b0.o, stop = entry - risk, target = e.tDist == null ? Infinity : entry + e.tDist;
  for (let j = j0; j < j0 + e.hold; j++) {
    const b = bars[j]; if (!b) { if (Date.now() - bars.at(-1).t < 10 * 864e5) return null; const xp = bars.at(-1).c * 0.8; return fin('EXPIRED', xp, bars.at(-1).t); } // suspended/delisted: -20% haircut
    if (b.o <= stop) return fin('LOST', b.o, b.t); if (b.l <= stop) return fin('LOST', stop, b.t); if (b.h >= target) return fin('WON', target, b.t);
  }
  const last = bars[j0 + e.hold - 1]; return fin('EXPIRED', last.c, last.t);
  function fin(status, xp, t) { const R = (xp - entry) / risk - roundTripCost(e.turnover) * entry / risk; return { status, entry: +entry.toFixed(2), exit: +xp.toFixed(2), R: +R.toFixed(3), exitedAt: t }; }
}

if (process.argv[1]?.endsWith('swingplan.mjs')) {
  const store = JSON.parse(gunzipSync(readFileSync('data/history.json.gz'))), stocks = storeToStocksFull(store), by = new Map(stocks.map(s => [s.symbol, s]));
  const D = prepare(stocks), cands = buildSignals(D, { includeLast: true }), d = D.N - 1, day = iso(D.dates[d]);
  // Track record of the rule's #1-ranked pick of each day (and of all top-5 picks) over the history, gate on, same simulator as the strict validator.
  const recOf = (rank) => { const R = [], P = [], odd = []; for (let dd = CFG.warm; dd < D.N - 1; dd++) { if (!D.gates[FROZEN.gate][dd]) continue; const list = cands[FROZEN.rule][dd] ?? [];
      for (const [k, pos] of rank === 1 ? list.slice(0, 1) : list.slice(0, 5)) { const r = tradeFromSignal(D.S[k], pos, LEVELS_V2[FROZEN.levels], D.N); if (r.trade) { const pct = (r.trade.exit - r.trade.entry) / r.trade.entry - r.trade.costF; if (pct <= -0.5) { odd.push({ sym: D.S[k].symbol, day: iso(D.dates[dd]), pct: +(100 * pct).toFixed(1) }); continue; } R.push(r.trade.R); P.push(pct); } } } // a >50% loss inside a 2-ATR-stop, 10-day trade is almost always an unadjusted split/bonus: excluded and listed
    const n = R.length, avg = a => a.reduce((x, y) => x + y, 0) / (a.length || 1), sp = [...P].sort((a, b) => a - b);
    return { n, win: n ? +(R.filter(x => x > 0).length / n).toFixed(3) : 0, meanR: +avg(R).toFixed(3), avgPct: +(100 * avg(P)).toFixed(2), worstPct: n ? +(100 * sp[0]).toFixed(1) : 0, p05Pct: n ? +(100 * sp[Math.floor(0.05 * (n - 1))]).toFixed(1) : 0, excludedSuspectedSplits: odd }; };
  const confidence = { rule: FROZEN.rule, rank1: recOf(1), top5: recOf(5), since: iso(D.dates[CFG.warm]) };
  // (b) forward ledger
  const L = J('state/swing_ledger.json', { open: [], done: [] }), still = [];
  for (const e of L.open) { const r = resolvePlan(by.get(e.symbol)?.daily ?? [], e); r ? L.done.push({ ...e, ...r }) : still.push(e); }
  L.open = still; L.done = L.done.slice(-500);
  const fwd = L.done.filter(x => x.R != null), last20 = fwd.slice(-20).map(x => x.R), fwdMean = last20.length ? last20.reduce((a, b) => a + b, 0) / last20.length : null;
  let eq = 0, peak = 0, dd = 0; for (const x of fwd) { eq += x.R; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  // (a) backtest checks on refreshed data
  const V = J('state/v2/validation.json', null), c = V?.combos?.find(x => x.rule === FROZEN.rule && x.levels === FROZEN.levels && x.gate === FROZEN.gate);
  const checks = { backtest: !!c, meanR: c?.meanR, nwT: c?.nwT, pairedT2: c?.pairedT2 ?? null, fwdTrades: fwd.length, fwdMeanR20: fwdMean, fwdDD: +dd.toFixed(2) };
  const fails = [];
  if (!c) fails.push('no validation result'); else { if (!(c.meanR >= BAR.meanR)) fails.push(`backtest mean ${c.meanR?.toFixed(3)}R < ${BAR.meanR}R`); if (!(c.nwT >= BAR.nwT)) fails.push(`backtest t ${c.nwT?.toFixed(2)} < ${BAR.nwT}`); if (c.pairedT2 != null && !(c.pairedT2 >= BAR.pairedT2)) fails.push(`does not beat the stronger random baseline (t ${c.pairedT2.toFixed(2)})`); }
  if (fwd.length >= BAR.fwdMin && fwdMean < BAR.fwdMeanR) fails.push(`live paper results: last 20 trades average ${fwdMean.toFixed(2)}R`);
  if (dd >= BAR.fwdDD) fails.push(`live paper drawdown ${dd.toFixed(1)}R`);
  const gateOn = !!D.gates[FROZEN.gate][d], breadth = D.mkt.breadth50[d];
  // Hysteresis: the backtest checks sit near their bars, so require 3 consecutive passing nights to switch on and 2 consecutive failing
  // nights to pause. Live-paper risk triggers (forward results) pause immediately.
  const prevPlan = J('state/swing.json', null), sameDay = prevPlan?.day === day; // re-runs on the same data day (code pushes) must not count as extra nights
  const base = sameDay ? (prevPlan?.streakBase ?? { pass: 0, fail: 0 }) : { pass: prevPlan?.passStreak ?? 0, fail: prevPlan?.failStreak ?? 0 };
  const passStreak = fails.length ? 0 : base.pass + 1, failStreak = fails.length ? base.fail + 1 : 0;
  const fwdTrip = fails.some(f => f.startsWith('live paper')), prevMode = sameDay ? prevPlan?.prevMode : prevPlan?.mode, wasOn = prevMode === 'experimental';
  const mode = fwdTrip ? 'paused' : wasOn ? (failStreak >= 2 ? 'paused' : 'experimental') : (passStreak >= 3 ? 'experimental' : 'paused');
  if (mode === 'paused' && !fails.length) fails.push(`passed ${passStreak} of 3 nights needed to switch on`);
  // New picks: only when experimental and the market gate is on; respect 5 slots, no duplicates, sector cap 2.
  const picks = [];
  if (gateOn) { // picks are recorded every night the gate is on; while paused they are 'shadow' (logged as paper trades, not shown in the app)
    const held = new Set(L.open.map(e => e.symbol)), secCount = {}; for (const e of L.open) if (e.sector) secCount[e.sector] = (secCount[e.sector] ?? 0) + 1;
    let rank = 0;
    for (const [k, pos] of cands[FROZEN.rule][d] ?? []) { rank++;
      if (L.open.length + picks.length >= CFG.maxPos) break; const S = D.S[k]; if (held.has(S.symbol)) continue; if (S.sector && (secCount[S.sector] ?? 0) >= CFG.sectorCap) continue;
      const atr = S.f.atr14[pos], cl = S.bars[pos].c, risk = sATR * atr; if (!(risk > 0)) continue;
      const e = { id: `${day}:${S.symbol}`, symbol: S.symbol, sector: S.sector, day, signalClose: cl, risk: +risk.toFixed(4), tDist: tATR == null ? null : Math.max(tATR * atr, 1.8 * risk), hold: H, turnover: S.f.turnover20[pos],
        buy: +cl.toFixed(2), stop: +(cl - risk).toFixed(2), target: tATR == null ? null : +(cl + Math.max(tATR * atr, 1.8 * risk)).toFixed(2), rule: `${FROZEN.rule}|${FROZEN.levels}|${FROZEN.gate}`, shadow: mode !== 'experimental', rank };
      picks.push(e); held.add(S.symbol); if (S.sector) secCount[S.sector] = (secCount[S.sector] ?? 0) + 1;
    }
    L.open.push(...picks);
  }
  mkdirSync('state', { recursive: true }); writeFileSync('state/swing_ledger.json', JSON.stringify(L));
  const plan = { day, mode, passStreak, failStreak, streakBase: base, prevMode,  label: 'experimental · paper only', strategy: FROZEN, gateOn, breadth: +breadth.toFixed(3), reasons: fails, checks,
    open: L.open.filter(e => !e.shadow).map(({ id, symbol, day, buy, stop, target, hold, risk, tDist, rank }) => ({ id, symbol, day, buy, stop, target, hold, risk, tDist, rank })), confidence, shadowOpen: L.open.filter(e => e.shadow).map(e => e.symbol), updatedAt: new Date().toISOString() };
  writeFileSync('state/swing.json', JSON.stringify(plan, null, 1));
  for (const p of ['state/brain.json', 'data/brain.json']) { const b = J(p, {}); b.swing = plan; writeFileSync(p, JSON.stringify(b)); } // the app reads data/brain.json
  console.log(`swing ${day}: ${mode} (shadow ${L.open.filter(e => e.shadow).length})`); console.log(`swing ${day}: ${mode}${fails.length ? ' (' + fails.join('; ') + ')' : ''} | gate ${gateOn ? 'on' : 'off'} breadth ${breadth.toFixed(2)} | new ${picks.length} open ${L.open.length} | fwd ${fwd.length} trades`);
}
