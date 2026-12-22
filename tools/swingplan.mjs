// Nightly swing plan on the full repaired history (splits, demergers, renames, no ETFs).
// Lanes: a short list of strategies, each written down before it was scored. Each has its own forward (paper) ledger and its own bar:
//   average result, evidence score (Newey-West t), edge over random uptrend stocks, and profit in both halves of the test.
// A strategy that passes the strict selector (tools/validate.mjs, state/v2/strategy.json) outranks all lanes.
// Trades use the validator's semantics: signal at close, entry at next open, skip if it gaps > 0.5 risk above the signal close or below the stop, stop first on ties.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
import { storeToStocksFull, loadRef } from './lib.mjs'; import { prepare, buildSignals, roundTripCost, CFG, tradeFromSignal } from '../engine/backtest.js'; import { LEVELS_V2 } from '../engine/strategies.js';
// oos: did it beat the market on 2011-2021 (tools/longtest.mjs)? Smooth momentum with a 10-day hold made 12.3% a year against 11.8% to 13.2% for the market, i.e. no edge, so swing stays on paper.
const OOS = '2011 to 2021 check: only matched the market, so it stays on paper';
export const LANES = [
  // Exit chosen after seeing 2026-12-22 results (the rule itself was fixed before): passes every guardrail except the many-combinations correction, so "experimental" at most.
  { rule: 'D2 smooth momentum', levels: 'T', gate: 'trend', name: 'Smooth momentum, 10-day hold', bar: { meanR: 0.08, nwT: 2.0, pairedT2: 1.5, halves: true } },
  { rule: 'D2 smooth momentum', levels: 'W', gate: 'trend', name: 'Smooth momentum, trailing stop', bar: { meanR: 0.08, nwT: 2.0, pairedT2: 1.5, halves: true } },
  // The former live candidate. Its bar was raised to the same level: its earlier score came from prices with unadjusted splits.
  { rule: 'C1 leader near highs', levels: 'T', gate: 'trend', name: 'Leaders near highs', bar: { meanR: 0.08, nwT: 2.0, pairedT2: 1.5, halves: true } },
  { rule: 'D1 results drift', levels: 'W', gate: 'breadth', name: 'Results-day breakout', bar: { meanR: 0.08, nwT: 2.0, pairedT2: 1.5, halves: true } },
];
const OOS_BY = { 'D2 smooth momentum|T|trend': OOS };
export const FWD = { min: 20, meanR: -0.15, dd: 8 }, TOL = 0.15; // TOL: once on, a strategy is not switched off for a t-value within 0.15 of its bar (1.30 vs 1.299 is noise)
const iso = t => new Date(t).toISOString().slice(0, 10), J = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d), r2 = x => +x.toFixed(2);
export const keyOf = s => `${s.rule}|${s.levels}|${s.gate}`;

// Resolve one paper trade against adjusted daily bars. Returns {open:true, ...progress} while running, or the closed result.
// f rescales the plan's prices if the stock has split since the signal (otherwise a 1:2 split reads as a stop hit).
export function resolvePlan(bars, e, now = Date.now()) {
  const t0 = Date.parse(e.day + 'T00:00:00Z'), j0 = bars.findIndex(b => b.t > t0), sb = bars.find(b => b.t === t0), f = sb && e.signalClose > 0 ? sb.c / e.signalClose : 1; if (j0 < 0) return { open: true, waiting: true };
  const b0 = bars[j0], risk = e.risk * f, sc = e.signalClose * f; if (b0.o > sc + CFG.gapChase * risk) return { status: 'SKIPPED', why: 'gapped up', exitedAt: b0.t }; if (b0.o < sc - risk) return { status: 'SKIPPED', why: 'gapped below stop', exitedAt: b0.t };
  const entry = b0.o, target = e.tDist == null ? Infinity : entry + e.tDist * f, atr = e.atr != null ? e.atr * f : null; let stop = entry - risk, hiC = entry;
  for (let j = j0; j < j0 + e.hold; j++) {
    const b = bars[j]; if (!b) { const l = bars.at(-1); if (now - l.t < 10 * 864e5) return { open: true, entry: r2(entry), stop: r2(stop), last: r2(l.c), pct: +((l.c / entry - 1) * 100).toFixed(1), dayNo: j - j0 }; return fin('EXPIRED', l.c * 0.8, l.t); } // suspended/delisted: -20% haircut
    if (b.o <= stop) return fin(b.o > entry ? 'TRAIL' : 'LOST', b.o, b.t); if (b.l <= stop) return fin(stop > entry ? 'TRAIL' : 'LOST', stop, b.t); if (b.h >= target) return fin('WON', target, b.t);
    if (e.trail && atr && b.c > hiC) { hiC = b.c; stop = Math.max(stop, hiC - e.trail * atr); }
  }
  const last = bars[j0 + e.hold - 1]; return fin('EXPIRED', last.c, last.t);
  function fin(status, xp, t) { const cost = roundTripCost(e.turnover); return { status, entry: r2(entry), exit: r2(xp), pct: +((xp / entry - 1 - cost) * 100).toFixed(1), R: +((xp - entry) / risk - cost * entry / risk).toFixed(3), exitedAt: t }; }
}
// Backtest checks for one lane. on: it is currently running (uses the tolerance).
export function laneFails(c, bar, on) {
  if (!c) return ['not scored yet']; const f = [], tb = bar.nwT - (on ? TOL : 0), pb = bar.pairedT2 - (on ? TOL : 0);
  if (!(c.meanR >= bar.meanR)) f.push(`average ${c.meanR.toFixed(2)}R per trade, needs ${bar.meanR}R`);
  if (!(c.nwT >= tb)) f.push(`evidence score ${c.nwT.toFixed(2)}, needs ${bar.nwT}`);
  if (!(c.pairedT2 >= pb)) f.push(`edge over random uptrend stocks ${(c.pairedT2 ?? 0).toFixed(2)}, needs ${bar.pairedT2}`);
  if (bar.halves) { const F = c.folds ?? [], h = F.length / 2, avg = a => { const n = a.reduce((s, x) => s + x.n, 0); return n ? a.reduce((s, x) => s + x.meanR * x.n, 0) / n : 0; }; if (!(avg(F.slice(0, h)) > 0 && avg(F.slice(h)) > 0)) f.push('not profitable in both halves of the test'); }
  return f;
}

if (process.argv[1]?.endsWith('swingplan.mjs')) {
  const store = JSON.parse(gunzipSync(readFileSync('data/history.json.gz'))), stocks = storeToStocksFull(store, loadRef()), by = new Map(stocks.map(s => [s.symbol, s])); for (const [a, b] of stocks.renames ?? []) if (!by.has(a)) by.set(a, by.get(b));
  const D = prepare(stocks), cands = buildSignals(D, { includeLast: true }), d = D.N - 1, day = iso(D.dates[d]), V = J('state/v2/validation.json', null), sel = J('state/v2/strategy.json', null);
  // Track record over the history for the #1 pick of the day and for the top 5, same simulator as the validator. A stock counts once per trade: it is not
  // re-counted on the following days while that trade would still be open (the old record did, which inflated the sample).
  const recOf = (s, top) => { const R = [], P = [], odd = [], busy = new Map(); for (let dd = CFG.warm; dd < D.N - 1; dd++) { if (!D.gates[s.gate][dd]) continue;
      for (const [k, pos] of (cands[s.rule][dd] ?? []).slice(0, top)) { if ((busy.get(k) ?? -1) >= dd) continue; const r = tradeFromSignal(D.S[k], pos, LEVELS_V2[s.levels], D.N); if (!r.trade) continue; busy.set(k, r.trade.x); const pct = (r.trade.exit - r.trade.entry) / r.trade.entry - r.trade.costF; if (pct <= -0.5) odd.push({ sym: D.S[k].symbol, day: iso(D.dates[dd]), pct: +(100 * pct).toFixed(1) }); R.push(r.trade.R); P.push(pct); } }
    const n = R.length, avg = a => a.reduce((x, y) => x + y, 0) / (a.length || 1), sp = [...P].sort((a, b) => a - b);
    return { n, win: n ? +(R.filter(x => x > 0).length / n).toFixed(3) : 0, meanR: +avg(R).toFixed(3), avgPct: +(100 * avg(P)).toFixed(2), worstPct: n ? +(100 * sp[0]).toFixed(1) : 0, p05Pct: n ? +(100 * sp[Math.floor(0.05 * (n - 1))]).toFixed(1) : 0, bigLosses: odd }; };
  const L = J('state/swing_ledger.json', { open: [], done: [] }), still = [], prog = new Map();
  for (const e of L.open) { const r = resolvePlan(by.get(e.symbol)?.daily ?? [], e); if (r.open) { still.push(e); prog.set(e.id + e.rule, r); } else L.done.push({ ...e, ...r }); }
  L.open = still; L.done = L.done.slice(-900);
  const prev = J('state/swing.json', null), sameDay = prev?.day === day, prevLanes = new Map((prev?.lanes ?? []).map(l => [l.key, l])); // re-runs on the same data day must not count as extra nights
  const all = [...LANES]; if (sel?.mode === 'active' && sel.active && !all.some(l => keyOf(l) === keyOf(sel.active))) all.unshift({ ...sel.active, name: sel.active.rule.replace(/^[A-Z]\d /, ''), bar: { meanR: 0.08, nwT: 2.0, pairedT2: 1.5 } });
  const lanes = all.map(s => { const key = keyOf(s), c = V?.combos?.find(x => keyOf(x) === key), p = prevLanes.get(key), was = (sameDay ? p?.prevOn : p?.on) ?? false;
    const fw = L.done.filter(x => x.rule === key && x.R != null), l20 = fw.slice(-20).map(x => x.R), m20 = l20.length ? l20.reduce((a, b) => a + b, 0) / l20.length : null; let eq = 0, pk = 0, dd = 0; for (const x of fw) { eq += x.R; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); }
    const fails = [...laneFails(c, s.bar, was), ...(s.oos === true ? [] : [OOS_BY[key] ?? 'not checked on 2011 to 2021'])], live = []; if (fw.length >= FWD.min && m20 < FWD.meanR) live.push(`last 20 paper trades average ${m20.toFixed(2)}R`); if (dd >= FWD.dd) live.push(`paper drawdown ${dd.toFixed(1)}R`);
    const base = sameDay ? (p?.base ?? { pass: 0, fail: 0 }) : { pass: p?.pass ?? 0, fail: p?.fail ?? 0 }, bad = fails.length + live.length > 0, pass = bad ? 0 : base.pass + 1, fail = bad ? base.fail + 1 : 0;
    const on = live.length ? false : was ? fail < 2 : pass >= 3, reasons = [...fails, ...live]; if (!on && !reasons.length) reasons.push(`it has passed on ${pass} of the 3 trading days in a row it needs`);
    return { ...s, key, on, prevOn: was, base, pass, fail, reasons, validated: sel?.mode === 'active' && keyOf(sel.active) === key, test: c ? { n: c.n, win: c.win, meanR: c.meanR, nwT: c.nwT, pairedT2: c.pairedT2, cagr: c.cagr, maxDD: c.maxDDpct } : null, fwd: { n: fw.length, meanR: m20 == null ? null : +m20.toFixed(3), dd: +dd.toFixed(2) }, gateOn: !!D.gates[s.gate][d] }; });
  // New entries: every lane keeps logging paper trades each night its market filter is on, whether or not it is shown as active.
  for (const l of lanes) { if (!l.gateOn) continue; const [sA, tA, H, trail] = LEVELS_V2[l.levels], mine = L.open.filter(e => e.rule === l.key), held = new Set(mine.map(e => e.symbol)), sec = {}; for (const e of mine) if (e.sector) sec[e.sector] = (sec[e.sector] ?? 0) + 1; let rank = 0, n = mine.length;
    for (const [k, pos] of cands[l.rule][d] ?? []) { rank++; if (n >= CFG.maxPos) break; const S = D.S[k]; if (held.has(S.symbol) || (S.sector && (sec[S.sector] ?? 0) >= CFG.sectorCap)) continue; const atr = S.f.atr14[pos], cl = S.bars[pos].c, risk = sA * atr; if (!(risk > 0)) continue; const tD = tA == null ? null : Math.max(tA * atr, 1.8 * risk);
      const e = { id: `${day}:${S.symbol}`, symbol: S.symbol, sector: S.sector, day, signalClose: cl, risk: +risk.toFixed(4), atr: +atr.toFixed(4), trail: trail ?? null, tDist: tD, hold: H, turnover: S.f.turnover20[pos], buy: r2(cl), stop: r2(cl - risk), target: tD == null ? null : r2(cl + tD), rule: l.key, shadow: !l.on, rank };
      L.open.push(e); prog.set(e.id + e.rule, { open: true, waiting: true }); held.add(S.symbol); n++; if (S.sector) sec[S.sector] = (sec[S.sector] ?? 0) + 1; } }
  const act = lanes.filter(l => l.on).sort((a, b) => b.validated - a.validated || (b.test?.nwT ?? 0) - (a.test?.nwT ?? 0))[0] ?? null, lead = act ?? [...lanes].sort((a, b) => (b.test?.nwT ?? -9) - (a.test?.nwT ?? -9))[0], breadth = D.mkt.breadth50[d];
  const pub = e => ({ id: e.id, symbol: e.symbol, day: e.day, buy: e.buy, stop: e.stop, target: e.target, hold: e.hold, risk: e.risk, tDist: e.tDist, rank: e.rank, trail: e.trail ?? null, atr: e.atr ?? null, ...(prog.get(e.id + e.rule)?.stop ? { curStop: prog.get(e.id + e.rule).stop } : {}) });
  const nameOf = new Map(lanes.map(l => [l.key, l.name])), paper = [...L.open].sort((a, b) => (b.rule === lead.key) - (a.rule === lead.key)).slice(0, 10).map(e => ({ ...pub(e), ...prog.get(e.id + e.rule), lane: nameOf.get(e.rule) ?? '' })), closed = L.done.filter(e => e.rule === lead.key && e.R != null).slice(-10).reverse().map(({ symbol, day, entry, exit, pct, R, status, exitedAt }) => ({ symbol, day, entry, exit, pct, R, status, exitedAt }));
  const plan = { v: 2, day, mode: act ? 'experimental' : 'paused', label: act?.validated ? 'passed strict tests' : 'experimental', strategy: { rule: lead.rule, levels: lead.levels, gate: lead.gate, name: lead.name }, gateOn: lead.gateOn, breadth: +breadth.toFixed(3), reasons: lead.reasons, test: lead.test, fwd: lead.fwd,
    open: act ? L.open.filter(e => e.rule === act.key && !e.shadow).map(pub) : [], paper, closed, confidence: { rule: lead.rule, rank1: recOf(lead, 1), top5: recOf(lead, 5), since: iso(D.dates[CFG.warm]) },
    lanes: lanes.map(({ key, name, on, prevOn, base, pass, fail, reasons, test, fwd, gateOn, validated }) => ({ key, name, on, prevOn, base, pass, fail, reasons, test, fwd, gateOn, validated })), renames: (stocks.renames ?? []).length, updatedAt: new Date().toISOString() };
  mkdirSync('state', { recursive: true }); writeFileSync('state/swing_ledger.json', JSON.stringify(L)); writeFileSync('state/swing.json', JSON.stringify(plan, null, 1)); writeFileSync('state/renames.json', JSON.stringify(stocks.renames ?? []));
  for (const p of ['state/brain.json', 'data/brain.json']) { const b = J(p, {}); b.swing = plan; writeFileSync(p, JSON.stringify(b)); } // the app reads data/brain.json
  for (const l of lanes) console.log(`swing ${day} ${l.key}: ${l.on ? 'ON' : 'off'} ${l.test ? `n=${l.test.n} meanR=${l.test.meanR.toFixed(3)} t=${l.test.nwT.toFixed(2)}` : ''} fwd=${l.fwd.n} gate=${l.gateOn} ${l.reasons.join('; ')}`);
}
